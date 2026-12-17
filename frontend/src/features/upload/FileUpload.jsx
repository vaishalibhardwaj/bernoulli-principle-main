import React from "react";
import { FileSpreadsheet, FileText, Landmark, CreditCard, Users, X, CheckCircle2, AlertCircle, Server, Info, ListChecks, Download, XCircle } from "lucide-react";
import { Drawer } from "@/components/Drawer";
import { processStatement, processCreditMis } from "@/lib/fileEngine";
import { toast } from "sonner";
import { useSearchParams } from "react-router-dom";
import { Art } from "@/components/Art";
import { useStore } from "@/state/store";
import { hasCap } from "@/lib/access";
import { userAmcs, inScope } from "@/lib/org";
import { maskAccount } from "@/lib/format";
import { uid, timeAgo } from "@/lib/format";

const TYPES = [
  { key: "bank", label: "Bank statement", icon: Landmark, hint: "Account statement downloaded from the bank" },
  { key: "credit", label: "Credit MIS", icon: CreditCard, hint: "Collection MIS from a payment aggregator" },
  { key: "remitter", label: "Remitter", icon: Users, hint: "Who sent the money — remitter details file" },
];
const TYPE_LABEL = Object.fromEntries(TYPES.map((t) => [t.key, t.label]));
const OK_EXT = ["csv", "xlsx", "xls", "txt"];
const MAX_MB = 50;
const BUCKET = "gs://cams-odin-inbound";
// Demo files (synthetic) that walk through the rules: a growing dump of one day, a changed statement, a balance
// break, a new layout and a Credit MIS file. Pick an account with an active setup and upload them in order.
const SAMPLES = [
  { type: "bank", file: "stmt_dump_1000.csv", label: "10:00 dump", what: "First file of the day: two rows" },
  { type: "bank", file: "stmt_dump_1100.csv", label: "11:00 dump", what: "Same start plus two identical SIP credits and a charge: only the tail loads" },
  { type: "bank", file: "stmt_dump_1105_email.csv", label: "Same file again", what: "Identical to the 11:00 dump: nothing loads" },
  { type: "bank", file: "stmt_changed.csv", label: "Changed statement", what: "A stored row was edited: held as Statement changed" },
  { type: "bank", file: "stmt_balance_break.csv", label: "Balance break", what: "Running balance breaks: stopped" },
  { type: "bank", file: "stmt_new_layout.csv", label: "New layout", what: "Columns renamed and added: held as layout changed" },
  { type: "credit", file: "RZP_MIS_2216_20261216.csv", label: "Razorpay MIS", what: "Credit MIS for Axis Bank ·2216, with gross, fee, GST and net" },
  { type: "credit", file: "RZP_settlement_demo.csv", label: "Name fits no setup", what: "Same rows, but the file name matches no setup pattern" },
];

const extOf = (n) => (n.split(".").pop() || "").toLowerCase();
const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * Phase 1 file upload: the user picks what the file is, drops it, and it lands in the same GCS bucket SFTP feeds.
 * File names must be unique across every file type, whichever way the file arrived.
 */
export default function FileUpload() {
  const { collections, perms, act, personaUser, amcUser, upsert, addAudit } = useStore();
  const [openRun, setOpenRun] = React.useState(null);
  const canUpload = hasCap(perms, "file_upload", "edit");
  const amc = userAmcs(amcUser)[0];
  // Opened from Today with a target: ?type=bank|credit|remitter, &bank=, &account=, and &view=status to land on today's list.
  const [sp] = useSearchParams();
  const want = ["bank", "credit", "remitter"].includes(sp.get("type")) ? sp.get("type") : null;
  const [type, setType] = React.useState(want);
  // Which statement this is: bank and account (bank statement), bank (remitter), and the business date for every type.
  const today = new Date().toISOString().slice(0, 10);
  const [meta, setMeta] = React.useState({ bank: sp.get("bank") || "", account: sp.get("account") || "", date: today });
  // A new target in the address (for example from a second Today item) refills the form.
  React.useEffect(() => { if (want) { setType(want); setMeta((m) => ({ ...m, bank: sp.get("bank") || "", account: sp.get("account") || "" })); } }, [want, sp]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (sp.get("view") === "status") setTimeout(() => document.querySelector('[data-testid="fu-status"]')?.scrollIntoView({ behavior: "smooth", block: "start" }), 120); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const accts = (collections.balances || []).filter((r) => inScope(amcUser, r.amc));
  const banks = [...new Set(accts.map((r) => r.bankName))].sort();
  const bankAccts = accts.filter((r) => r.bankName === meta.bank);
  const needBank = type === "bank" || type === "remitter";
  const needAcct = type === "bank";
  const metaMissing = !type ? null : !meta.date ? "Pick the business date." : meta.date > today ? "The business date can't be in the future." : needBank && !meta.bank ? "Pick the bank." : needAcct && !meta.account ? "Pick the account number." : null;
  // Manual upload stays open while the API or scheduled pickup runs, so the same statement can arrive twice (1 Dec).
  // Before any row is inserted it is checked against rows already loaded for this account and date (PRD 5.4).
  const CH = { api: "API", auto: "portal bot", sftp: "SFTP", email: "email", manual: "manual upload" };
  const sameStatement = type === "bank" && meta.account ? [
    ...(collections.files || []).filter((f) => f.accountNumber === meta.account && f.channel !== "manual" && meta.date === today).map((f) => ({ how: CH[f.channel] || f.channel, state: f.status === "loaded" ? "already loaded" : ["late", "missing"].includes(f.status) ? "not arrived yet" : "being read or held" })),
    ...(collections.file_track || []).filter((t) => t.accountNumber === meta.account && t.businessDate === meta.date).map((t) => ({ how: t.source === "ui" ? `an upload by ${t.uploadedBy || "a teammate"}` : CH[t.source] || "SFTP", state: t.outcome === "failed" ? "failed" : t.processed ? "already loaded" : "waiting for pickup" })),
  ] : [];
  const setupsFor = (acct) => (collections.bank_config || []).filter((c) => c.accountNumber === acct && c.status === "active" && c.processing?.isActive !== false);
  const acctSetups = type === "bank" && meta.account ? setupsFor(meta.account) : [];
  const [queue, setQueue] = React.useState([]);
  const [drag, setDrag] = React.useState(false);
  const inputRef = React.useRef(null);

  // Every name already received, by any route (SFTP, API, earlier uploads, statements on record)
  const taken = React.useMemo(() => {
    const m = new Map();
    const add = (name, info) => name && !m.has(name.toLowerCase()) && m.set(name.toLowerCase(), info);
    (collections.file_track || []).forEach((f) => add(f.name, `${TYPE_LABEL[f.fileType || "bank"] || "File"} · ${f.source === "ui" ? "uploaded on screen" : f.source === "api" ? "via API" : "via SFTP"}`));
    (collections.file_uploads || []).forEach((f) => add(f.name, `${TYPE_LABEL[f.fileType]} · uploaded by ${f.uploadedBy}`));
    (collections.files || []).forEach((f) => add(f.fileName, "Bank statement · on record"));
    return m;
  }, [collections.file_track, collections.file_uploads, collections.files]);

  const check = (name, size, others) => {
    if (!OK_EXT.includes(extOf(name))) return `Only ${OK_EXT.map((e) => "." + e).join(", ")} files can be uploaded.`;
    if (size > MAX_MB * 1048576) return `Larger than ${MAX_MB} MB.`;
    const hit = taken.get(name.toLowerCase());
    if (hit) return `A file with this name was already received (${hit}). File names must be unique across all file types — rename it and add it again.`;
    if (others.some((o) => o.name.toLowerCase() === name.toLowerCase())) return "Same name as another file in this batch.";
    return null;
  };

  const addFiles = (list) => {
    if (!type) { toast.error("Pick what you are uploading first."); return; }
    const files = Array.from(list).map((f) => ({ f, id: uid("upq") }));
    setQueue((q) => {
      const next = [...q];
      files.forEach(({ f, id }) => next.push({ id, name: f.name, size: f.size, fileType: type, error: check(f.name, f.size, next) }));
      return next;
    });
    // Text files are read for real, so the checks run on the actual rows (Central Setup PRD section 11).
    files.forEach(({ f, id }) => { if (["csv", "txt"].includes(extOf(f.name)) && f.text) f.text().then((text) => setQueue((qq) => qq.map((x) => (x.id === id ? { ...x, text } : x)))); });
  };
  const remove = (id) => setQueue((q) => q.filter((x) => x.id !== id).map((x, i, arr) => ({ ...x, error: check(x.name, x.size, arr.slice(0, i)) })));
  const good = queue.filter((x) => !x.error);

  // Stands in for the 5-minute pickup: the file goes through setup selection, the checks in order and the duplicate
  // rule straight away. Writes what the pickup would write: the approved fingerprint, the stored rows, the result.
  const runChecks = (f, at) => {
    if (!f.text || !["bank", "credit"].includes(f.fileType)) return null;
    const today = at.slice(0, 10);
    let res;
    if (f.fileType === "bank") {
      res = processStatement({ name: f.name, text: f.text, bank: meta.bank, account: meta.account, date: meta.date, today, setups: collections.bank_config, fps: collections.layout_fps, store: collections.stmt_store, statusMap: collections.status_map });
      if (res.fingerprint && res.setup && !(collections.layout_fps || []).some((x) => x.id === res.setup.id) && res.outcome !== "held_layout") upsert("layout_fps", { id: res.setup.id, fp: res.fingerprint, at, by: personaUser.name });
      if (res.outcome === "loaded") {
        const sid = `${meta.account}|${meta.date}`; const old = (collections.stmt_store || []).find((x) => x.id === sid);
        upsert("stmt_store", { ...(old || {}), id: sid, account: meta.account, date: meta.date, rows: [...(old?.rows || []), ...res.fresh], updatedAt: at });
      }
    } else {
      res = processCreditMis({ name: f.name, text: f.text, date: meta.date, today, setups: collections.credit_config, store: collections.cmis_store });
      if (res.outcome === "loaded") { const old = (collections.cmis_store || []).find((x) => x.id === res.setup.id); upsert("cmis_store", { id: res.setup.id, keys: [...(old?.keys || []), ...res.fresh.map((r) => r.key)], updatedAt: at }); }
    }
    const failed = res.checks.find((c) => !c.ok);
    const outcome = ["loaded", "nothing", "no_txn"].includes(res.outcome) ? "loaded" : res.outcome.startsWith("held") ? "held" : "failed";
    const note = failed ? failed.msg : res.outcome === "no_txn" ? "No transactions in this statement." : res.outcome === "nothing" ? `Nothing new: ${res.counts.skipped} row${res.counts.skipped === 1 ? "" : "s"} already loaded, skipped.` : `${res.counts.fresh} new row${res.counts.fresh === 1 ? "" : "s"} loaded; ${res.counts.skipped} already loaded, skipped.${res.refunds ? ` ${res.refunds} refund or chargeback row${res.refunds === 1 ? "" : "s"} marked D.` : ""}`;
    addAudit({ entityType: "file", entityId: f.name, entityLabel: f.name, action: outcome === "loaded" ? "File loaded" : outcome === "held" ? "File held" : "File stopped", comment: note });
    return { track: { outcome, note: res.outcome === "held_changed" ? "Statement changed: the file does not start like the rows already stored. Held for review." : note },
      saved: { outcome: res.outcome, checks: res.checks, counts: res.counts, diff: res.diff || null, setupId: res.setup?.id || null, rows: res.outcome === "held_changed" ? res.rows : null } };
  };

  const upload = () => {
    if (metaMissing) { toast.error(metaMissing); return; }
    const at = new Date().toISOString();
    const day = at.slice(0, 10);
    let done = 0;
    good.forEach((f) => {
      const gcsPath = `${BUCKET}/${slug(amc)}/${f.fileType}/${day}/${f.name}`;
      const details = { bankName: needBank ? meta.bank : null, accountNumber: needAcct ? meta.account : null, businessDate: meta.date };
      const run = runChecks(f, at);
      const rec = { id: uid("upl"), name: f.name, size: f.size, fileType: f.fileType, amc, uploadedBy: personaUser.name, uploadedAt: at, gcsPath, ...details };
      const res = act({ screen: "file_upload", cap: "edit", kind: "file_uploads", patch: rec, audit: { entityLabel: f.name, action: "Upload file", to: gcsPath } });
      if (!res.ok) { toast.error(res.error); return; }
      act({ screen: "file_upload", cap: "edit", kind: "file_track", patch: { id: uid("ft"), name: f.name, folder: `Uploaded on screen by ${personaUser.name}`, placedAt: at, picked: run ? at : null, processed: run && run.track.outcome === "loaded" ? at : null, outcome: run ? run.track.outcome : "pending", note: run ? run.track.note : "In GCS — waiting for the next pickup (every 5 min). Rows already loaded for this account and date will be skipped", amc, source: "ui", fileType: f.fileType, uploadedBy: personaUser.name, gcsPath, dupCheck: sameStatement.length ? sameStatement.map((x) => x.how).join(", ") : null, run: run ? run.saved : null, ...details } });
      done += 1;
    });
    if (done) {
      toast.success(`${done} file${done > 1 ? "s" : ""} uploaded to GCS for ${amc}. Picked up within 5 minutes. Its processing status shows below.`);
      setQueue((q) => q.filter((x) => x.error));
    }
  };

  const recent = (collections.file_track || []).filter((f) => f.source === "ui" && f.amc === amc)
    .map((f) => ({ ...f, when: f.placedAt || new Date(Date.now() - (f.placed || 0) * 60000).toISOString() }))
    .sort((a, b) => b.when.localeCompare(a.when)).slice(0, 12);
  // Two separate statuses: the upload (did the file reach us) and the processing (were its rows read and loaded).
  const processingOf = (f) => (f.outcome === "failed" ? ["Failed", "bad"] : f.outcome === "held" ? [f.run?.outcome === "held_layout" ? "Held: layout changed" : "Held: statement changed", "warn"] : f.processed != null ? ["Loaded", "ok"] : f.picked != null ? ["Being read", "info"] : ["Waiting for pickup", "warn"]);

  return (
    <div className="fu" data-testid="file-upload">
      <div className="page-head">
        <div>
          <h1>File upload</h1>
          <p>Upload a bank statement, Credit MIS or remitter file for <b>{amc}</b>. It lands in the same GCS bucket as SFTP and is picked up within 5 minutes.</p>
        </div>
      </div>

      <div className="fu-callout" data-testid="fu-sftp-note">
        <Server size={16} />
        <div><b>SFTP still works.</b> Files placed in SFTP and files uploaded here land in the same GCS bucket and go through the same pickup. File names must be unique across all file types, whichever way they arrive.</div>
      </div>

      {!canUpload && <div className="fu-callout warn"><Info size={16} /><div>You can see uploads but not add files. Uploading needs the Recon Ops role.</div></div>}

      <div className="card fu-card">
        <div className="fu-step"><span>1</span>What are you uploading?</div>
        <div className="fu-types" role="radiogroup">
          {TYPES.map((t) => {
            const Icon = t.icon;
            return (
              <button key={t.key} type="button" role="radio" aria-checked={type === t.key} className={"fu-type" + (type === t.key ? " on" : "")} onClick={() => setType(t.key)} disabled={!canUpload} data-testid={"fu-type-" + t.key}>
                <Icon size={18} /><b>{t.label}</b><span>{t.hint}</span>
              </button>
            );
          })}
        </div>

        {type && <>
          <div className="fu-step"><span>2</span>Which {type === "credit" ? "day is it for" : "statement is it"}?</div>
          <div className="fu-details" data-testid="fu-details">
            {needBank && <label>Bank<select className="select" value={meta.bank} onChange={(e) => setMeta({ ...meta, bank: e.target.value, account: "" })} data-testid="fu-bank"><option value="">Pick a bank</option>{banks.map((b) => <option key={b}>{b}</option>)}</select></label>}
            {needAcct && <label>Account number<select className="select" value={meta.account} onChange={(e) => setMeta({ ...meta, account: e.target.value })} disabled={!meta.bank} data-testid="fu-account"><option value="">{meta.bank ? "Pick an account" : "Pick a bank first"}</option>{bankAccts.map((r) => <option key={r.id} value={r.accountNumber}>{maskAccount(r.accountNumber)} · {r.schemeName}</option>)}</select></label>}
            <label>Business date<input type="date" className="input" value={meta.date} max={today} onChange={(e) => setMeta({ ...meta, date: e.target.value })} data-testid="fu-date" /></label>
            <p className="hint">Before a file is processed, the system checks its format and mandatory columns, and that it matches the bank, account and date picked here.</p>
            {type === "bank" && meta.account && <p className={"hint " + (acctSetups.length ? "pos" : "neg")} data-testid="fu-setup-note">{acctSetups.length ? `This account has ${acctSetups.length} active setup${acctSetups.length > 1 ? "s" : ""}; the file is checked against ${acctSetups.length > 1 ? "them" : "it"}.` : "This account has no active setup. The file will be stopped as unrecognised; raise a setup request to Central Setup."}</p>}
          </div>
          {sameStatement.length > 0 && (
            <div className="fu-callout" data-testid="fu-duplicate-note">
              <Info size={16} />
              <div><b>This statement may also come in another way.</b> For this account and date: {sameStatement.map((x) => `${x.how} (${x.state})`).join("; ")}. You can still upload it. Before any row is inserted, each one is checked against the rows already loaded for this account and date: rows already loaded are skipped and only new rows are added. If the statement differs from what is loaded, it is held for review as Statement changed.</div>
            </div>
          )}
        </>}

        <div className="fu-step"><span>{type ? 3 : 2}</span>Drop the file{queue.length ? "s" : ""}</div>
        <div className={"fu-drop" + (drag ? " drag" : "") + (!type || !canUpload ? " off" : "")} data-testid="fu-drop"
          onDragOver={(e) => { e.preventDefault(); if (type) setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); if (canUpload) addFiles(e.dataTransfer.files); }}
          onClick={() => { if (type && canUpload) inputRef.current?.click(); }}>
          <Art name="upload" size={56} />
          <h4>{type ? `Drag & drop ${TYPE_LABEL[type]} files here, or click to browse` : "Pick a file type above first"}</h4>
          <p>CSV, XLSX, XLS or TXT · up to {MAX_MB} MB each · several files at once is fine</p>
          <p className="fu-samples" onClick={(e) => e.stopPropagation()} data-testid="fu-samples">Try with sample files: {SAMPLES.filter((x) => !type || x.type === type).map((x, i) => <React.Fragment key={x.file}>{i ? " · " : ""}<a href={`/demo-files/${x.file}`} download title={x.what}><Download size={11} /> {x.label}</a></React.Fragment>)}</p>
          <input ref={inputRef} type="file" multiple hidden accept={OK_EXT.map((e) => "." + e).join(",")} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} data-testid="fu-input" />
        </div>

        {queue.length > 0 && (
          <div className="fu-queue" data-testid="fu-queue">
            {queue.map((f) => (
              <div key={f.id} className={"fu-row" + (f.error ? " bad" : "")} data-testid={"fu-row-" + f.name}>
                {/\.xlsx?$/i.test(f.name) ? <FileSpreadsheet size={16} /> : <FileText size={16} />}
                <div className="fu-row-main">
                  <b className="tnum">{f.name}</b>
                  <span>{TYPE_LABEL[f.fileType]} · {fmtSize(f.size)} · {f.error ? <em className="neg">{f.error}</em> : <>to <code>{BUCKET}/{slug(amc)}/{f.fileType}/…</code></>}</span>
                </div>
                {f.error ? <AlertCircle size={16} className="neg" /> : <CheckCircle2 size={16} className="pos" />}
                <button type="button" className="row-icon-btn" onClick={() => remove(f.id)} aria-label={"Remove " + f.name}><X size={15} /></button>
              </div>
            ))}
            <div className="fu-actions">
              <span className="muted">{good.length} ready{queue.length - good.length ? ` · ${queue.length - good.length} need a fix (they won't be uploaded)` : ""}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setQueue([])}>Clear</button>
              {metaMissing && <span className="neg" style={{ fontSize: 13 }}>{metaMissing}</span>}
              <button type="button" className="btn btn-primary" disabled={!good.length || !!metaMissing} onClick={upload} data-testid="fu-upload">Upload {good.length || ""} to GCS</button>
            </div>
          </div>
        )}
      </div>

      <div className="card fu-card" data-testid="fu-status">
        <div className="dz-card-h">Uploaded on screen today — {amc}</div>
        {recent.length === 0 ? <div className="empty" style={{ border: 0 }}><Art name="folder" size={64} /><h3>Nothing uploaded on screen today</h3><p>Files you upload here appear in this list with their upload and processing status.</p></div> : (
          <table className="grid" data-testid="fu-recent">
            <thead><tr><th>File</th><th>Type</th><th>Bank · account</th><th>Business date</th><th>Uploaded by</th><th>When</th><th>Upload status</th><th>Processing status</th><th /></tr></thead>
            <tbody>
              {recent.map((f) => {
                const [label, tone] = processingOf(f);
                return (
                  <tr key={f.id}>
                    <td className="tnum"><b>{f.name}</b>{f.gcsPath && <div className="muted" style={{ fontSize: 11 }}>{f.gcsPath}</div>}</td>
                    <td>{TYPE_LABEL[f.fileType || "bank"]}</td>
                    <td>{f.bankName ? <>{f.bankName}{f.accountNumber ? <span className="tnum"> · {maskAccount(f.accountNumber)}</span> : ""}</> : <span className="muted">—</span>}</td>
                    <td className="tnum">{f.businessDate ? new Date(f.businessDate + "T00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : <span className="muted">—</span>}</td>
                    <td>{f.uploadedBy || "—"}</td>
                    <td>{timeAgo(f.when)}</td>
                    <td><span className="fu-state ok">Uploaded</span></td>
                    <td><span className={"fu-state " + tone}>{label}</span>{f.outcome === "failed" && f.note && <div className="muted" style={{ fontSize: 12 }}>{f.note}</div>}
                      {f.run ? f.outcome !== "failed" && <div className="muted" style={{ fontSize: 12 }} data-testid="fu-run-note">{f.note}</div> : f.fileType === "bank" && f.outcome !== "failed" && <div className="muted" style={{ fontSize: 12 }} data-testid="fu-dup-check">{f.dupCheck ? `Duplicate check: also received by ${f.dupCheck}. Rows already loaded are skipped before insert; only new rows are added.` : "Duplicate check before insert: rows already loaded for this account and date are skipped."}</div>}</td>
                    <td>{f.run && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpenRun(f.id)} data-testid={"fu-checks-" + f.name}><ListChecks size={14} /> See checks</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {openRun && <RunDrawer track={(collections.file_track || []).find((x) => x.id === openRun)} onClose={() => setOpenRun(null)} />}
    </div>
  );
}

/** The result of one file: checks in order, counts, and for a changed statement the difference and the replace flow. */
function RunDrawer({ track, onClose }) {
  const { collections, personaUser, upsert, addAudit, perms } = useStore();
  if (!track?.run) return null;
  const r = track.run;
  const me = personaUser.name;
  const req = (collections.stmt_replacements || []).find((x) => x.trackId === track.id);
  const sid = `${track.accountNumber}|${track.businessDate}`;
  const canAct = hasCap(perms, "file_upload", "edit");
  const ask = () => {
    upsert("stmt_replacements", { id: uid("rep"), trackId: track.id, account: track.accountNumber, date: track.businessDate, file: track.name, maker: me, at: new Date().toISOString(), status: "pending" });
    addAudit({ entityType: "statement", entityId: sid, entityLabel: track.name, action: "Replace version requested", comment: "Statement changed: replacement sent to a teammate" });
    toast.success("Sent to a teammate to approve the replacement.");
  };
  const approve = () => {
    const at = new Date().toISOString();
    const old = (collections.stmt_store || []).find((x) => x.id === sid) || { id: sid, account: track.accountNumber, date: track.businessDate, rows: [] };
    upsert("stmt_store", { ...old, rows: r.rows, superseded: [...(old.superseded || []), { rows: old.rows, at, by: me, replacedBy: track.name }], updatedAt: at });
    upsert("stmt_replacements", { ...req, status: "approved", approvedBy: me, approvedAt: at });
    upsert("file_track", { ...track, outcome: "loaded", processed: at, note: `Replaced the stored version (${old.rows.length} rows superseded, kept) with ${r.rows.length} rows. Approved by ${me}.` });
    addAudit({ entityType: "statement", entityId: sid, entityLabel: track.name, action: "Replace version approved", from: `${old.rows.length} rows`, to: `${r.rows.length} rows`, comment: `Requested by ${req.maker}` });
    toast.success("Replacement approved. The old rows are kept as superseded.");
  };
  const OUT = { loaded: "Loaded", nothing: "Nothing new", no_txn: "No transactions", held_changed: "Held: statement changed", held_layout: "Held: layout changed", stopped: "Stopped", unrecognised: "Unrecognised", ambiguous: "No unique setup" };
  return (
    <Drawer id="fu-run" title={track.name} subtitle={`${OUT[r.outcome] || r.outcome} · read ${r.counts.read} · new ${r.counts.fresh} · already loaded ${r.counts.skipped}${r.counts.held ? ` · held ${r.counts.held}` : ""}`} onClose={onClose}>
      <ol className="fu-checks" data-testid="fu-check-list">
        {r.checks.map((c) => <li key={c.n} className={c.ok ? "ok" : "bad"}>{c.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}<div><b>{c.n}. {c.label}</b><span>{c.msg}</span></div></li>)}
      </ol>
      {r.checks.every((c) => c.ok) && r.outcome !== "held_changed" && <p className="muted" style={{ fontSize: 13 }}>A failed check inserts nothing. Checks stop at the first failure.</p>}
      {r.outcome === "held_changed" && r.diff && (
        <div className="fu-diff" data-testid="fu-diff">
          <h4>What differs from the stored rows</h4>
          <p className="muted">The file differs from row {r.diff.firstBreak}. {r.diff.kept} row{r.diff.kept === 1 ? "" : "s"} unchanged.</p>
          {r.diff.missing.length > 0 && <><b>Stored, but missing or changed in this file</b><ul>{r.diff.missing.map((x) => <li key={x} className="neg">{x}</li>)}</ul></>}
          {r.diff.added.length > 0 && <><b>In this file, not stored</b><ul>{r.diff.added.map((x) => <li key={x}>{x}</li>)}</ul></>}
          <div className="fu-diff-act">
            {track.outcome === "loaded" ? <span className="pos"><CheckCircle2 size={14} /> Replaced. {track.note}</span>
              : !req ? (canAct && <button className="btn btn-primary btn-sm" onClick={ask} data-testid="fu-replace">Replace the version</button>)
              : req.maker === me ? <span className="muted" data-testid="fu-replace-wait">Waiting for a teammate to approve. You cannot approve your own request.</span>
              : canAct && <button className="btn btn-primary btn-sm" onClick={approve} data-testid="fu-replace-approve">Approve replacement (asked by {req.maker})</button>}
            <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>Replacing needs a second person. The stored rows are kept as superseded, never deleted.</p>
          </div>
        </div>
      )}
    </Drawer>
  );
}
