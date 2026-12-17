import React from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Save, RotateCcw, Send, X, Wand2, Check } from "lucide-react";
import { useStore } from "@/state/store";
import { CREDIT_MODES, RECON_TYPES, PAY_MECHANISMS } from "@/lib/constants";
import { PA_OPTIONS, FEED_OPTIONS, paLabel, feedOptionLabel, normPa } from "@/lib/setupSchema";
import { BANKS, accountsFor, accountMeta, subFundOf } from "@/mock/bankMaster";
import { af, mockValue, pick } from "@/lib/autofill";
import { DEMO_FILES } from "@/mock/sampleFiles";
import StepIndicator from "@/components/StepIndicator";
import FileDropZone from "@/components/FileDropZone";
import PreviewTable from "@/components/PreviewTable";
import { ConfirmModal, Modal } from "@/components/Modal";
import { Toggle, PasswordInput, Note, VaultNote, SkeletonBlock } from "@/components/bits";
import { detectFor, buildPreview, detectAccountInSample } from "@/mock/sampleFiles";
import { FILE_TYPES, isDelimited, SEPARATORS, REVERSAL_CODES, LIABILITY_CATEGORIES, attachmentTypesFor, CAMS_DOMAIN, defaultSchedule } from "@/lib/setupSchema";
import { PatternTester, ScheduleField, TestConnection, ChangesCard } from "@/features/setup/SetupBits";
import { maskAccount, uid } from "@/lib/format";
import { toast } from "sonner";
import { SentScreen, HowRead } from "@/features/setup/SentScreen";
import { systemRead, fileChecks, fileKeys, needsFallback, fallbackState, duplicateSetup, manualSetupFor } from "@/lib/setupChecks";
import { VARIANTS } from "@/lib/bankDefaults";
import { CheckBadge, CopiedNote, AiReadPanel, FallbackPanel, FallbackPopup, DualEntryModal } from "@/features/setup/SetupChecksUI";

const STEPS = [
  // File first (2 Dec): the sample file and account are step 1.
  { key: "agg", label: "Sample & Account" }, { key: "mode", label: "Mode & Feed" },
  { key: "file", label: "File Configuration" }, { key: "modespec", label: "Mode-Specific Details" },
  { key: "proc", label: "Processing options" }, { key: "feed", label: "Feed Option" }, { key: "review", label: "Review & Submit" },
];

function defaults() {
  return {
    id: uid("cm"), kind: "credit_config", sno: null, feedMode: "email",
    bankName: "", bankCode: "", accountNumber: "", paCode: "", feedOption: "", payMechanism: "", accountCategory: "Pool",
    schemeCode: "", assetClass: "", fileFormat: "", status: "new", owner: "Priya", rejection: null, lastUpdated: null,
    connection: { url: "", userId: "", _password: "", schedule: defaultSchedule(), fromEmail: "", receiverEmail: "", subject: "", fileNamePattern: "", matchType: "Prefix", zipOption: "none", _zipPassword: "" },
    fileConfig: { fileFormat: "", separator: "", startRow: "", startColumn: "", instrumentStatus: "", failureReasonCode: "", reversalCode: "", sampleFileName: null, detected: {}, edited: {}, overrides: {} },
    fallback: { method: "", fileNamePattern: "" }, copiedFrom: null,
    processing: { dateTimeUpdate: true, reconciliationType: "Subscription", liabilityCategory: "", isActive: true },
  };
}

export default function CreditMisWizard() {
  const { mode, id } = useParams();
  const nav = useNavigate();
  const { get, saveDraft, submit, collections } = useStore();
  const [sp] = useSearchParams();

  const isView = mode === "view";
  const initial = React.useMemo(() => {
    const base = defaults();
    if (id) {
      const rec = get("credit_config", id);
      if (rec) {
        const c = JSON.parse(JSON.stringify(rec));
        c.paCode = c.paCode || normPa((c.paCodes || [])[0]);
        if (mode === "edit" && ["active", "inactive"].includes(rec.status)) c.baseline = JSON.parse(JSON.stringify(rec));
        const fresh = { id: uid("cm"), status: "new", rejection: null, baseline: null, approved: false, sno: null, remarks: [], verifiedFields: {}, verifiedSample: null };
        const from = { id: rec.id, label: `${paLabel(c.paCode) || c.paCode} · ${rec.bankName} ·${(rec.accountNumber || "").slice(-4)} · ${CREDIT_MODES[rec.feedMode]?.label || rec.feedMode}` };
        // Copy to another account: same aggregator and file settings, new account and a new sample. Passwords are never copied.
        if (mode === "copy") Object.assign(c, fresh, { accountNumber: "", schemeCode: "", assetClass: "", copiedFrom: { ...from, how: "copy" },
          connection: { ...c.connection, passwordSet: false, zipPasswordSet: false }, fileConfig: { ...c.fileConfig, sampleFileName: null, overrides: {} } });
        // Add channel: same account and aggregator by another route; channel details and file settings start empty.
        if (mode === "channel") Object.assign(c, fresh, { feedMode: "", connection: base.connection, fileConfig: base.fileConfig, fallback: base.fallback, copiedFrom: { ...from, how: "channel", mode: rec.feedMode } });
        return { ...base, ...c, fallback: { ...base.fallback, ...(c.fallback || {}) }, connection: { ...base.connection, ...c.connection }, fileConfig: { ...base.fileConfig, ...c.fileConfig, overrides: c.fileConfig?.overrides || {} }, processing: { ...base.processing, ...c.processing } };
      }
    }
    // Opened from "Set up the fallback next": a Manual feed for the same aggregator and account.
    if (sp.get("mode")) base.feedMode = sp.get("mode");
    if (sp.get("bank")) { const a = accountMeta(sp.get("bank"), sp.get("account")); Object.assign(base, { bankName: sp.get("bank"), bankCode: BANKS.find((b) => b.name === sp.get("bank"))?.code || "", accountNumber: a?.accountNumber || "", schemeCode: a?.schemeCode || "", schemeName: a?.schemeName || "", assetClass: a?.assetClass || "", paCode: sp.get("pa") || "" }); }
    return base;
  }, [id, get, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const [form, setForm] = React.useState(initial);
  const savedRef = React.useRef(initial);
  const [step, setStep] = React.useState(0);
  const [maxReached, setMaxReached] = React.useState(id ? STEPS.length - 1 : 0);
  const [errors, setErrors] = React.useState({});
  const [errorSteps, setErrorSteps] = React.useState({});
  const [analysing, setAnalysing] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [showPreview, setShowPreview] = React.useState(!!initial.fileConfig.sampleFileName);
  const [confirmReset, setConfirmReset] = React.useState(false);
  const [confirmCancel, setConfirmCancel] = React.useState(false);
  const [fallbackPop, setFallbackPop] = React.useState(false);
  const [dualOpen, setDualOpen] = React.useState(false);
  const [submitShow, setSubmitShow] = React.useState(false);
  const [warned, setWarned] = React.useState(() => new Set(initial.reentered || []));

  const isApi = form.feedMode === "api";
  const label = `${form.bankName || "New"} · ${form.accountNumber ? maskAccount(form.accountNumber) : "—"}`;

  const set = (p) => setForm((f) => ({ ...f, ...p }));
  const setConn = (p) => setForm((f) => ({ ...f, connection: { ...f.connection, ...p } }));
  const setFile = (p) => setForm((f) => ({ ...f, fileConfig: { ...f.fileConfig, ...p } }));
  const setProc = (p) => setForm((f) => ({ ...f, processing: { ...f.processing, ...p } }));
  const markEdited = (k) => setForm((f) => ({ ...f, fileConfig: { ...f.fileConfig, edited: { ...f.fileConfig.edited, [k]: true } } }));

  const statusMap = {};
  STEPS.forEach((s, i) => {
    if (s.key === "modespec" && (isApi || !form.feedMode)) statusMap[s.key] = "na";
    else if (errorSteps[i]) statusMap[s.key] = "error";
    else statusMap[s.key] = i === step ? "current" : i < step ? "complete" : "upcoming";
  });

  const gotoStep = (i) => { setStep(i); setMaxReached((m) => Math.max(m, i)); window.scrollTo(0, 0); };
  const next = (force) => {
    const k = STEPS[step].key;
    const mm = k === "file" ? checks.filter((c) => c.status === "mismatch") : [];
    if (mm.length && !isView) { const { e, es } = validate(); setErrors(e); setErrorSteps(es); toast.error(`Fix the ${mm.length === 1 ? "value" : `${mm.length} values`} marked with a warning first`); return; }
    if (k === "mode" && force !== true && !isView && form.accountNumber && needsFallback(form, "credit_config") && fbState === "incomplete" && !form.fallbackAsked) { setFallbackPop(true); return; }
    let n = step + 1; if (STEPS[n]?.key === "modespec" && (isApi || !form.feedMode)) n += 1; gotoStep(Math.min(n, STEPS.length - 1)); };
  const back = () => { let p = step - 1; if (STEPS[p]?.key === "modespec" && (isApi || !form.feedMode)) p -= 1; gotoStep(Math.max(p, 0)); };

  // The system reads the sample on its own; nothing it finds is typed into the form (no AI pre-fill).
  const onPickFile = (name) => {
    setFile({ sampleFileName: name, detected: {}, edited: {} }); setAnalysing(true); setShowPreview(false);
    setTimeout(() => {
      setAnalysing(false);
      if (!systemRead(name)) { setShowPreview(false); toast.error("Could not read this file. Please use one of the demo files."); return; }
      setShowPreview(true);
      // Auto-detect (2 Dec): file format, separator, header row and column are filled from the file when still empty.
      const r = systemRead(name);
      if (r) setForm((f) => ({ ...f, fileConfig: { ...f.fileConfig, fileFormat: f.fileConfig.fileFormat || r.fileType || "", separator: f.fileConfig.separator || r.separator || "", startRow: f.fileConfig.startRow || (r.startRow ? String(r.startRow) : ""), startColumn: f.fileConfig.startColumn || (r.startColumn ? String(r.startColumn) : "") } }));
      // File first (2 Dec): fill the bank and account the file shows; the person checks and can change them.
      const d = detectAccountInSample(name);
      if (d && form.copiedFrom?.how !== "channel") { const a = accountMeta(d.bankName, d.accountNumber); set({ bankName: d.bankName, bankCode: d.bankCode, accountNumber: d.accountNumber, schemeCode: a?.schemeCode || "", schemeName: a?.schemeName || "", assetClass: a?.assetClass || "", fallbackAsked: false, readFromFile: ["bankName", "accountNumber"] }); toast.success(`Read from the file: ${d.bankName} · ${maskAccount(d.accountNumber)}. Check them below.`); }
      else toast.success("File read. Pick the bank and account below; each file setting is checked against the file.");
    }, 850);
  };
  const sys = systemRead(form.fileConfig.sampleFileName);
  const checks = form.fileConfig.sampleFileName ? fileChecks(form.fileConfig, sys, fileKeys(form.fileConfig.fileFormat)) : [];
  const check = (k) => { const c = checks.find((x) => x.key === k); return c ? <CheckBadge c={c} /> : null; };
  const warnKeys = checks.filter((c) => c.status === "mismatch").map((c) => c.key).join(",");
  React.useEffect(() => { if (warnKeys) setWarned((w) => new Set([...w, ...warnKeys.split(",")])); }, [warnKeys]);
  // The account's Manual feed: the mandatory fallback, and where SFTP details are copied from.
  const manual = manualSetupFor(collections.credit_config, form, "credit_config");
  const fbState = fallbackState(form, "credit_config", collections.credit_config);
  React.useEffect(() => {
    if (!manual || isView || form.feedMode === "manual" || form.sftpFrom?.id === manual.id) return;
    setForm((f) => ({ ...f, connection: { ...f.connection, fileNamePattern: f.connection.fileNamePattern || manual.connection?.fileNamePattern || "", matchType: manual.connection?.matchType || f.connection.matchType }, sftpFrom: { id: manual.id, label: `${paLabel(manual.paCode) || manual.paCode} · ${manual.bankName} ·${(manual.accountNumber || "").slice(-4)} · Manual`, how: "sftp" } }));
  }, [manual?.id, form.feedMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const splitList = (v, sep = ",") => String(v || "").split(sep).map((x) => x.trim()).filter(Boolean);
  const KEYLABEL = { fileType: "File format", separator: "Separator", startRow: "Header row", startColumn: "Header column" };
  const dualFields = [...warned].filter((k) => KEYLABEL[k]).map((k) => ({ key: k, label: KEYLABEL[k], value: k === "fileType" ? form.fileConfig.fileFormat : form.fileConfig[k] }));

  const validate = () => {
    const e = {}, es = {};
    if (!form.feedMode) { e.feedMode = "Pick how the file reaches CAMS"; es[1] = true; }
    if (!form.bankName) { e.bankName = "Select bank"; es[0] = true; }
    if (form.copiedFrom?.how === "copy" && form.accountNumber && form.accountNumber === get("credit_config", form.copiedFrom.id)?.accountNumber) { e.accountNumber = "Pick the new account. Copy to another account needs a different account number"; es[0] = true; }
    const dup = form.accountNumber && form.feedMode ? duplicateSetup(collections.credit_config, form, "credit_config") : null;
    if (dup) { e.duplicate = `This account already has a ${CREDIT_MODES[form.feedMode]?.label} feed from this aggregator. Use another channel`; es[form.copiedFrom?.how === "channel" ? 1 : 0] = true; }
    if (!form.fileConfig.sampleFileName) { e.sample = "Add a sample file. Every setting is checked against it"; es[0] = true; }
    checks.filter((c) => c.status === "mismatch").forEach((c) => { e["mm_" + c.key] = `${KEYLABEL[c.key]} does not match the sample. Fix it to send`; es[2] = true; });
    if (!form.accountNumber) { e.accountNumber = "Select account"; es[0] = true; }
    if (!form.paCode) { e.paCodes = "Select the payment aggregator for this file"; es[0] = true; }
    if (!form.feedOption) { e.feedOption = "Pick the feed option"; es[5] = true; }
    if (!form.fileConfig.fileFormat) { e.fileFormat = "File format required"; es[2] = true; }
    if (!form.fileConfig.startRow) { e.startRow = "Header position required"; es[2] = true; }
    if (isDelimited(form.fileConfig.fileFormat) && !form.fileConfig.separator) { e.separator = "File separator required"; es[2] = true; }
    if (form.feedMode === "email") {
      // Credit MIS PRD, email rules: trigger decides how many senders; every value trimmed, checked, no repeats.
      const EM = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
      const senders = splitList(form.connection.fromEmail); const subjects = splitList(form.connection.subject, ";");
      if (!senders.length) e.fromEmail = "Sender email ID is required.";
      else if (senders.some((x) => !EM.test(x))) e.fromEmail = "Enter a valid email ID.";
      else if (new Set(senders.map((x) => x.toLowerCase())).size !== senders.length) e.fromEmail = "The same sender is entered twice.";
      else if ((form.connection.trigger || "auto") === "auto" && senders.length !== 1) e.fromEmail = "Auto trigger takes exactly one sender. Use Manual trigger for more.";
      const rcv = (form.connection.receiverEmail || "").trim();
      if (!rcv) e.receiverEmail = "Receiver email ID is required.";
      else if (!EM.test(rcv)) e.receiverEmail = "Enter a valid email ID.";
      else if (!rcv.toLowerCase().endsWith(CAMS_DOMAIN)) e.receiverEmail = `Receiver must be a CAMS mailbox (${CAMS_DOMAIN})`;
      if (!subjects.length) e.subject = "Email subject is required.";
      else if (subjects.some((x) => x.replace(/%/g, "").length < 5)) e.subject = "Each subject needs at least 5 characters.";
      else if (new Set(subjects.map((x) => x.toLowerCase())).size !== subjects.length) e.subject = "The same subject is entered twice.";
      ["fromEmail", "receiverEmail", "subject"].forEach((k) => { if (e[k]) es[3] = true; });
      if (form.connection.zipOption === "zippw" && !form.connection._zipPassword && !form.connection.zipPasswordSet) { e.zipPassword = "ZIP password required"; es[3] = true; }
    }
    if (["email", "manual"].includes(form.feedMode)) {
      const fp = (form.connection.fileNamePattern || "").trim();
      const taken = (collections.credit_config || []).some((c) => c.id !== form.id && c.feedMode === form.feedMode && (c.connection?.fileNamePattern || "").trim().toLowerCase() === fp.toLowerCase() && c.paCode === form.paCode && c.accountNumber !== form.accountNumber);
      const msg = !fp ? "File Name Pattern is required." : fp.length < 3 ? "Minimum 3 characters are required." : fp.length > 50 || !/^[A-Za-z0-9_\- .%()]+$/.test(fp) ? "Invalid File Name Pattern." : taken ? "File Name Pattern already exists." : null;
      if (msg) { e.fileNamePattern = msg; es[3] = true; }
    }
    if (form.processing.reconciliationType === "Liability" && !form.processing.liabilityCategory) { e.liabilityCategory = "Pick the liability category"; es[4] = true; }
    return { e, es };
  };

  const persist = (d) => { const o = { ...d }; if (o.connection._password) o.connection = { ...o.connection, passwordSet: true, _password: "" }; if (o.connection._zipPassword) o.connection = { ...o.connection, zipPasswordSet: true, _zipPassword: "" }; return o; };

  const doSaveDraft = () => { savedRef.current = saveDraft("credit_config", persist(form), label); toast.success("Saved as Draft"); nav("/credit-mis"); };
  const doSubmit = () => {
    const { e, es } = validate();
    if (Object.keys(es).length) { setErrors(e); setErrorSteps(es); gotoStep(Object.keys(es).map(Number).sort((a, b) => a - b)[0]); toast.error("Please fix the highlighted fields"); return; }
    setErrors({}); setErrorSteps({});
    if (dualFields.length) setDualOpen(true); else setSubmitShow(true);
  };
  const doSend = (reentered) => { submit("credit_config", persist({ ...form, reentered: reentered || [], fallbackMissing: fbState === "incomplete" }), label); setDualOpen(false); setSubmitShow(false); setSent(true); window.scrollTo(0, 0); };
  const doReset = () => { setForm(JSON.parse(JSON.stringify(savedRef.current))); setErrors({}); setErrorSteps({}); toast("Changes reset"); };

  const accounts = accountsFor(form.bankName);
  const A = (key, value, apply) => af(key, value, apply, { bankName: form.bankName });

  const fillAgg = () => { const b = pick(BANKS); const a = pick(accountsFor(b.name)); set({ bankName: b.name, bankCode: b.code, accountNumber: a.accountNumber, schemeCode: a.schemeCode, assetClass: a.assetClass, paCode: form.paCode || pick(PA_OPTIONS).code, payMechanism: form.payMechanism || pick(PAY_MECHANISMS) }); };
  const fillModeSpec = (fm) => {
    if (fm === "email") setConn({ fromEmail: mockValue("fromEmail"), receiverEmail: mockValue("receiverEmail"), subject: mockValue("subject") + "%", fileNamePattern: mockValue("fileNamePattern"), zipOption: "zippw", _zipPassword: mockValue("password") });
    else if (fm === "auto") setConn({ url: "https://dashboard.razorpay.com/app/settlements/export", userId: mockValue("userId"), _password: mockValue("password") });
    else if (fm === "manual") setConn({ fileNamePattern: mockValue("fileNamePattern") + ".csv" });
  };
  // Prototype helper only: types the settings a person would read off the demo file.
  const fillFile = () => { const f = form.fileConfig.sampleFileName || pick(Object.keys(DEMO_FILES).filter((x) => !DEMO_FILES[x].standard)); if (!form.fileConfig.sampleFileName) onPickFile(f); const d = DEMO_FILES[f].detect; setFile({ fileFormat: d.fileType, separator: d.separator || "", startRow: String(d.startRow), startColumn: String(d.startColumn), instrumentStatus: "D", failureReasonCode: "R01" }); };
  const fillStep = () => {
    const k = STEPS[step].key;
    if (k === "mode") set({ feedMode: pick(Object.keys(CREDIT_MODES)) });
    else if (k === "agg") fillAgg();
    else if (k === "file") fillFile();
    else if (k === "modespec") fillModeSpec(form.feedMode);
    else if (k === "feed") set({ feedOption: pick(FEED_OPTIONS).code });
    else if (k === "proc") { const t = pick(RECON_TYPES); setProc({ reconciliationType: t, liabilityCategory: t === "Liability" ? pick(LIABILITY_CATEGORIES) : "" }); }
    else { if (!form.feedOption) set({ feedOption: "CREDIT_FEED" }); if (!form.bankName) fillAgg(); fillFile(); fillModeSpec(form.feedMode); }
    toast.success(k === "review" ? "All steps filled with sample data" : "Step filled with sample data");
  };

  if (sent) return (
    <SentScreen what="The Credit MIS setup for" name={label} edited={!!form.baseline} listPath="/credit-mis" listLabel="Back to Credit MIS"
      extra={fbState === "incomplete" ? <div className="sent-fallback" data-testid="sent-fallback"><b>This feed still needs its manual fallback.</b><span>Until a Manual feed exists for this account, it is flagged on the dashboard and to your functional manager.</span><button className="btn btn-primary" onClick={() => { const d = { ...defaults(), feedMode: "manual", paCode: form.paCode, bankName: form.bankName, bankCode: form.bankCode, accountNumber: form.accountNumber, schemeCode: form.schemeCode, schemeName: form.schemeName, assetClass: form.assetClass, payMechanism: form.payMechanism, feedOption: form.feedOption }; savedRef.current = d; setForm(d); setWarned(new Set()); setStep(0); setMaxReached(0); setShowPreview(false); setSent(false); nav("/credit-mis/new?mode=manual"); }} data-testid="sent-fallback-go">Set up the Manual fallback now</button></div> : null}
      anotherLabel="Set up another feed" onAnother={() => { const d = defaults(); savedRef.current = d; setForm(d); setStep(0); setMaxReached(0); setShowPreview(false); setSent(false); nav("/credit-mis/new"); }} />
  );

  return (
    <div data-testid="credit-mis-wizard">
      <div className="page-head"><div>
        <button className="link" onClick={() => nav("/credit-mis")}><ArrowLeft size={14} style={{ verticalAlign: -2 }} /> Back to list</button>
        <h1 style={{ marginTop: 6 }}>{isView ? "View Credit MIS setup" : mode === "edit" ? "Edit Credit MIS setup" : mode === "copy" ? "Copy to another account" : mode === "channel" ? "Add a channel for this feed" : "New Credit MIS setup"}</h1>
      </div></div>

      <div className="card wizard">
        {form.rejection && form.status === "rejected" && (
          <div className="reject-banner" data-testid="rejection-banner">
            <div>
              <h4>Sent back by {form.rejection.by}</h4>
              <p>{form.rejection.comment}</p>
              {form.fieldFlags && <ul className="fv-flags" data-testid="field-flags">{Object.values(form.fieldFlags).map((x) => <li key={x.label}><b>{x.label}:</b> {x.comment}</li>)}</ul>}
            </div>
          </div>
        )}
        <StepIndicator steps={STEPS} current={step} status={statusMap} onJump={gotoStep} maxReachable={Math.max(maxReached, step)} />
        <div style={{ padding: "0 24px 8px" }}><span className="af-hint" data-testid="autofill-hint"><Wand2 /> Prototype tip: click any empty field to auto-fill it with sample data</span></div>
        <fieldset className="wiz-body" disabled={isView} style={{ border: 0, margin: 0, minWidth: 0 }}>
          {STEPS[step].key === "mode" && (<>
            <div className="step-title">Mode &amp; Feed</div><p className="step-desc">How are Credit MIS files delivered?</p>
            <CopiedNote from={form.copiedFrom} />
            <div className="mode-cards">{Object.entries(CREDIT_MODES).filter(([k]) => !(form.copiedFrom?.how === "channel" && k === form.copiedFrom.mode)).map(([k, m]) => (
              <button key={k} className={"mode-card" + (form.feedMode === k ? " on" : "")} data-testid={"feed-" + k} onClick={() => set({ feedMode: k })}>
                <div className="mc-ico"><m.icon size={20} /></div><div><h4>{m.label}</h4><p>{m.desc}</p><div className="req">{m.req}</div></div>
              </button>))}</div>
            {errors.feedMode && <span className="field-error">{errors.feedMode}</span>}
            {errors.duplicate && form.copiedFrom?.how === "channel" && <span className="field-error">{errors.duplicate}</span>}
            {form.feedMode && <FallbackPanel state={form.accountNumber ? fbState : needsFallback(form, "credit_config") ? "pending" : "na"} manual={manual} modeLabel={CREDIT_MODES[form.feedMode]?.label} />}
          </>)}

          {STEPS[step].key === "agg" && (<>
            <div className="step-title">Sample file and account</div><p className="step-desc">Add one real, recent file from this aggregator first. The system reads it and fills in the bank and account it can find. Check them and change anything that is wrong; every file setting after this is checked against the file.</p>
            
            <FileDropZone fileName={form.fileConfig.sampleFileName} onPick={onPickFile} onClear={() => { setFile({ sampleFileName: null, detected: {}, edited: {}, overrides: {} }); setShowPreview(false); }} hint="Drop one real, recent file from this aggregator. The system reads it before you go on." />
            {errors.sample && <span className="field-error">{errors.sample}</span>}
            {analysing && <div className="analysing"><b>Reading the file</b><SkeletonBlock rows={4} label="Reading the file" /></div>}
            {!analysing && form.fileConfig.sampleFileName && sys && <AiReadPanel sys={sys} detected={null} />}
            {detectFor(form.fileConfig.sampleFileName)?.mismatch && showPreview && <div style={{ marginTop: 14 }}><Note kind="warn">The file's name and its content disagree about what kind of file it is. Check you picked the right file.</Note></div>}
            <div className="section-title">Aggregator and account{(form.readFromFile || []).length > 0 && <span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>· bank and account read from the file, you can edit them</span>}</div>

            <div className="form-grid">
              <div className="field full">
                <label className="field-label">Payment aggregator (one per file){errors.paCodes && <span className="field-error"> — {errors.paCodes}</span>}</label>
                <select className={"select" + (errors.paCodes ? " invalid" : "")} value={form.paCode} disabled={form.copiedFrom?.how === "channel"} onChange={(e) => set({ paCode: e.target.value })} data-testid="field-pa">
                  <option value="">Select aggregator…</option>
                  {PA_OPTIONS.map((o) => <option key={o.code} value={o.code}>{o.label} — {o.code}</option>)}
                </select>
                <span className="muted" style={{ fontSize: 12 }}>Sub-types (e.g. Razorpay Online vs Razorpay CMS) are separate codes because their files differ. Codes shown are placeholders until the exact identifiers from the Credit MIS document are loaded — matching depends on them.</span>
              </div>
              <div className="field"><label className="field-label">Payment Mechanism</label>
                <select className="select" value={form.payMechanism} data-testid="field-pay-mech" onFocus={() => { if (!form.payMechanism) set({ payMechanism: pick(PAY_MECHANISMS) }); }} onChange={(e) => set({ payMechanism: e.target.value })}><option value="">Select…</option>{PAY_MECHANISMS.map((m) => <option key={m}>{m}</option>)}</select></div>
              <div className="field"><label className="field-label">Account Category</label>
                <select className="select" value={form.accountCategory} data-testid="field-acc-cat" onChange={(e) => set({ accountCategory: e.target.value })}><option>Pool</option><option>Scheme</option></select></div>
              <div className="field"><label className="field-label">Bank Name {(form.readFromFile || []).includes("bankName") && <span className="from-file">Read from the file</span>}</label>
                <select className={"select" + (errors.bankName ? " invalid" : "")} value={form.bankName} disabled={form.copiedFrom?.how === "channel"} data-testid="field-credit-bank" onChange={(e) => { set({ readFromFile: [] }); const b = BANKS.find((x) => x.name === e.target.value); set({ bankName: e.target.value, bankCode: b?.code || "", accountNumber: "", schemeCode: "", assetClass: "" }); }}><option value="">Select bank…</option>{BANKS.map((b) => <option key={b.code} value={b.name}>{b.name}</option>)}</select></div>
              <div className="field"><label className="field-label">Account Number {(form.readFromFile || []).includes("accountNumber") && <span className="from-file">Read from the file</span>}</label>
                <select className={"select tnum" + (errors.accountNumber ? " invalid" : "")} value={form.accountNumber} disabled={!form.bankName || form.copiedFrom?.how === "channel"} data-testid="field-credit-account" onFocus={() => { if (!form.accountNumber && accounts.length) { const a = pick(accounts); set({ accountNumber: a.accountNumber, schemeCode: a.schemeCode, assetClass: a.assetClass }); } }} onChange={(e) => { const a = accountMeta(form.bankName, e.target.value); set({ accountNumber: e.target.value, schemeCode: a?.schemeCode || "", schemeName: a?.schemeName || "", assetClass: a?.assetClass || "", fallbackAsked: false }); }}><option value="">{form.bankName ? "Select account…" : "Select bank first"}</option>{accounts.map((a) => <option key={a.accountNumber} value={a.accountNumber}>{maskAccount(a.accountNumber)} — {subFundOf(a.schemeName)}</option>)}</select></div>
              <div className="field"><label className="field-label">Sub-fund</label><input className="input" readOnly value={subFundOf(form.schemeName || accountMeta(form.bankName, form.accountNumber)?.schemeName)} placeholder={form.accountCategory === "Pool" ? "Optional for Pool" : "From the scheme-bank master"} data-testid="field-credit-subfund" /><span className="muted" style={{ fontSize: 12 }}>From the scheme-bank master. Direct, growth and dividend plans share this deployment.</span></div>
              <div className="field"><label className="field-label">Asset Class</label><input className="input" readOnly value={form.assetClass} placeholder="Auto-filled" /></div>
            </div>
          </>)}

          {STEPS[step].key === "file" && (<>
            <div className="step-title">File Configuration</div><p className="step-desc">Enter the file settings yourself. The system has already read your sample and checks each one: a tick when it agrees, a warning when it does not. Fix every warning to go on.</p>
            {!form.fileConfig.sampleFileName && <Note kind="warn">No sample file yet. <button className="link" onClick={() => gotoStep(0)}>Add it in Account &amp; Sample</button> so these can be checked.</Note>}
            <HowRead credit />
            {showPreview && !analysing && (<>
              <div className="form-grid" style={{ marginTop: 18 }}>
                <div className="field full"><label className="field-label">Variant type <span className="muted">(which file this feed reads, when the aggregator sends more than one)</span></label>
                  <select className="select" style={{ maxWidth: 280 }} value={form.formatName || ""} onChange={(e) => set({ formatName: e.target.value })} data-testid="field-credit-variant"><option value="">Only one file from this channel</option>{VARIANTS.map((v) => <option key={v}>{v}</option>)}</select></div>
                <div className="field"><label className="field-label">File Format {form.fileConfig.sampleFileName && <span className="from-file">Detected from the file</span>}</label>
                  <select className="select" value={form.fileConfig.fileFormat} data-testid="field-credit-format" onChange={(e) => { setFile({ fileFormat: e.target.value }); markEdited("fileFormat"); }}><option value="">Select format…</option>{FILE_TYPES.map((t) => <option key={t}>{t}</option>)}</select>{errors.fileFormat && <span className="field-error">{errors.fileFormat}</span>}{check("fileType")}</div>
                {isDelimited(form.fileConfig.fileFormat) && <div className="field"><label className="field-label">File Separator</label><select className={"select" + (errors.separator ? " invalid" : "")} value={form.fileConfig.separator} onChange={(e) => { setFile({ separator: e.target.value }); markEdited("separator"); }}><option value="">Select…</option>{SEPARATORS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select>{check("separator")}</div>}
                <div className="field"><label className="field-label">Header Position (row, column)</label>
                  <div style={{ display: "flex", gap: 8 }}><input className="input tnum" style={{ width: 80 }} value={form.fileConfig.startRow} data-testid="field-credit-row" onChange={(e) => { setFile({ startRow: e.target.value }); markEdited("startRow"); }} /><input className="input tnum" style={{ width: 80 }} value={form.fileConfig.startColumn} onChange={(e) => { setFile({ startColumn: e.target.value }); markEdited("startRow"); }} /></div>{errors.startRow && <span className="field-error">{errors.startRow}</span>}{check("startRow")}{check("startColumn")}</div>
                <div className="field"><label className="field-label">Instrument Status <span className="muted">(optional)</span></label>
                  <select className="select" value={form.fileConfig.instrumentStatus} data-testid="field-instrument-status" onChange={(e) => setFile({ instrumentStatus: e.target.value, failureReasonCode: e.target.value === "C" ? "" : form.fileConfig.failureReasonCode })}>
                    <option value="">Not selected — use the file's status column</option><option value="C">Credit only</option><option value="D">Debit only</option>
                  </select>
                  <span className="muted" style={{ fontSize: 12 }} data-testid="instrument-hint">{form.fileConfig.instrumentStatus === "C" ? "Credit-only file: every row is a successful payment. The status column is not needed in mapping." : form.fileConfig.instrumentStatus === "D" ? "Debit-only file: every row is a failed / reversed payment. The status column is not needed in mapping." : "Not selected: the file's own status column is used, so it becomes mandatory in Column mapping."}</span></div>
                <div className="field"><label className="field-label">Reversal code (default)</label>
                  <select className="select" value={form.fileConfig.reversalCode} disabled={form.fileConfig.instrumentStatus === "C"} data-testid="field-reversal-code" onChange={(e) => setFile({ reversalCode: e.target.value })}>
                    <option value="">{form.fileConfig.instrumentStatus === "C" ? "Not needed for credit-only" : "Select reversal code…"}</option>
                    {REVERSAL_CODES.filter((r) => r.active).map((r) => <option key={r.code} value={r.code}>{r.code}</option>)}
                  </select></div>
                <div className="field full reversal-order"><b>Which reversal reason is used?</b> 1. The reversal code / reason mapped from the file. 2. Only if that is blank: the default you pick here.</div>
                <div className="field"><label className="field-label">Failure Reason Code (default reason)</label>
                  <select className="select" value={form.fileConfig.failureReasonCode} disabled={form.fileConfig.instrumentStatus === "C"} data-testid="field-failure-code" onChange={(e) => setFile({ failureReasonCode: e.target.value })}>
                    <option value="">{form.fileConfig.instrumentStatus === "C" ? "Not needed for C (Credit)" : "Select reversal code…"}</option>
                    {REVERSAL_CODES.filter((r) => r.active).map((r) => <option key={r.code} value={r.code}>{r.code} — {r.remark}</option>)}
                  </select>
                  <span className="muted" style={{ fontSize: 12 }}>From the Reversal Remarks table. A code in the file always wins.</span></div>
              </div>
              <PreviewTable {...buildPreview(form.fileConfig.sampleFileName)} maxRows={40} caption={form.fileConfig.startRow ? "Whole sample. The highlighted row is the header row you entered" : "Whole sample. Click the row that holds the column names, or type it"} startColumn={parseInt(form.fileConfig.startColumn, 10) || 1} headerIdx={(parseInt(form.fileConfig.startRow, 10) || 0) - 1} onPickRow={isView ? undefined : (i) => { setFile({ startRow: String(i + 1) }); markEdited("startRow"); }} />
            </>)}
          </>)}

          {STEPS[step].key === "modespec" && (<>
            <div className="step-title">Mode-Specific Details — {CREDIT_MODES[form.feedMode]?.label}</div><p className="step-desc">Delivery details for the selected feed mode.</p>
            <CopiedNote from={form.sftpFrom} />
            {form.feedMode === "email" && (<>
              <div className="form-grid">
                <div className="field"><label className="field-label">Trigger</label><select className="select" value={form.connection.trigger || "auto"} onChange={(e) => setConn({ trigger: e.target.value })} data-testid="field-trigger"><option value="auto">Auto trigger (one sender)</option><option value="manual">Manual trigger (one or more senders)</option></select></div>
                <div className="field"><label className="field-label">{(form.connection.trigger || "auto") === "manual" ? "Sender email IDs (comma separated)" : "Sender email ID"}</label><input className={"input" + (errors.fromEmail ? " invalid" : "")} value={form.connection.fromEmail} onChange={(e) => setConn({ fromEmail: e.target.value })} onBlur={(e) => setConn({ fromEmail: splitList(e.target.value).join(", ") })} data-testid="field-from-email" {...A("fromEmail", form.connection.fromEmail, (v) => setConn({ fromEmail: v }))} />{errors.fromEmail && <span className="field-error">{errors.fromEmail}</span>}</div>
                <div className="field"><label className="field-label">Receiver Email ID <span className="muted">(CAMS mailbox)</span></label><input className={"input" + (errors.receiverEmail ? " invalid" : "")} value={form.connection.receiverEmail} data-testid="field-receiver-email" onChange={(e) => setConn({ receiverEmail: e.target.value })} {...A("receiverEmail", form.connection.receiverEmail, (v) => setConn({ receiverEmail: v }))} />{errors.receiverEmail && <span className="field-error">{errors.receiverEmail}</span>}</div>
                <div className="field full"><label className="field-label">Email Subject <span className="muted">— % for the part that changes daily</span></label><input className={"input" + (errors.subject ? " invalid" : "")} value={form.connection.subject} data-testid="field-email-subject" onChange={(e) => setConn({ subject: e.target.value })} {...A("subject", form.connection.subject, (v) => setConn({ subject: v + "%" }))} />{errors.subject ? <span className="field-error">{errors.subject}</span> : <span className="muted" style={{ fontSize: 12 }}>At least 5 characters. Separate more than one subject with a semicolon.</span>}
                  <PatternTester pattern={form.connection.subject} kind="like" names={[`${(form.connection.subject || "Daily Collection MIS").replace(/%/g, "")} 20-10-2026`, `${(form.connection.subject || "Daily Collection MIS").replace(/%/g, "")} 21-10-2026`, "RE: Settlement query"]} label="Recent subjects" /></div>
                <div className="field"><label className="field-label">File Name Pattern</label><input className={"input" + (errors.fileNamePattern ? " invalid" : "")} value={form.connection.fileNamePattern} data-testid="field-file-pattern" maxLength={50} onChange={(e) => setConn({ fileNamePattern: e.target.value })} placeholder="CreditMIS_" {...A("fileNamePattern", form.connection.fileNamePattern, (v) => setConn({ fileNamePattern: v }))} />{errors.fileNamePattern ? <span className="field-error">{errors.fileNamePattern}</span> : <span className="muted" style={{ fontSize: 12 }}>3 to 50 characters: letters, numbers, _ - . space</span>}</div>
                <div className="field"><label className="field-label">Match Type</label><select className="select" value={form.connection.matchType} onChange={(e) => setConn({ matchType: e.target.value })}>{["Prefix", "Suffix", "Contains", "Exact"].map((t) => <option key={t}>{t}</option>)}</select></div>
                <div className="field full"><PatternTester pattern={form.connection.fileNamePattern} kind={form.connection.matchType} names={misNames(form)} label="Attachments seen" /></div>
                <div className="field"><label className="field-label">File Format ZIP</label><select className="select" value={form.connection.zipOption} data-testid="field-zip" onChange={(e) => setConn({ zipOption: e.target.value })}><option value="none">No ZIP</option><option value="zip">ZIP without password</option><option value="zippw">ZIP with password</option></select></div>
                {form.connection.zipOption === "zippw" && <div className="field"><label className="field-label">ZIP Password</label><PasswordInput value={form.connection._zipPassword} onChange={(v) => setConn({ _zipPassword: v })} id="field-zip-password" onFocus={() => { if (!form.connection._zipPassword) setConn({ _zipPassword: mockValue("password") }); }} />{errors.zipPassword && <span className="field-error">{errors.zipPassword}</span>}</div>}
                <div className="field full"><label className="field-label">Accepted attachment types</label><div className="chip-row">{attachmentTypesFor(form.fileConfig.fileFormat, form.connection.zipOption).map((t) => <span key={t} className="chip chip-previous tnum">{t}</span>)}</div></div>
              </div>
              <div className="email-rules"><b>What happens to each email</b><div><Check size={13} /> From, receiver, subject and file name match → file is validated and loaded.</div><div><X size={13} /> Anything else → <b>rejected and logged</b> with the reason, for review and reprocess.</div></div>
              <div style={{ marginTop: 12 }}><VaultNote /></div>
            </>)}
            {form.feedMode === "auto" && (<><div className="form-grid">
              <div className="field"><label className="field-label">URL</label><input className="input" value={form.connection.url} onChange={(e) => setConn({ url: e.target.value })} data-testid="field-credit-url" {...af("url", form.connection.url, (v) => setConn({ url: "https://dashboard.razorpay.com/app/settlements/export" }), {})} /></div>
              <div className="field"><label className="field-label">User ID</label><input className="input" value={form.connection.userId} data-testid="field-credit-userid" onChange={(e) => setConn({ userId: e.target.value })} {...A("userId", form.connection.userId, (v) => setConn({ userId: v }))} /></div>
              <div className="field full"><label className="field-label">Password</label><PasswordInput value={form.connection._password} onChange={(v) => setConn({ _password: v })} id="field-credit-password" onFocus={() => { if (!form.connection._password) setConn({ _password: mockValue("password") }); }} /></div>
              <ScheduleField value={form.connection.schedule} onChange={(v) => setConn({ schedule: v })} />
            </div><div style={{ marginTop: 12 }}><VaultNote /></div>
            <TestConnection conn={{ url: form.connection.url, loginId: form.connection.userId }} mode="auto" /></>)}
            {form.feedMode === "manual" && <div className="form-grid">
              <div className="field"><label className="field-label">File Name Pattern</label><input className={"input" + (errors.fileNamePattern ? " invalid" : "")} value={form.connection.fileNamePattern} data-testid="field-manual-pattern" maxLength={50} onChange={(e) => setConn({ fileNamePattern: e.target.value })} placeholder="CreditMIS_" {...A("fileNamePattern", form.connection.fileNamePattern, (v) => setConn({ fileNamePattern: v }))} />{errors.fileNamePattern ? <span className="field-error">{errors.fileNamePattern}</span> : <span className="muted" style={{ fontSize: 12 }}>3 to 50 characters: letters, numbers, _ - . space</span>}</div>
              <div className="field"><label className="field-label">Match Type</label><select className="select" value={form.connection.matchType} onChange={(e) => setConn({ matchType: e.target.value })}>{["Prefix", "Suffix", "Contains", "Exact"].map((t) => <option key={t}>{t}</option>)}</select></div>
              <div className="field full"><PatternTester pattern={form.connection.fileNamePattern} kind={form.connection.matchType} names={misNames(form)} label="Files uploaded recently" /></div>
            </div>}
          </>)}

          {STEPS[step].key === "proc" && (<>
            <div className="step-title">Processing options</div><p className="step-desc">How this feed is used once its file is read.</p>
            <div className="toggle-list">
              <div className="toggle-row"><div className="tr-txt"><b>Take credit date and time from this file</b><span>The credit date and time on each transaction are updated from the MIS file.</span></div><div className="sw-wrap"><Toggle say checked={form.processing.dateTimeUpdate} onChange={(v) => setProc({ dateTimeUpdate: v })} id="toggle-datetime" /></div></div>
              <div className="toggle-row"><div className="tr-txt"><b>Active</b><span>Use this feed as soon as a teammate approves it. Off keeps it saved but not in use.</span></div><div className="sw-wrap"><Toggle say checked={form.processing.isActive} onChange={(v) => setProc({ isActive: v })} id="toggle-credit-active" /></div></div>
              <div className="toggle-row"><div className="tr-txt"><b>What this feed is for</b><span>Money coming in (subscription) or money going out (liability).</span></div><div className="sw-wrap segmented" data-testid="credit-recon-type">{RECON_TYPES.map((t) => <button key={t} className={form.processing.reconciliationType === t ? "on" : ""} onClick={() => setProc({ reconciliationType: t, liabilityCategory: t === "Liability" ? form.processing.liabilityCategory : "" })}>{t}</button>)}</div></div>
              {form.processing.reconciliationType === "Liability" && <div className="toggle-sub"><label className="field-label">Liability category</label><select className={"select" + (errors.liabilityCategory ? " invalid" : "")} style={{ maxWidth: 240 }} value={form.processing.liabilityCategory} onChange={(e) => setProc({ liabilityCategory: e.target.value })} data-testid="field-liability-cat"><option value="">Select…</option>{LIABILITY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>{errors.liabilityCategory && <span className="field-error">{errors.liabilityCategory}</span>}</div>}
            </div>
          </>)}

          {STEPS[step].key === "feed" && (<>
            <div className="step-title">Feed Option</div><p className="step-desc">What gets inserted for this account once the file is read.</p>
            <div className="feed-list" data-testid="feed-options">
              {FEED_OPTIONS.map((o) => (
                <label key={o.code} className={"feed-opt" + (form.feedOption === o.code ? " on" : "")}>
                  <input type="radio" name="feed" checked={form.feedOption === o.code} onChange={() => set({ feedOption: o.code })} data-testid={"feed-" + o.code} />
                  <div><b>{o.label.split(" — ")[0]}</b><span>{o.label.split(" — ")[1]}</span>{o.code === "NO_FEED" && <span className="muted">For banking-channel online credits that come with no MIS: each credit in the bank statement for this account is copied as its feed row. To be confirmed against how today's screen does it.</span>}</div>
                </label>
              ))}
            </div>
            {errors.feedOption && <span className="field-error">{errors.feedOption}</span>}
            <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>Options come from the Feed Option master (placeholder values until the master is loaded).</div>
          </>)}

          {STEPS[step].key === "review" && (<div data-testid="credit-review">
            <div className="step-title">Review &amp; Submit</div><p className="step-desc">Verify all details before submitting.</p>
            <CopiedNote from={form.copiedFrom} />
            <ChangesCard base={form.baseline} cur={form} />
            <div className="sc-review" data-testid="credit-review-checks">
              <h4>Checked against the sample{form.fileConfig.sampleFileName ? ` (${form.fileConfig.sampleFileName})` : ""}</h4>
              {checks.length === 0 && <p className="muted">No sample yet.</p>}
              {checks.map((c) => <CheckBadge key={c.key} c={c} compact />)}
              {dualFields.length > 0 && <div className="sc-badge unverified"><span className="sc-line">{dualFields.length} field{dualFields.length > 1 ? "s" : ""} showed a warning earlier. You will type {dualFields.length > 1 ? "them" : "it"} again when you send.</span></div>}
            </div>
            <FallbackPanel compact state={fbState} manual={manual} modeLabel={CREDIT_MODES[form.feedMode]?.label} />
            {/* Same review rule as Bank statements (2 Dec): critical fields marked, empty and switched-off fields hidden, one colour rule. */}
            <div className="rev-legend" data-testid="credit-review-legend"><span><i className="crit" />Critical: decides how the file is read</span><span><i className="ok" />Checked and agrees</span><span><i className="warn" />Fix before sending</span><span><i className="bad" />Blocked</span><span className="muted">Switches that are off are not listed.</span></div>
            <div className="review-grid">
              <div className="rev-card"><div className="rc-head"><h4>Sample &amp; Account</h4><button className="link" onClick={() => gotoStep(0)}>Edit</button></div><div className="rc-body">
                <RevRow k="Sample file" v={form.fileConfig.sampleFileName} /><RevRow crit k="Payment aggregator" v={form.paCode ? paLabel(form.paCode) : null} /><RevRow crit k="Account" v={form.accountNumber ? `${form.bankName} · ${maskAccount(form.accountNumber)}` : null} />
                <RevRow k="Sub-fund" v={subFundOf(form.schemeName)} optional /><RevRow k="Account category" v={form.accountCategory} /><RevRow k="Payment mechanism" v={form.payMechanism} optional /></div></div>
              <div className="rev-card"><div className="rc-head"><h4>Mode &amp; Feed</h4><button className="link" onClick={() => gotoStep(1)}>Edit</button></div><div className="rc-body">
                <RevRow crit k="Feed mode" v={CREDIT_MODES[form.feedMode]?.label} /><RevRow crit k="Feed option" v={form.feedOption ? feedOptionLabel(form.feedOption) : null} /></div></div>
              <div className="rev-card"><div className="rc-head"><h4>File Configuration</h4><button className="link" onClick={() => gotoStep(2)}>Edit</button></div><div className="rc-body">
                <RevRow crit k="Variant type" v={form.formatName} optional /><RevRow crit k="Format" v={form.fileConfig.fileFormat} /><RevRow crit k="Separator" v={form.fileConfig.separator} optional /><RevRow crit k="Header row, column" v={form.fileConfig.startRow ? `${form.fileConfig.startRow}, ${form.fileConfig.startColumn || 1}` : null} />
                <RevRow crit k="Instrument status" v={form.fileConfig.instrumentStatus === "C" ? "Credit only" : form.fileConfig.instrumentStatus === "D" ? "Debit only" : "From the file's status column"} /><RevRow k="Reversal code" v={form.fileConfig.reversalCode ? `${form.fileConfig.reversalCode} (file first)` : null} optional /><RevRow k="Failure reason" v={form.fileConfig.failureReasonCode} optional /></div></div>
              <div className="rev-card"><div className="rc-head"><h4>Processing</h4><button className="link" onClick={() => gotoStep(4)}>Edit</button></div><div className="rc-body">
                <RevRow crit k="Subscription or liability" v={`${form.processing.reconciliationType}${form.processing.liabilityCategory ? " · " + form.processing.liabilityCategory : ""}`} />
                {form.processing.dateTimeUpdate && <RevRow k="Credit date and time from this file" v="On" />}
                <RevRow k="Active" v={form.processing.isActive ? "Yes, once approved" : "No, saved but not used"} /></div></div>
            </div>
          </div>)}
        </fieldset>

        <div className="wiz-foot">
          <button className="btn btn-outline" onClick={back} disabled={step === 0} data-testid="credit-btn-back"><ArrowLeft size={15} /> Back</button>
          {STEPS[step].key !== "review" ? <button className="btn btn-primary" onClick={next} data-testid="credit-btn-next">Next <ArrowRight size={15} /></button> : !isView && <button className="btn btn-success" onClick={doSubmit} data-testid="credit-btn-submit"><Send size={15} /> Send for approval</button>}
          {isView && <span className="muted" style={{ marginLeft: 8 }}>View only{(form.remarks || []).length ? ` · ${form.remarks.length} authoriser remark(s)` : ""}</span>}
          <div className="spacer" />
          {!isView && <><button className="btn btn-fill" onClick={fillStep} data-testid="credit-btn-fill-step"><Wand2 size={15} /> {STEPS[step].key === "review" ? "Fill all steps" : "Fill this step"}</button>
          <button className="btn btn-outline" onClick={doSaveDraft} data-testid="credit-btn-draft"><Save size={15} /> Save as Draft</button>
          <button className="btn btn-ghost" onClick={() => setConfirmReset(true)}><RotateCcw size={15} /> Reset</button>
          <button className="btn btn-ghost" onClick={() => setConfirmCancel(true)} data-testid="credit-btn-cancel"><X size={15} /> Cancel</button></>}
        </div>
      </div>

      {confirmReset && <ConfirmModal id="credit-reset-modal" title="Reset configuration?" danger confirmLabel="Reset" message="Are you sure you want to reset? All unsaved changes will be discarded." onConfirm={doReset} onClose={() => setConfirmReset(false)} />}
      {submitShow && <Modal id="credit-submit-modal" title="Send for approval?" onClose={() => setSubmitShow(false)} footer={<><button className="btn btn-ghost" onClick={() => setSubmitShow(false)}>Cancel</button><button className="btn btn-primary" onClick={() => doSend([])} data-testid="credit-submit-ok"><Send size={15} /> Send</button></>}><p>A teammate checks this setup. Once approved it is used from the next file received.</p></Modal>}
      {dualOpen && <DualEntryModal fields={dualFields} onCancel={() => setDualOpen(false)} onConfirm={(keys) => doSend(keys)} />}
      {fallbackPop && <FallbackPopup modeLabel={CREDIT_MODES[form.feedMode]?.label} account={`${paLabel(form.paCode) || "this aggregator"} · ${form.bankName} ${maskAccount(form.accountNumber)}`}
        onPlan={() => { set({ fallbackAsked: true, fallbackPlanned: true }); setFallbackPop(false); setTimeout(() => next(true), 0); }}
        onLater={() => { set({ fallbackAsked: true }); setFallbackPop(false); setTimeout(() => next(true), 0); }}
        onClose={() => setFallbackPop(false)} />}
      {confirmCancel && <ConfirmModal id="credit-cancel-modal" title="Discard changes?" danger confirmLabel="Discard & leave" message="You have unsaved changes. Leaving now will discard them. Continue?" onConfirm={() => nav("/credit-mis")} onClose={() => setConfirmCancel(false)} />}
    </div>
  );
}

/** One review row (2 Dec): critical rows carry the accent bar; empty optional rows are not shown. */
function RevRow({ k, v, crit, optional }) {
  if (optional && !v) return null;
  return <div className={"rev-row" + (crit ? " critical" : "")}><span className="k">{k}{crit && <em className="kv-crit">Critical</em>}</span><span className="v">{v || "—"}</span></div>;
}

const misNames = (form) => { const pa = (form.paCode || "RAZORPAY").toUpperCase(); const ext = (form.fileConfig.fileFormat || "CSV").toLowerCase(); return [`CreditMIS_${pa}_20261021.${ext}`, `SETTLE_${pa}_20261021_MIS.${ext}`, `PA_CREDIT_${pa}_20261021.${ext}`, `${pa}_refunds_20261021.${ext}`]; };
