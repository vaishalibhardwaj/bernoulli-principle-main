import React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Plus, Search, Flag, AlertTriangle, Hourglass, FilePen, CheckCircle2, Eye, Pencil, Copy, History, ArrowRight } from "lucide-react";
import VersionsDrawer from "./VersionsDrawer";
import { useStore } from "@/state/store";
import MappingSummary from "@/features/mapping/MappingSummary";
import StatusStandardisation from "@/features/admin/StatusStandardisation";
import NarrationTags from "@/features/narration/NarrationTags";
import BankDefaults from "./BankDefaults";
import RowAction from "@/components/RowAction";
import { BANK_MODES } from "@/lib/constants";
import { subFundOf } from "@/mock/bankMaster";
import { hasCap } from "@/lib/access";
import { inScope, amcOfAccount, userAmcs } from "@/lib/org";
import { StatusPill } from "@/components/bits";
import { fallbackState, fallbackDue } from "@/lib/setupChecks";
import Picker from "@/components/Picker";
import { Drawer } from "@/components/Drawer";
import { maskAccount, timeAgo, formatDate } from "@/lib/format";
import { summarizeSetup } from "@/lib/setupSchema";

const SHORT_MODE = { auto: "Portal bot", manual: "SFTP / manual", email: "Email", api: "API" };
const TABS = [["all", "All"], ["active", "Active"], ["rejected", "Fix required"], ["pending", "Pending for approval"], ["draft", "Drafts"], ["inactive", "Inactive"]];

/**
 * Bank statement setup, built for daily use over many years:
 *  1. What needs me (fix / waiting / drafts) comes first.
 *  2. Banks, not 200 flat rows — each bank is one line; problems open by themselves.
 *  3. Rows show only what differs from the default; everything else is one click away in a side panel.
 */
export default function BankConfigLanding() {
  const { collections, perms, amcUser, personaUser } = useStore();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const canEdit = hasCap(perms, "bank_setup", "edit");
  const canApprove = hasCap(perms, "bank_setup", "approve");

  // Opens on Fix required when something was sent back; otherwise on All. The dropdown below changes it.
  const [tabPick, setTab] = React.useState(() => sp.get("status") || null);
  const [q, setQ] = React.useState(sp.get("q") || "");
  const [bankF, setBankF] = React.useState("all");
  const [typeF, setTypeF] = React.useState("all");
  const [shown, setShown] = React.useState(20);
  const [sel, setSel] = React.useState(null);
  const [versionsOf, setVersionsOf] = React.useState(null);
  // Four sections. Column mapping, transaction type mapping and narration tags keep their own permissions.
  const SECTIONS = [["list", "Accounts", "bank_setup"], ["mapping", "Column mapping", "mapping"], ["types", "Transaction type mapping", "status_std"], ["tags", "Narration tags", "narration_tags"], ["defaults", "Bank defaults", "bank_defaults"]].filter(([, , scr]) => hasCap(perms, scr));
  const [view, setViewRaw] = React.useState(() => { const v = new URLSearchParams(window.location.search).get("view"); return ["mapping", "types", "tags", "defaults"].includes(v) ? v : "list"; });
  const setView = (v) => { setViewRaw(v); const n = new URLSearchParams(window.location.search); n.set("view", v); setSp(n, { replace: true }); };

  React.useEffect(() => { if (sp.get("status") || sp.get("q")) { sp.delete("status"); setSp(sp, { replace: true }); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Only the AMC(s) this person is working on.
  const scoped = collections.bank_config.filter((c) => inScope(amcUser, amcOfAccount(c.accountNumber)));
  // Alerts at 15, 7 and 1 day before a portal password expires (legacy recon_bank_pwd_expiration_setup).
  const expiring = scoped.filter((c) => c.status === "active" && c.connection?.passwordValidUntil)
    .map((c) => ({ c, days: Math.ceil((new Date(c.connection.passwordValidUntil + "T00:00") - new Date(new Date().toDateString())) / 86400000) }))
    .filter((x) => x.days <= 15).sort((a, b) => a.days - b.days);
  const mineToFix = scoped.filter((c) => c.status === "rejected");
  const tab = tabPick || (mineToFix.length ? "rejected" : "all");
  const pending = scoped.filter((c) => c.status === "pending");
  const drafts = scoped.filter((c) => c.status === "draft");
  const count = (st) => (st === "all" ? scoped.length : scoped.filter((c) => c.status === st).length);

  const needle = q.trim().toLowerCase();
  const matches = (c) => !needle || c.bankName.toLowerCase().includes(needle) || c.accountNumber.includes(needle.replace(/\D/g, "") || "~") || (c.formatName || "").toLowerCase().includes(needle);
  const rows = scoped.filter((c) => (tab === "all" || c.status === tab) && matches(c));
  const bankNames = [...new Set(scoped.map((c) => c.bankName))].sort();
  const ORDER = ["rejected", "pending", "draft", "active", "inactive"];
  const fbOnly = sp.get("fallback") === "missing";
  const typeOf = (c) => (c.processing?.reconciliationType === "Liability" ? "Liability" : "Subscription");
  // Sort (1 Dec, documented in the PRD): status first (fix required, pending, draft, active, inactive), then most recently updated.
  const list = rows.filter((c) => (bankF === "all" || c.bankName === bankF) && (typeF === "all" || typeOf(c) === typeF) && (!fbOnly || fallbackState(c, "bank_config", collections.bank_config) === "incomplete"))
    .sort((x, y) => ORDER.indexOf(x.status) - ORDER.indexOf(y.status) || String(y.lastUpdated || "").localeCompare(String(x.lastUpdated || "")));

  return (
    <div className="bs" data-testid="bank-config-landing">
      <div className="bs-head">
        <div>
          <h1>Bank statement setup</h1>
        </div>
        {canEdit && view === "list" && <button className="btn btn-primary" onClick={() => nav("/bank-setup/new")} data-testid="btn-add-new"><Plus size={16} /> Add setup</button>}
      </div>

      <nav className="src-sections" role="tablist" aria-label="Bank statement setup sections">
        {SECTIONS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={view === k} className={view === k ? "on" : ""} onClick={() => setView(k)} data-testid={"view-" + k}>{l}</button>)}
      </nav>

      {["mapping", "types", "tags"].includes(view) && !hasCap(perms, { mapping: "mapping", types: "status_std", tags: "narration_tags" }[view], "edit") && (
        <div className="note info" style={{ marginBottom: 12 }} data-testid="super-admin-only"><Eye size={14} /><div><b>View only.</b> Column mapping, transaction type mapping and narration tags are changed only by the super admin. {hasCap(perms, { mapping: "mapping", types: "status_std", tags: "narration_tags" }[view], "approve") ? "You can approve their changes in To do." : ""}</div></div>
      )}
      {view === "mapping" ? <MappingSummary embedded type="bank" /> : view === "types" ? <StatusStandardisation embedded /> : view === "tags" ? <NarrationTags embedded /> : view === "defaults" ? <BankDefaults /> : <>
      {fbOnly && <div className="note warn" style={{ marginBottom: 12 }} data-testid="fallback-filter"><AlertTriangle size={14} /><div>Showing only setups whose account has <b>no manual fallback</b>. Open one and choose "Set it up". <button className="link" onClick={() => { sp.delete("fallback"); setSp(sp, { replace: true }); }}>Show all</button></div></div>}
      {/* 1 — What needs me */}
      <div className="bs-queue" data-testid="work-queue">
        {[
          ["rejected", "Fix required", mineToFix.length, AlertTriangle, "bad"],
          ["pending", "Pending approval", canApprove ? pending.filter((c) => c.owner !== personaUser.name.split(" ")[0]).length : pending.length, Hourglass, "warn"],
          ["draft", "Drafts", drafts.length, FilePen, "info"],
        ].map(([k, l, n, Icon, tone]) => (
          <button key={k} className={"bs-q tone-" + tone + (tab === k ? " on" : "") + (n ? "" : " zero")} onClick={() => setTab(tab === k ? "all" : k)} data-testid={"queue-" + k}>
            <Icon size={16} /><span>{l}</span><b className="fx-num">{n}</b>
          </button>
        ))}
        {mineToFix.length + pending.length + drafts.length === 0 && <span className="bs-calm"><CheckCircle2 size={15} /> Nothing needs you here</span>}
      </div>

      {canEdit && mineToFix.length > 0 && tab !== "pending" && tab !== "draft" && (
        <div className="bs-fix" data-testid="fix-list">
          {mineToFix.slice(0, 3).map((c) => (
            <div key={c.id} className="bs-fix-row">
              <AlertTriangle size={15} />
              <div><b>{c.bankName} ·{c.accountNumber.slice(-4)}</b><span>“{c.rejection?.comment}” — {c.rejection?.by}, {timeAgo(c.rejection?.date)}</span></div>
              <button className="btn btn-primary btn-sm" onClick={() => nav(`/bank-setup/edit/${c.id}`)} data-testid={"fix-" + c.id}>Fix <ArrowRight size={13} /></button>
            </div>
          ))}
        </div>
      )}

      {/* Portal passwords that expire soon (legacy alerts at 15, 7 and 1 day) */}
      {expiring.length > 0 && (
        <div className="bs-fix" data-testid="pwd-expiry">
          {expiring.slice(0, 4).map(({ c, days }) => (
            <div key={c.id} className="bs-fix-row">
              <AlertTriangle size={15} />
              <div><b>{c.bankName} ·{String(c.accountNumber).slice(-4)}: portal password {days <= 0 ? "has expired" : `expires in ${days} day${days === 1 ? "" : "s"}`}</b><span>{days <= 1 ? "Critical: the pull stops when it expires. Renew it now." : days <= 7 ? "Tell the operations supervisor and the bank relationship team." : "Plan the change with the bank."} Valid until {c.connection.passwordValidUntil}.</span></div>
              {canEdit && <button className="btn btn-outline btn-sm" onClick={() => nav(`/bank-setup/edit/${c.id}`)}>Update</button>}
            </div>
          ))}
          {expiring.length > 4 && <span className="muted" style={{ fontSize: 12 }}>and {expiring.length - 4} more</span>}
        </div>
      )}

      {/* 2 — Find */}
      <div className="bs-bar">
        <div className="search bs-search"><Search /><input className="input" placeholder="Search bank, account or last 4 digits" aria-label="Search bank, account or last 4 digits" value={q} onChange={(e) => setQ(e.target.value)} data-testid="search-input" /></div>
        <Picker value={bankF} onChange={(v) => { setBankF(v); setShown(20); }} label="Bank" testid="bank-filter" align="right" width={260} options={[{ value: "all", label: "All banks", count: bankNames.length }, ...bankNames.map((n) => ({ value: n, label: n, count: scoped.filter((c) => c.bankName === n).length }))]} />
        <Picker value={typeF} onChange={(v) => { setTypeF(v); setShown(20); }} label="Type" testid="type-filter" align="right" width={220} options={[{ value: "all", label: "All", count: scoped.length }, ...["Subscription", "Liability"].map((t) => ({ value: t, label: t, count: scoped.filter((c) => typeOf(c) === t).length }))]} />
        <Picker value={tab} onChange={(v) => { setTab(v); setShown(20); }} label="Status" testid="status-filter" align="right" width={250} options={TABS.map(([k, l]) => ({ value: k, label: l, count: count(k) }))} />
      </div>
      <div className="dl" data-testid="bank-groups" style={{ "--cols": "44px minmax(0, 2fr) minmax(0, 1fr) 200px 80px" }}>
        <div className="dl-h" aria-hidden="true"><span /><span>Account</span><span>Type</span><span>Status</span><span /></div>
        {rows.length === 0 && <div className="dl-empty">{needle ? `No account matches “${q}”.` : tab === "rejected" ? "Nothing needs a fix." : "Nothing here yet."}{canEdit && !needle && <button className="link" onClick={() => nav("/bank-setup/new")}>Add a setup</button>}</div>}
        <ul className="rq-list">
          {list.slice(0, shown).map((c) => {
            const Mode = BANK_MODES[c.downloadMode];
            const liab = c.processing?.reconciliationType === "Liability";
            return (
              <li key={c.id}>
                <button type="button" className="dl-r" onClick={() => setSel(c)} data-testid={"row-" + c.id}>
                  <span className="dl-ic" aria-hidden="true">{c.bankName.slice(0, 1)}</span>
                  {/* Account name and number lead; mode, variant, priority and last update are small (1 Dec). */}
                  <span className="dl-main acct-lead" title={`${BANK_MODES[c.downloadMode]?.label || c.downloadMode} · ${c.priority === "high" ? "High priority" : "Normal priority"} · updated ${timeAgo(c.lastUpdated)}`}>
                    <b><span className="tnum">{maskAccount(c.accountNumber)}</span> · {c.schemeName ? subFundOf(c.schemeName) : c.bankName}</b>
                    <small>{c.bankName} · <Mode.icon size={11} aria-hidden="true" /> {SHORT_MODE[c.downloadMode]}{c.priority === "high" ? <> · <span className="bs-tag prio"><Flag size={10} /> High</span></> : ""} · updated {timeAgo(c.lastUpdated)}</small>
                  </span>
                  <span className="dl-c">{liab ? `Liability · ${c.processing.liabilityCategory}` : "Subscription"}</span>
                  <span className="dl-st"><StatusPill status={c.status} />{fallbackState(c, "bank_config", collections.bank_config) === "incomplete" && <span className="bs-tag fb" title={`Due ${formatDate(fallbackDue(c))} · owner ${c.owner || "—"}`} data-testid="tag-fallback">Fallback missing</span>}</span>
                  <RowAction />
                </button>
              </li>
            );
          })}
        </ul>
        {list.length > shown && <button type="button" className="rq-more" onClick={() => setShown(shown + 20)}>Show {Math.min(20, list.length - shown)} more <span className="tnum">· {list.length - shown} left</span></button>}
      </div>
      </>}

      {sel && <SetupPanel c={sel} canEdit={canEdit} onClose={() => setSel(null)} nav={nav} onVersions={() => { setVersionsOf(sel); setSel(null); }} />}
      {versionsOf && <VersionsDrawer cfg={versionsOf} onClose={() => setVersionsOf(null)} />}
    </div>
  );
}

/** Everything about one setup, one click away: the key settings and every action, labelled. */
function SetupPanel({ c, canEdit, onClose, nav, onVersions }) {
  const { collections } = useStore();
  const facts = summarizeSetup({ ...c, kind: "bank_config" }).filter(([k]) => !["Bank", "Account"].includes(k));
  const keyFacts = facts.filter(([k]) => ["Download mode", "File type", "Schedule", "Subject pattern", "File name pattern", "Reconciliation type", "Direct match", "Compute running balance", "Is active"].includes(k));
  const [all, setAll] = React.useState(false);
  return (
    <Drawer id="setup-panel" title={`${c.bankName} · ${maskAccount(c.accountNumber)}`} subtitle={`${c.schemeName || ""} · last changed ${formatDate(c.lastUpdated)} by ${c.owner}`} onClose={onClose}
      footer={<div className="bs-panel-actions">
        <button className="btn btn-outline" onClick={() => nav(`/bank-setup/view/${c.id}`)}><Eye size={14} /> Open full setup</button>
        {canEdit && c.status !== "pending" && <button className="btn btn-primary" onClick={() => nav(`/bank-setup/edit/${c.id}`)} data-testid="panel-edit"><Pencil size={14} /> Edit</button>}
      </div>}>
      <div className="kv-line"><span>Status</span><StatusPill status={c.status} /></div>
      {fallbackState(c, "bank_config", collections.bank_config) === "incomplete" && <div className="note warn" style={{ marginTop: 10 }} data-testid="panel-fallback"><AlertTriangle size={14} /><div><b>Fallback missing.</b> This {BANK_MODES[c.downloadMode]?.label} setup has no Manual (SFTP) setup for the account yet. Owner {c.owner || "—"}, due {formatDate(fallbackDue(c))}. Flagged to the functional manager.{canEdit && <> <button className="link" onClick={() => nav(`/bank-setup/new?mode=manual&bank=${encodeURIComponent(c.bankName)}&account=${c.accountNumber}`)} data-testid="panel-fallback-go">Set it up</button></>}</div></div>}
      {c.rejection && c.status === "rejected" && <div className="note warn" style={{ marginTop: 10 }}><AlertTriangle size={14} /><div><b>Sent back by {c.rejection.by}:</b> {c.rejection.comment}</div></div>}
      <div className="bs-facts">{(all ? facts : keyFacts).map(([k, v]) => <div key={k}><span>{k}</span><b>{k === "Download mode" ? BANK_MODES[v]?.label || v : String(v)}</b></div>)}</div>
      <button className="link" onClick={() => setAll((a) => !a)}>{all ? "Show key settings only" : `Show all ${facts.length} settings`}</button>
      <div className="bs-more">
        {canEdit && <button className="bs-more-btn" onClick={() => nav(`/bank-setup/channel/${c.id}`)} data-testid="panel-channel"><Copy size={15} /><span><b>Add a channel for this account</b><em>Same account, another way in. Channel, connection and file settings start empty</em></span></button>}
        {canEdit && <button className="bs-more-btn" onClick={() => nav(`/bank-setup/copy/${c.id}`)} data-testid="panel-copy"><Copy size={15} /><span><b>Copy to another account</b><em>Same settings for a new account. Needs a new sample; passwords are not copied</em></span></button>}
        {["active", "inactive"].includes(c.status) && <button className="bs-more-btn" onClick={onVersions}><History size={15} /><span><b>Version history</b><em>See past versions, compare, roll back</em></span></button>}
      </div>
    </Drawer>
  );
}
