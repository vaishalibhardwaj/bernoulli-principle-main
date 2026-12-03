// Roles & Access › Field access and Mobile menus (2 Dec). Super admin only. Both apply straight away, with no change
// request, and every change writes an audit row.
import React from "react";
import { toast } from "sonner";
import { Smartphone, SlidersHorizontal } from "lucide-react";
import { useStore } from "@/state/store";
import { SCREENS, MODULES, mobileMenusOf } from "@/lib/access";
import { FIELD_SCREENS, FIELD_ROLES, ruleFor } from "@/lib/fieldAccess";

export function FieldAccessPanel() {
  const { collections, roles, upsert, addAudit } = useStore();
  const list = (collections.field_access || []).filter((r) => !r.removed);
  const roleRows = roles.filter((r) => FIELD_ROLES.includes(r.id));
  // With no rule, a field follows the screen permission: everyone with edit on the screen can change it.
  const editableNow = (screen, field, rid) => { const r = ruleFor(list, screen, field); return r ? (r.roles || []).includes(rid) : (roles.find((x) => x.id === rid)?.perms?.[screen] || []).includes("edit"); };
  const toggle = (screen, field, label, rid) => {
    const r = ruleFor(list, screen, field);
    const current = r ? r.roles || [] : roleRows.filter((x) => (x.perms?.[screen] || []).includes("edit")).map((x) => x.id);
    const next = current.includes(rid) ? current.filter((x) => x !== rid) : [...current, rid];
    upsert("field_access", { id: r?.id || `fa_${screen}_${field}`, screen, field, roles: next, updatedAt: new Date().toISOString() });
    addAudit({ entityType: "field_access", entityId: `${screen}.${field}`, entityLabel: `${FIELD_SCREENS[screen].label} › ${label}`, action: next.includes(rid) ? "Field opened to a role" : "Field made read-only for a role", comment: roles.find((x) => x.id === rid)?.name });
    toast.success(`${label}: ${next.includes(rid) ? "editable" : "read-only"} for ${roles.find((x) => x.id === rid)?.name}. Applies now.`);
  };
  const reset = (screen, field, label) => {
    const r = ruleFor(list, screen, field); if (!r) return;
    upsert("field_access", { ...r, removed: true });
    addAudit({ entityType: "field_access", entityId: `${screen}.${field}`, entityLabel: `${FIELD_SCREENS[screen].label} › ${label}`, action: "Field access reset to the screen permission" });
  };
  return (
    <div className="card fa" data-testid="field-access">
      <div className="card-head"><h3><SlidersHorizontal size={16} /> Field access</h3><span className="muted">Make any setup field editable or read-only for a role. It applies straight away, with no change request, and is recorded in History. Bank layout fields are set on Bank defaults.</span></div>
      {Object.entries(FIELD_SCREENS).map(([screen, def]) => (
        <div key={screen} className="fa-block">
          <h4>{def.label}</h4>
          <table className="table fa-table">
            <thead><tr><th>Field</th>{roleRows.map((r) => <th key={r.id}>{r.name}</th>)}<th /></tr></thead>
            <tbody>
              {def.fields.map(([field, label]) => {
                const rule = ruleFor(list, screen, field);
                return (
                  <tr key={field}>
                    <td><b>{label}</b>{rule ? <small className="fa-custom">Set by super admin</small> : <small>Follows the screen permission</small>}</td>
                    {roleRows.map((r) => <td key={r.id}><label className="fa-check"><input type="checkbox" checked={editableNow(screen, field, r.id)} onChange={() => toggle(screen, field, label, r.id)} data-testid={`fa-${screen}-${field}-${r.id}`} /> {editableNow(screen, field, r.id) ? "Can edit" : "Read-only"}</label></td>)}
                    <td>{rule && <button type="button" className="link" onClick={() => reset(screen, field, label)}>Reset</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

export function MobileMenusPanel() {
  const { collections, users, upsert, addAudit } = useStore();
  const menus = mobileMenusOf(collections);
  const candidates = MODULES.flatMap((m) => m.screens).filter((s) => !s.phase && s.nav !== false && ["recon"].includes(SCREENS[s.key]?.module) && !["file_upload", "manual_upload", "ingestion", "today"].includes(s.key));
  const set = (next, label, on) => {
    upsert("settings", { id: "mobile_menus", value: next });
    addAudit({ entityType: "mobile_menus", entityId: "mobile_menus", entityLabel: "Mobile menus", action: on ? "Menu allowed on mobile" : "Menu removed from mobile", comment: label });
    toast.success(`${label} ${on ? "is now available" : "is no longer available"} on mobile for managers with mobile access.`);
  };
  const people = users.filter((u) => u.mobileAccess);
  return (
    <div className="card fa" data-testid="mobile-menus">
      <div className="card-head"><h3><Smartphone size={16} /> Mobile menus</h3><span className="muted">Managers with Mobile access (set on Users) can open these on a phone, after signing in through CAMS Online with an OTP. Amounts and investor data are never shown on mobile. Back-office users stay desktop-only.</span></div>
      <div className="fa-block">
        <h4>Menus allowed on mobile</h4>
        <div className="fa-menus">
          {candidates.map((s) => {
            const on = menus.includes(s.key);
            return <label key={s.key} className={"bd-person" + (on ? " on" : "")}><input type="checkbox" checked={on} onChange={() => set(on ? menus.filter((x) => x !== s.key) : [...menus, s.key], s.label, !on)} data-testid={"mm-" + s.key} />{s.label}<small>{on ? "On mobile" : "Desktop only"}</small></label>;
          })}
        </div>
        <h4 style={{ marginTop: 16 }}>People with mobile access ({people.length})</h4>
        <p className="muted" style={{ marginTop: 0 }}>{people.length ? people.map((u) => u.name).join(", ") : "Nobody yet."} Change this from the ⋯ menu on Users.</p>
      </div>
    </div>
  );
}
