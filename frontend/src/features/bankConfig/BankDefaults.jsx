// Bank defaults (1 Dec): the CAMS central super admin sets each bank up once, on a dummy account. Every account setup at
// that bank takes these values on submit. A change here goes to a teammate for approval and, once approved, cascades to
// every account at the bank. The super admin also decides which fields, if any, other people may change, and who.
import React from "react";
import { Lock, Pencil, Plus, Hourglass, Check, Users } from "lucide-react";
import RowAction from "@/components/RowAction";
import { toast } from "sonner";
import { useStore } from "@/state/store";
import { hasCap } from "@/lib/access";
import { BANKS } from "@/mock/bankMaster";
import { Drawer } from "@/components/Drawer";
import FileDropZone from "@/components/FileDropZone";
import { Toggle } from "@/components/bits";
import { formatDate, timeAgo } from "@/lib/format";
import { FILE_TYPES, STANDARD_FORMATS, SEPARATORS, isStandard, isDelimited } from "@/lib/setupSchema";
import { systemRead } from "@/lib/setupChecks";
import { DEFAULT_FIELDS, defaultDiff, newDefault, showValue } from "@/lib/bankDefaults";

export default function BankDefaults() {
  const { collections, perms, personaUser, upsert, addAudit } = useStore();
  const canEdit = hasCap(perms, "bank_defaults", "edit");
  const defs = collections.bank_defaults || [];
  const [open, setOpen] = React.useState(null);
  const accountsAt = (bankName) => (collections.bank_config || []).filter((c) => c.bankName === bankName && c.status !== "rejected").length;
  const missing = BANKS.filter((b) => !defs.some((d) => d.bankName === b.name && d.status !== "draft"));
  const people = (collections.users || []).filter((u) => u.status === "active" && (u.roles || []).some((r) => ["role_platform_admin", "role_cst_recon_setup"].includes(r)));
  const nameOf = (id) => (collections.users || []).find((u) => u.id === id)?.name || id;
  // Roles a field can be opened to (RBAC): setup roles and Recon Ops. Changing this needs no change request.
  const roles = (collections.roles || []).filter((r) => ["role_platform_admin", "role_cst_recon_setup", "role_recon_ops"].includes(r.id));
  const roleName = (id) => roles.find((r) => r.id === id)?.name || id;

  const propose = (def, next, isNew) => {
    const changes = defaultDiff(isNew ? {} : def, next.values);
    const fieldsChanged = JSON.stringify(def.editableFields || []) !== JSON.stringify(next.editableFields) || JSON.stringify(def.editors || []) !== JSON.stringify(next.editors) || JSON.stringify(def.editorRoles || []) !== JSON.stringify(next.editorRoles);
    if (!changes.length && !fieldsChanged) { toast("Nothing has changed"); return; }
    upsert("bank_defaults", { ...def, status: isNew ? "draft" : def.status, pending: { ...next, by: personaUser.name, byId: personaUser.id, at: new Date().toISOString(), isNew: !!isNew } });
    addAudit({ entityType: "bank_defaults", entityId: def.id, entityLabel: `${def.bankName} default`, action: isNew ? "Submit new bank default for Approval" : "Submit bank default change for Approval", from: isNew ? "None" : `Version ${def.version}`, to: "Pending Approval", comment: changes.map((c) => `${c.label}: ${showValue(c.key, c.from)} → ${showValue(c.key, c.to)}`).join("; ") || "Who may edit which fields" });
    toast.success(`Sent for approval. Once approved it applies to ${accountsAt(def.bankName)} account setup${accountsAt(def.bankName) === 1 ? "" : "s"} at ${def.bankName}.`);
    setOpen(null);
  };

  return (
    <div className="bd" data-testid="bank-defaults">
      <p className="bd-lede">Each bank is set up once by the super admin, on a dummy account. Account setups at that bank take these values and only add what belongs to the account. A change here goes to a teammate and then applies to every account at the bank.</p>
      <div className="dl" data-testid="bd-list" style={{ "--cols": "minmax(150px, 1.2fr) minmax(170px, 1.4fr) minmax(120px, 1fr) 70px 110px 130px 70px" }}>
        <div className="dl-h"><span>Bank</span><span>File layout</span><span>Reading switches</span><span>Accounts</span><span>Fields opened</span><span>Status</span><span /></div>
        <ul>
          {defs.filter((d) => d.status !== "draft" || d.pending).map((d) => (
            <li key={d.id}>
              <button type="button" className="dl-r" onClick={() => setOpen({ def: d })} data-testid={"bd-row-" + d.bankCode}>
                <span className="dl-main"><b>{d.bankName}</b><small>Version {d.version} · {d.updatedBy}, {timeAgo(d.updatedAt)}</small></span>
                <span className="dl-c">{isStandard(d.fileType) ? `${d.fileType} (standard)` : `${d.fileType} · ${showValue("separator", d.separator)} · row ${d.startRow}, col ${d.startColumn}`}</span>
                <span className="dl-c">{[d.descendingOrder && "Newest first", d.runningBalanceCleanup && `Remove ${d.cleanupChars}`, d.computeRunningBalance && "Balance worked out"].filter(Boolean).join(" · ") || <span className="muted">Standard</span>}</span>
                <span className="dl-c tnum">{accountsAt(d.bankName)}</span>
                <span className="dl-c">{(d.editableFields || []).length ? <span className="bs-tag"><Users size={12} /> {d.editableFields.length} for {[(d.editorRoles || []).length && `${d.editorRoles.length} role${d.editorRoles.length > 1 ? "s" : ""}`, (d.editors || []).length && `${d.editors.length} ${d.editors.length > 1 ? "people" : "person"}`].filter(Boolean).join(", ") || "nobody"}</span> : <span className="muted"><Lock size={12} /> None</span>}</span>
                <span className="dl-st">{d.pending ? <span className="pill pill-pending"><span className="dot" />Change waiting</span> : <span className="pill pill-active"><span className="dot" />Active</span>}</span>
                <RowAction edit={canEdit} />
              </button>
            </li>
          ))}
        </ul>
      </div>
      {missing.length > 0 && (
        <div className="bd-missing" data-testid="bd-missing">
          <b>No default yet:</b> {missing.map((b) => b.name).join(", ")}. These banks don't appear when someone adds an account setup.
          {canEdit && missing.map((b) => <button key={b.code} type="button" className="btn btn-outline btn-sm" onClick={() => setOpen({ def: newDefault(b.name, b.code), isNew: true })} data-testid={"bd-new-" + b.code}><Plus size={13} /> Set up {b.name}</button>)}
        </div>
      )}
      {open && <DefaultDrawer def={open.def} isNew={open.isNew} canEdit={canEdit && !(open.def.pending && !open.isNew)} accounts={accountsAt(open.def.bankName)} people={people} nameOf={nameOf} roles={roles} roleName={roleName} onClose={() => setOpen(null)} onSubmit={(next) => propose(open.def, next, open.isNew)} />}
    </div>
  );
}

function DefaultDrawer({ def, isNew, canEdit, accounts, people, nameOf, roles, roleName, onClose, onSubmit }) {
  const pick = (src) => Object.fromEntries(DEFAULT_FIELDS.map(({ key }) => [key, src[key]]));
  const [v, setV] = React.useState(() => pick(def.pending?.values || def));
  const [fields, setFields] = React.useState(def.pending?.editableFields || def.editableFields || []);
  const [editors, setEditors] = React.useState(def.pending?.editors || def.editors || []);
  const [editorRoles, setEditorRoles] = React.useState(def.pending?.editorRoles || def.editorRoles || []);
  const [sample, setSample] = React.useState(def.sampleFileName);
  const [editing, setEditing] = React.useState(!!isNew);
  const set = (k, val) => setV((x) => ({ ...x, [k]: val }));
  // The super admin's sample: the system reads it and fills the layout in (AI as maker); the super admin checks it.
  const onPick = (name) => {
    setSample(name);
    const s = systemRead(name);
    if (!s) { toast.error("Could not read this file. Please use one of the demo files."); return; }
    setV((x) => ({ ...x, fileType: s.fileType || x.fileType, separator: s.separator || "", startRow: s.startRow ? String(s.startRow) : "", startColumn: s.startColumn ? String(s.startColumn) : "", descendingOrder: s.descending === true, runningBalanceCleanup: !!(s.affixes || []).length, cleanupChars: (s.affixes || []).join(", ") }));
    toast.success("Read from the dummy account's statement. Check each value before sending.");
  };
  const diff = defaultDiff(isNew ? {} : def, v);
  const std = isStandard(v.fileType);
  return (
    <Drawer id="bank-default" title={`${def.bankName} default${isNew ? " (new)" : ` · version ${def.version}`}`} subtitle={isNew ? def.dummyAccount : `Set by ${def.updatedBy}, ${formatDate(def.updatedAt)} · used by ${accounts} account setup${accounts === 1 ? "" : "s"}`} onClose={onClose}
      footer={<div className="bs-panel-actions">
        <button className="btn btn-ghost" onClick={onClose}>Close</button>
        {canEdit && !editing && <button className="btn btn-primary" onClick={() => setEditing(true)} data-testid="bd-edit"><Pencil size={14} /> Change the default</button>}
        {canEdit && editing && <button className="btn btn-primary" disabled={!v.fileType} onClick={() => onSubmit({ values: v, editableFields: fields, editors, editorRoles, sampleFileName: sample })} data-testid="bd-submit">Send for approval</button>}
      </div>}>
      {def.pending && !isNew && <div className="note warn" style={{ marginBottom: 12 }}><Hourglass size={14} /><div><b>A change is waiting for approval</b>, sent by {def.pending.by}. It is reviewed in To do. Once approved it applies to every account at {def.bankName}.</div></div>}
      {editing && <>
        <div className="section-title" style={{ marginTop: 0 }}>Statement from the dummy account</div>
        <FileDropZone fileName={sample} onPick={onPick} onClear={() => setSample(null)} hint="Drop a statement from the bank's dummy account. The system reads the layout; you check it." />
      </>}
      <div className="section-title">Values every account at {def.bankName} takes</div>
      <div className="bd-fields">
        {DEFAULT_FIELDS.filter(({ key }) => !(std && ["separator", "startRow", "startColumn"].includes(key)) && !(key === "separator" && !isDelimited(v.fileType)) && !(key === "cleanupChars" && !v.runningBalanceCleanup)).map(({ key, label }) => {
          const changed = diff.some((d) => d.key === key);
          return (
            <div key={key} className={"bd-field" + (changed && !isNew ? " changed" : "")}>
              <span className="bd-k">{label}</span>
              {!editing ? <b>{showValue(key, def[key])}</b>
                : typeof def[key] === "boolean" || ["descendingOrder", "runningBalanceCleanup", "computeRunningBalance"].includes(key) ? <Toggle say checked={!!v[key]} onChange={(x) => set(key, x)} id={"bd-" + key} />
                : key === "fileType" ? <select className="select" value={v.fileType} onChange={(e) => set("fileType", e.target.value)} data-testid="bd-fileType"><option value="">Select…</option><optgroup label="Bank standard formats">{Object.keys(STANDARD_FORMATS).map((k) => <option key={k}>{k}</option>)}</optgroup><optgroup label="Custom file">{FILE_TYPES.map((t) => <option key={t}>{t}</option>)}</optgroup></select>
                : key === "separator" ? <select className="select" value={v.separator} onChange={(e) => set("separator", e.target.value)}><option value="">Select…</option>{SEPARATORS.map(([x, l]) => <option key={l} value={x}>{l}</option>)}</select>
                : <input className="input tnum" value={v[key] ?? ""} onChange={(e) => set(key, e.target.value)} data-testid={"bd-" + key} />}
              {editing && changed && !isNew && <small className="bd-was">was {showValue(key, def[key])}</small>}
              {editing && (
                <label className="bd-open"><input type="checkbox" checked={fields.includes(key)} onChange={(e) => setFields((f) => (e.target.checked ? [...f, key] : f.filter((x) => x !== key)))} data-testid={"bd-open-" + key} /> Others may change it</label>
              )}
              {!editing && (def.editableFields || []).includes(key) && <small className="bd-was"><Check size={11} /> Others may change it</small>}
            </div>
          );
        })}
      </div>
      <div className="section-title">Who may change the opened fields</div>
      {!editing ? <p className="muted" style={{ marginTop: 0 }}>{[...(def.editorRoles || []).map((r) => `Everyone with ${roleName(r)}`), ...(def.editors || []).map(nameOf)].join(", ") || "Nobody. Everyone sees these values read-only."}</p> : (
        <div className="bd-people">
          {fields.length === 0 && <p className="muted" style={{ margin: 0 }}>No field is opened, so everyone sees these values read-only.</p>}
          {fields.length > 0 && <p className="bd-sub">By role: everyone who holds it</p>}
          {fields.length > 0 && roles.map((r) => (
            <label key={r.id} className={"bd-person" + (editorRoles.includes(r.id) ? " on" : "")}><input type="checkbox" checked={editorRoles.includes(r.id)} onChange={(e) => setEditorRoles((x) => (e.target.checked ? [...x, r.id] : x.filter((y) => y !== r.id)))} data-testid={"bd-role-" + r.id} />{r.name}<small>Role</small></label>
          ))}
          {fields.length > 0 && <p className="bd-sub">Or named people</p>}
          {fields.length > 0 && people.map((u) => (
            <label key={u.id} className={"bd-person" + (editors.includes(u.id) ? " on" : "")}><input type="checkbox" checked={editors.includes(u.id)} onChange={(e) => setEditors((x) => (e.target.checked ? [...x, u.id] : x.filter((y) => y !== u.id)))} data-testid={"bd-editor-" + u.id} />{u.name}<small>{u.designation}</small></label>
          ))}
        </div>
      )}
      {editing && !isNew && diff.length > 0 && <div className="note info" style={{ marginTop: 14 }}><Users size={14} /><div>Once a teammate approves, {diff.length} value{diff.length > 1 ? "s" : ""} change{diff.length > 1 ? "" : "s"} on all {accounts} account setup{accounts === 1 ? "" : "s"} at {def.bankName}, except fields someone was allowed to change and did.</div></div>}
    </Drawer>
  );
}

