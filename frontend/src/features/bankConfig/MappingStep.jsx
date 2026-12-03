// Bank statement setup › Mapping (3 Dec). The same screens the super admin uses (Column mapping › Map columns,
// Transaction type mapping › Add value, Narration tags › Add / Edit tag), on one step, done by the person making the
// setup from its own sample. Everything here goes for approval with the setup.
import React from "react";
import { Sparkles, Plus, Pencil, Check, ShieldCheck, Tag, Columns3, ArrowLeftRight, KeyRound, AlertTriangle, Ban, Clock, Trash2 } from "lucide-react";
import { Note, Toggle, Chip, StatusPill } from "@/components/bits";
import { buildPreview, detectFor, sampleTable } from "@/mock/sampleFiles";
import { MAPPING_FIELDS, NARRATION_FIELDS, matchHeader, isStandard, suggestIncremental } from "@/lib/setupSchema";
import { tagFor, MATCH, TAGS } from "@/features/narration/NarrationTags";
import DateFormatBuilder, { defaultDateFmt, fmtString } from "@/features/mapping/DateFormatBuilder";

const SPLIT_AMOUNT = ["INSTRM_AMOUNT_CREDIT", "INSTRM_AMOUNT_DEBIT"];
const MANDATORY = ["VALUE_DATE"];

/** Every CAMS field, as on the super admin's Map columns screen: 15 statement fields and 10 narration-split fields. */
export const blankFields = () => [
  ...MAPPING_FIELDS.map(([k, a]) => ({ group: "input", systemField: k, attribute: a, mappedColumn: "", source: "manual", mandatory: MANDATORY.includes(k), incremental: false, status: "pending" })),
  ...NARRATION_FIELDS.map(([k, a]) => ({ group: "narration", systemField: k, attribute: a, mappedColumn: "", source: "manual", mandatory: false, incremental: false, status: "pending" })),
];
export const emptyMapping = (tags = [], newTypes = []) => ({ fields: [], narrationSplit: false, dateFmt: defaultDateFmt(), types: {}, newTypes, tags });

/** The sample's column names, read from the start row and start column on File configuration. */
export function sampleColumns(fc) {
  const p = buildPreview(fc.sampleFileName);
  if (!p) return [];
  const hi = (parseInt(fc.startRow, 10) || p.headerIdx + 1) - 1;
  const sc = (parseInt(fc.startColumn, 10) || 1) - 1;
  return (p.rows[hi] || []).slice(sc).map((c) => String(c || "").trim()).filter(Boolean);
}

/** Map by header name, as the editor's "Auto-map by header name" does. */
function autoMap(fields, cols) {
  const used = new Set(fields.filter((f) => f.status === "mapped").map((f) => f.mappedColumn));
  return fields.map((f) => {
    if (f.group !== "input" || f.status === "mapped") return f;
    const hit = cols.find((c) => !used.has(c) && matchHeader(f.systemField, c) && !(f.systemField === "BANK_STMT_DATE" && /value/i.test(c)));
    if (!hit) return f;
    used.add(hit);
    const conf = hit.replace(/[^a-z]/gi, "").toUpperCase() === f.systemField.replace(/[^A-Z]/g, "") ? 0.98 : 0.86;
    return { ...f, mappedColumn: hit, source: "header", status: "mapped", conf };
  });
}

const mapped = (m, k) => (m.fields || []).some((f) => f.systemField === k && f.status === "mapped");

/** The editor's save rules, applied before the step can be left. */
export function mappingProblems(form) {
  const fc = form.fileConfig;
  if (!fc.sampleFileName || isStandard(fc.fileType)) return [];
  const m = form.mapping || {};
  const f = m.fields || [];
  if (!f.length) return ["Map the columns"];
  const combined = mapped(m, "INSTRM_AMOUNT");
  const out = [];
  const req = f.filter((x) => x.mandatory && x.status !== "mapped" && !(combined && SPLIT_AMOUNT.includes(x.systemField)));
  if (req.length) out.push(`${req.length} required field(s) not mapped: ${req.map((x) => x.systemField).join(", ")}`);
  if (!mapped(m, "VALUE_DATE")) out.push("Value date must be mapped");
  if (!combined && !mapped(m, "INSTRM_AMOUNT_CREDIT") && !mapped(m, "INSTRM_AMOUNT_DEBIT")) out.push("Amount must be mapped (INSTRM_AMOUNT, or credit / debit amounts)");
  if (!mapped(m, "BANK_NARRATION") && !mapped(m, "BANK_DESCRIPTION")) out.push("Narration must be mapped");
  const inc = f.filter((x) => x.incremental && x.status === "mapped").length;
  if (inc < 3) out.push(`Enable at least 3 incremental flags (currently ${inc})`);
  if (Object.values(m.types || {}).some((v) => !v)) out.push("Pick CREDIT or DEBIT for every credit/debit value in the file");
  return out;
}

export default function MappingStep({ form, setMapping, isView, statusMap, tagRules, errors, banks }) {
  const fc = form.fileConfig;
  const m = { ...emptyMapping(), ...(form.mapping || {}) };
  const up = (patch) => setMapping({ ...m, ...patch });
  const std = isStandard(fc.fileType);
  const t = sampleTable(fc.sampleFileName);
  const meta = detectFor(fc.sampleFileName);
  const cols = sampleColumns(fc);
  const rows = (t?.data || []).filter((r) => r.length > 1);
  const [keyHint, setKeyHint] = React.useState(null);

  // First visit: every CAMS field listed, the statement fields matched by header name.
  React.useEffect(() => {
    if (isView || std || !fc.sampleFileName || (m.fields || []).length) return;
    up({ fields: autoMap(blankFields(), cols) });
  }, [fc.sampleFileName, std]); // eslint-disable-line react-hooks/exhaustive-deps

  const fields = m.fields || [];
  const combined = mapped(m, "INSTRM_AMOUNT");
  const stOf = (f) => (combined && SPLIT_AMOUNT.includes(f.systemField) ? "disabled" : f.status);
  const setField = (i, patch) => up({ fields: fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const mapCol = (i, col) => {
    let next = fields.map((f, j) => (j === i ? { ...f, mappedColumn: col, source: "manual", status: col ? "mapped" : "pending", conf: null } : f));
    if (fields[i].systemField === "INSTRM_AMOUNT" && col) next = next.map((f) => (SPLIT_AMOUNT.includes(f.systemField) ? { ...f, mappedColumn: "", status: "pending", incremental: false } : f));
    up({ fields: next });
  };
  const suggestKeys = () => {
    if (!t) return;
    const res = suggestIncremental(fields.map((f) => ({ ...f, status: stOf(f) })), t.header, t.data);
    up({ fields: fields.map((f) => ({ ...f, incremental: res.keys.includes(f.systemField) })) });
    setKeyHint(res);
  };
  const colOf = (k) => fields.find((f) => f.systemField === k && f.status === "mapped")?.mappedColumn;
  const cell = (row, col) => { if (!t || !col) return ""; const i = t.header.findIndex((h) => String(h).trim() === col); return i < 0 ? "" : String(row[i] || "").trim(); };
  const sampleOf = (col) => (rows[0] ? cell(rows[0], col) : "");

  // Transaction types: values in the mapped credit/debit column, converted with the table plus values added here.
  const activeTypes = (statusMap || []).filter((x) => x.status === "active");
  const known = (v) => m.newTypes.find((x) => x.source.toUpperCase() === v.toUpperCase()) || activeTypes.find((x) => String(x.source).toUpperCase() === v.toUpperCase());
  const statusCol = colOf("INSTRM_STATUS");
  const typeValues = statusCol ? [...new Set(rows.map((r) => cell(r, statusCol)).filter(Boolean))] : meta?.status?.style === "sign" ? meta.status.values : [];
  React.useEffect(() => {
    if (isView || !typeValues.length) return;
    const next = { ...(m.types || {}) }; let changed = false;
    typeValues.forEach((v) => { if (!(v in next)) { next[v] = known(v)?.system || ""; changed = true; } });
    if (changed) up({ types: next });
  }, [statusCol, typeValues.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [typeDraft, setTypeDraft] = React.useState(null);
  const addType = () => {
    const src = typeDraft.source.trim();
    if (!src || known(src)) return;
    const row = { source: src, system: typeDraft.system, seenAt: typeDraft.seenAt || form.bankName };
    up({ newTypes: [...m.newTypes, row], types: src in (m.types || {}) ? { ...m.types, [src]: row.system } : m.types });
    setTypeDraft(null);
  };

  // Narration tags: every approved tag, editable here; a change or a new tag goes with the setup.
  const [tagForm, setTagForm] = React.useState(null);
  const own = m.tags || [];
  const allTags = [...(tagRules || []).filter((r) => r.status === "active").map((r) => own.find((x) => x.editOf === r.id) || r), ...own.filter((x) => !x.editOf)];
  const ruleSet = allTags.map((r) => ({ ...r, status: "active" })).filter((r) => r.bank === "All banks" || r.bank === form.bankName);
  const saveTag = () => {
    if (tagForm.pattern.trim().length < 2) return;
    if (tagForm.match === "regex") { try { new RegExp(tagForm.pattern); } catch (e) { return; } }
    const row = { id: tagForm.id && own.some((x) => x.id === tagForm.id) ? tagForm.id : "nt_" + Date.now(), pattern: tagForm.pattern.trim(), match: tagForm.match, tag: tagForm.tag, bank: tagForm.bank, editOf: tagForm.editOf || null, isNew: true };
    up({ tags: [...own.filter((x) => x.id !== row.id && !(row.editOf && x.editOf === row.editOf)), row] });
    setTagForm(null);
  };
  const narrCol = colOf("BANK_NARRATION") || colOf("BANK_DESCRIPTION");
  const narrations = narrCol ? rows.map((r) => cell(r, narrCol)).filter(Boolean) : [];

  if (!fc.sampleFileName) return (<><div className="step-title">Mapping</div><Note kind="warn">Add a sample statement in Sample &amp; Bank first. The mapping is done on its columns.</Note></>);

  const inc = fields.filter((f) => f.incremental && f.status === "mapped").length;
  const pending = fields.filter((f) => f.group === "input" && stOf(f) === "pending").length;
  const byHeader = fields.filter((f) => f.source === "header" && f.status === "mapped").length;

  const row = (f) => {
    const i = fields.indexOf(f); const st = stOf(f); const dis = st === "disabled";
    return (
      <tr key={f.systemField} className={dis ? "row-disabled" : ""} data-testid={"mp-field-" + f.systemField}>
        <td className="sysfield">{f.systemField}{f.mandatory && <span className="req-star"> *</span>}</td>
        <td className="muted">{f.attribute}</td>
        <td>
          <select className="map-select" value={f.mappedColumn} disabled={isView || dis} onChange={(e) => mapCol(i, e.target.value)} data-testid={"mp-col-" + f.systemField}>
            {!f.mappedColumn && <option value="">{dis ? "Not used — INSTRM_AMOUNT is mapped" : "Not mapped — pick a column"}</option>}
            {cols.map((c) => <option key={c} value={c}>{c}</option>)}
            {f.mappedColumn && <option value="">Clear mapping</option>}
          </select>
          {f.mappedColumn && <div className="muted mp-sample">e.g. <span className="tnum">{sampleOf(f.mappedColumn) || "—"}</span></div>}
          {f.systemField === "VALUE_DATE" && f.status === "mapped" && <DateFormatBuilder value={m.dateFmt || defaultDateFmt()} onChange={(v) => up({ dateFmt: v })} sample={meta?.dateSample} disabled={isView} />}
          {/DATE|TIME/.test(f.systemField) && f.systemField !== "VALUE_DATE" && f.status === "mapped" && <div className="muted mp-sample">Read with the date format set on VALUE_DATE ({fmtString(m.dateFmt || defaultDateFmt())})</div>}
        </td>
        <td>{f.status === "mapped" ? <><Chip type={f.source} />{f.conf ? <span className="conf-pct">{Math.round(f.conf * 100)}%</span> : null}</> : null}</td>
        <td><button type="button" className={"mand-star" + (f.mandatory ? " on" : "")} disabled={isView || dis} onClick={() => setField(i, { mandatory: !f.mandatory })}>{f.mandatory ? "★ Mandatory" : "☆"}</button></td>
        <td><Toggle checked={!!f.incremental} disabled={isView || dis || f.status !== "mapped"} onChange={(v) => setField(i, { incremental: v })} id={"mp-incr-" + f.systemField} /></td>
        <td className="map-status">{st === "mapped" ? <span className="ok"><Check size={15} /> Mapped</span> : dis ? <span className="dis"><Ban size={13} /> Disabled</span> : <span className="pend"><Clock size={13} /> Pending</span>}</td>
      </tr>
    );
  };
  const head = <thead><tr><th>System Field</th><th>Attribute</th><th>Map to Column</th><th>Source</th><th>Mandatory</th><th>Incremental</th><th>Status</th></tr></thead>;

  return (
    <div data-testid="mapping-step">
      <div className="step-title">Column mapping, transaction types and narration tags</div>
      <p className="step-desc">The same screens the super admin uses, done here on your sample. Everything goes for approval with this setup.</p>

      {/* 1. Column mapping — the Map columns screen */}
      <section className="mp-block" data-testid="mp-columns">
        <h4><Columns3 size={15} aria-hidden="true" /> 1. Column mapping</h4>
        {std ? <Note kind="info" icon={ShieldCheck}><b>{fc.fileType}</b> is a bank standard format. A pre-built parser reads it, so there are no columns to map.</Note> : <>
          <div className="summary-banner"><Sparkles size={16} /> {cols.length} columns in your file. {byHeader} field{byHeader === 1 ? "" : "s"} mapped by header name, {pending} pending.
            {!isView && <button className="btn btn-outline btn-sm" style={{ marginLeft: "auto" }} onClick={() => up({ fields: autoMap(fields, cols) })} data-testid="mp-auto-map"><Sparkles size={13} /> Auto-map by header name</button>}</div>
          <div className="key-card">
            <KeyRound size={16} />
            <div>
              <b>Incremental flags — which columns make a row unique ({inc} on, minimum 3)</b>
              <span>Used together to recognise a row already loaded, so the same credit is never counted twice.</span>
              {keyHint && <span className={keyHint.unique ? "field-ok" : "field-warn"}>{keyHint.unique ? <Check size={12} /> : <AlertTriangle size={12} />} {keyHint.keys.join(" + ")} {keyHint.unique ? `are unique on all ${keyHint.rows} sample rows` : "still repeat on the sample — add another column"}</span>}
            </div>
            {!isView && <button className="btn btn-outline btn-sm" onClick={suggestKeys} data-testid="mp-suggest-keys">Suggest from sample</button>}
          </div>
          <div className="map-group">
            <h4>Bank Statement Input</h4>
            <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>★ marks a mandatory column: if a file arrives with that column blank, the whole file is rejected.</div>
            {combined && <Note kind="info">INSTRM_AMOUNT is mapped, so INSTRM_AMOUNT_CREDIT and INSTRM_AMOUNT_DEBIT are disabled.</Note>}
            <div className="mp-scroll"><table className="map">{head}<tbody>{fields.filter((f) => f.group === "input").map(row)}</tbody></table></div>
          </div>
          <div className="map-group">
            <div className="split-head">
              <h4>Bank Narration / Description Split</h4>
              <label className="flag-cell"><Toggle checked={!!m.narrationSplit} disabled={isView} onChange={(v) => up({ narrationSplit: v })} id="mp-narration-split" /><span>{m.narrationSplit ? "Enabled" : "Disabled – enable to map the extract fields"}</span></label>
            </div>
            {m.narrationSplit && <div className="mp-scroll"><table className="map">{head}<tbody>{fields.filter((f) => f.group === "narration").map(row)}</tbody></table></div>}
          </div>
        </>}
      </section>

      {/* 2. Transaction type mapping — the values in this file, and the Add value form */}
      <section className="mp-block" data-testid="mp-types">
        <div className="mp-head"><h4><ArrowLeftRight size={15} aria-hidden="true" /> 2. Transaction type mapping</h4>
          {!isView && !typeDraft && <button type="button" className="btn btn-outline btn-sm" onClick={() => setTypeDraft({ source: "", system: "CREDIT", seenAt: form.bankName })} data-testid="mp-type-add-open"><Plus size={14} /> Add value</button>}</div>
        {typeDraft && (
          <div className="dl-form" data-testid="mp-type-form">
            <h3>New value</h3>
            <label>Value in bank file<input className="input tnum" placeholder="e.g. CR" value={typeDraft.source} onChange={(e) => setTypeDraft({ ...typeDraft, source: e.target.value })} data-testid="mp-type-source" autoFocus /></label>
            <label>System value<select className="select" value={typeDraft.system} onChange={(e) => setTypeDraft({ ...typeDraft, system: e.target.value })}><option>CREDIT</option><option>DEBIT</option></select></label>
            <label>Seen at<input className="input" value={typeDraft.seenAt} onChange={(e) => setTypeDraft({ ...typeDraft, seenAt: e.target.value })} /></label>
            {typeDraft.source.trim() && known(typeDraft.source.trim()) && <span className="field-warn"><AlertTriangle size={12} /> “{typeDraft.source.trim()}” is already in the table</span>}
            <div className="acts"><button type="button" className="btn btn-ghost" onClick={() => setTypeDraft(null)}>Cancel</button><button type="button" className="btn btn-primary" onClick={addType} disabled={!typeDraft.source.trim() || !!known(typeDraft.source.trim())} data-testid="mp-type-add">Add to this setup</button></div>
          </div>
        )}
        <h5 className="mp-sub">In this file</h5>
        {std ? <p className="muted mp-foot">The standard format carries C and D, read as CREDIT and DEBIT.</p>
          : !typeValues.length ? <p className="muted mp-foot">{meta?.status?.style === "separate" || mapped(m, "INSTRM_AMOUNT_CREDIT") || mapped(m, "INSTRM_AMOUNT_DEBIT") ? "Credit and debit come from which amount column is filled — no values to convert. Credit column → CREDIT, debit column → DEBIT." : "Map the INSTRM_STATUS column above if the file has a credit/debit column."}</p>
          : <table className="map status-tbl"><thead><tr><th>Value in file</th><th>Rows in sample</th><th>System value</th><th>From</th></tr></thead>
              <tbody>{typeValues.map((v) => (
                <tr key={v} data-testid={"mp-type-row-" + v}>
                  <td className="tnum"><b>{v}</b></td>
                  <td className="tnum">{statusCol ? rows.filter((r) => cell(r, statusCol) === v).length : "—"}</td>
                  <td><div className="segmented" data-testid={"mp-type-" + v}>{["CREDIT", "DEBIT"].map((x) => <button key={x} type="button" disabled={isView} className={m.types?.[v] === x ? "on" : ""} onClick={() => up({ types: { ...m.types, [v]: x } })}>{x}</button>)}</div></td>
                  <td className="muted">{m.newTypes.some((x) => x.source.toUpperCase() === v.toUpperCase()) ? "Added in this setup" : known(v) ? "Already in the table" : <span className="field-warn"><AlertTriangle size={12} /> New value, goes for approval</span>}</td>
                </tr>
              ))}</tbody></table>}
        <h5 className="mp-sub">All values ({activeTypes.length + m.newTypes.length})</h5>
        <div className="mp-scroll"><table className="map status-tbl"><thead><tr><th>Value in bank file</th><th>System value</th><th>Seen at</th><th>Status</th><th /></tr></thead>
          <tbody>
            {m.newTypes.map((r) => <tr key={"n" + r.source}><td className="tnum"><b>{r.source}</b></td><td><span className={"dl-sys" + (r.system === "CREDIT" ? " credit" : "")}>{r.system}</span></td><td>{r.seenAt || "—"}</td><td><span className="bs-tag on">New, with this setup</span></td>
              <td>{!isView && <button type="button" className="link" onClick={() => up({ newTypes: m.newTypes.filter((x) => x !== r) })}><Trash2 size={13} /> Remove</button>}</td></tr>)}
            {activeTypes.map((r) => <tr key={r.id}><td className="tnum"><b>{r.source}</b></td><td><span className={"dl-sys" + (r.system === "CREDIT" ? " credit" : "")}>{r.system}</span></td><td>{r.seenAt || "—"}</td><td><StatusPill status={r.status} /></td><td /></tr>)}
          </tbody></table></div>
      </section>

      {/* 3. Narration tags — every tag, with Add tag and Edit, as on the Narration tags screen */}
      <section className="mp-block" data-testid="mp-tags">
        <div className="mp-head"><h4><Tag size={15} aria-hidden="true" /> 3. Narration tags</h4>
          {!isView && !tagForm && <button type="button" className="btn btn-outline btn-sm" onClick={() => setTagForm({ pattern: "", match: "contains", tag: TAGS[0], bank: form.bankName || "All banks" })} data-testid="mp-tag-add-open"><Plus size={14} /> Add tag</button>}</div>
        <p className="muted mp-foot">Rows whose narration fits a tag (bank charges, interest, GST…) load normally but stay out of matching. The first matching tag wins.</p>
        {tagForm && (
          <div className="dl-form" data-testid="mp-tag-form">
            <h3>{tagForm.editOf || tagForm.id ? "Change tag" : "New tag"}</h3>
            <label>Narration<select className="select" value={tagForm.match} onChange={(e) => setTagForm({ ...tagForm, match: e.target.value })}>{Object.entries(MATCH).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label>Text to look for<input className="input tnum" placeholder="e.g. BANK CHARGES" value={tagForm.pattern} onChange={(e) => setTagForm({ ...tagForm, pattern: e.target.value })} data-testid="mp-tag-pattern" autoFocus /></label>
            <label>Tag<select className="select" value={tagForm.tag} onChange={(e) => setTagForm({ ...tagForm, tag: e.target.value })}>{TAGS.map((x) => <option key={x}>{x}</option>)}</select></label>
            <label>Bank<select className="select" value={tagForm.bank} onChange={(e) => setTagForm({ ...tagForm, bank: e.target.value })}>{["All banks", ...new Set([form.bankName, ...(banks || [])].filter(Boolean))].map((b) => <option key={b}>{b}</option>)}</select></label>
            <div className="acts"><button type="button" className="btn btn-ghost" onClick={() => setTagForm(null)}>Cancel</button><button type="button" className="btn btn-primary" onClick={saveTag} disabled={tagForm.pattern.trim().length < 2} data-testid="mp-tag-save">Add to this setup</button></div>
          </div>
        )}
        <div className="mp-scroll"><table className="map"><thead><tr><th>Narration</th><th>Text to look for</th><th>Tag</th><th>Bank</th><th>Status</th><th /></tr></thead>
          <tbody>{allTags.map((r) => (
            <tr key={r.id} data-testid={"mp-tag-" + r.id}>
              <td>{MATCH[r.match]}</td><td><code className="dl-code">{r.pattern}</code></td><td><b>{r.tag}</b></td><td>{r.bank}</td>
              <td>{r.isNew ? <span className="bs-tag on">{r.editOf ? "Changed, with this setup" : "New, with this setup"}</span> : <StatusPill status={r.status} />}</td>
              <td>{!isView && <span className="mp-acts">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setTagForm({ id: r.isNew ? r.id : null, editOf: r.isNew ? r.editOf : r.id, pattern: r.pattern, match: r.match, tag: r.tag, bank: r.bank })} data-testid={"mp-tag-edit-" + r.id}><Pencil size={13} /> Edit</button>
                {r.isNew && <button type="button" className="link" onClick={() => up({ tags: own.filter((x) => x.id !== r.id) })}>Undo</button>}
              </span>}</td>
            </tr>
          ))}</tbody></table></div>
        {narrations.length > 0 && <>
          <h5 className="mp-sub">On your sample</h5>
          <table className="map"><thead><tr><th>Narration in the sample</th><th>Tag</th></tr></thead>
            <tbody>{narrations.map((n, i) => { const tg = tagFor(ruleSet, n); return <tr key={i}><td className="tnum">{n}</td><td>{tg ? <span className="bs-tag">{tg}</span> : <span className="muted">No tag, goes to matching</span>}</td></tr>; })}</tbody></table>
        </>}
      </section>

      {(errors || []).length > 0 && <div className="rev-issues" data-testid="mp-problems"><ul>{errors.map((x) => <li key={x}>{x}</li>)}</ul></div>}
    </div>
  );
}
