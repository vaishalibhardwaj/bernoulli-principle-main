// Central Setup › Recon › To do: what is waiting on the team, for the AMC picked at the top.
// A short header with the two counts that matter (to approve, sent back), then one list at a time.
// The three figures in the header are also the switch between the lists: To approve, Sent back to you, Requests from Ops.
// Drafts stay on each setup screen. The type filter, search and dates sit on one line above the list.
// Every list starts on today: all work still pending today. Changing a date filters by it. Long lists are grouped by type and load in steps; an item opens in a review window.
import React from "react";
import { Art } from "@/components/Art";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, FileText, Check, AlertTriangle, ListChecks } from "lucide-react";
import { fallbackState } from "@/lib/setupChecks";
import { banksWithDefault } from "@/lib/bankDefaults";
import { useStore } from "@/state/store";
import { inScope, amcOfAccount } from "@/lib/org";
import { maskAccount, timeAgo } from "@/lib/format";
import { normPa, PA_OPTIONS } from "@/lib/setupSchema";
import { greeting, longDate } from "@/features/home/NowStrip";
import ReviewQueue from "@/features/approvals/ReviewQueue";
import { useApprovals } from "@/features/approvals/useApprovals";
import Picker from "@/components/Picker";
import DateRange, { todayRange, inRange } from "@/components/DateRange";
import SetupTasks from "./SetupTasks";

const paName = (code) => PA_OPTIONS.find((o) => o.code === normPa(code))?.label || code || "Aggregator";
const STEP = 12;

export default function SetupTodo() {
  const { collections, amcUser, personaUser, activeAmc } = useStore();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const approvals = useApprovals();
  const [range, setRange] = React.useState(() => todayRange(false));

  // Setups of every kind, as one list of things a person can open and finish.
  const mine = (c) => inScope(amcUser, amcOfAccount(c.accountNumber));
  const items = [
    ...(collections.bank_config || []).filter(mine).map((c) => ({ c, kind: "Bank setup", who: c.bankName, what: maskAccount(c.accountNumber), path: `/bank-setup/edit/${c.id}` })),
    ...(collections.credit_config || []).filter(mine).map((c) => ({ c, kind: "Credit MIS setup", who: paName(c.paCode || (c.paCodes || [])[0]), what: `${c.bankName} · ${maskAccount(c.accountNumber)}`, path: `/credit-mis/edit/${c.id}` })),
    ...(collections.bank_mapping || []).map((c) => ({ c, kind: "Column mapping", who: c.type === "credit" ? paName(c.paCode || (c.paCodes || [])[0]) : c.bankName, what: c.formatName || "Standard layout", path: `/mapping/${c.type}/${c.id}` })),
  ];
  const when = (x) => (x.c.status === "rejected" ? x.c.rejection?.date : x.c.lastUpdated);
  const sentBack = items.filter((x) => x.c.status === "rejected" && inRange(when(x), range));
  const requests = (collections.setup_requests || []).filter((t) => t.status === "open" && inScope(amcUser, t.amc));
  const toApprove = approvals.filter((a) => !a.own && inRange(a.when, range));

  const counts = { approve: toApprove.length, fix: sentBack.length, requests: requests.length };
  const first = ["approve", "fix"].find((k) => counts[k]) || "approve";
  const tab = sp.get("tab") || first;
  const setTab = (t) => setSp({ tab: t }, { replace: true });
  const dates = <span className="rq-dates"><DateRange value={range} onChange={setRange} testid="todo-dates" /></span>;

  return (
    <div className="bs todo" data-testid="setup-todo">
      <header className="todo-head">
        <div className="todo-hello">
          <h1>{greeting()}, {personaUser.name.split(" ")[0]}</h1>
          <p>{longDate()}{activeAmc ? <> · <b>{activeAmc}</b></> : null}</p>
        </div>
        <div className="todo-stats" role="tablist" aria-label="What needs you">
          {[["approve", "To approve", counts.approve, ""], ["fix", "Sent back to you", counts.fix, counts.fix ? " warn" : ""], ["requests", "Requests from Ops", counts.requests, ""]].map(([k, label, n, tone]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={"todo-stat" + (tab === k ? " on" : "") + tone} onClick={() => setTab(k)} data-testid={k === "approve" ? "todo-approve" : k === "fix" ? "todo-fix" : "todo-requests"}>
              <span>{label}</span><b className="tnum">{n}</b>
            </button>
          ))}
        </div>
      </header>

      <OnboardingChecklist collections={collections} mine={mine} amc={activeAmc} nav={nav} />

      <div className="todo-body" key={tab}>
        {tab === "approve" && <ReviewQueue items={approvals.filter((a) => !a.own)} range={range} testid="todo-queue" extra={dates} />}
        {tab === "requests" && <SetupTasks embedded />}
        {tab === "fix" && <WorkList extra={dates} list={sentBack} fix when={when} onOpen={(x) => nav(x.path)} />}
      </div>
    </div>
  );
}

/**
 * AMC onboarding checklist (1 Dec): what must be true before an AMC's recon setup is complete. Each line is worked out
 * from the setups themselves; a line that is not done opens the place to fix it.
 */
function OnboardingChecklist({ collections, mine, amc, nav }) {
  const bank = (collections.bank_config || []).filter((c) => mine(c) && c.status !== "rejected");
  const credit = (collections.credit_config || []).filter((c) => mine(c) && c.status !== "rejected");
  const withDefault = banksWithDefault(collections.bank_defaults);
  const noDefault = [...new Set(bank.map((c) => c.bankName))].filter((b) => !withDefault.includes(b));
  const noFallback = bank.filter((c) => fallbackState(c, "bank_config", collections.bank_config) === "incomplete").length + credit.filter((c) => fallbackState(c, "credit_config", collections.credit_config) === "incomplete").length;
  const sentBack = [...(collections.bank_config || []), ...(collections.credit_config || [])].filter((c) => mine(c) && c.status === "rejected").length;
  const banks = [...new Set(bank.map((c) => c.bankName))];
  const unmapped = banks.filter((b) => !(collections.bank_mapping || []).some((m) => m.type === "bank" && m.bankName === b && m.status === "active")).length;
  const items = [
    ["Every bank this AMC uses has a default setup", noDefault.length, noDefault.length ? `${noDefault.join(", ")}` : null, "/bank-setup?view=defaults"],
    ["Every automatic setup has a manual (SFTP) fallback", noFallback, noFallback ? `${noFallback} setup${noFallback > 1 ? "s" : ""} missing it` : null, "/bank-setup?fallback=missing"],
    ["Column mapping is approved for every bank", unmapped, unmapped ? `${unmapped} bank${unmapped > 1 ? "s" : ""} without an approved mapping` : null, "/bank-setup?view=mapping"],
    ["No setup is waiting to be fixed", sentBack, sentBack ? `${sentBack} sent back` : null, "/bank-setup?status=rejected"],
  ];
  const done = items.filter(([, n]) => !n).length;
  return (
    <details className="obc" data-testid="onboarding-checklist" open={done < items.length}>
      <summary><ListChecks size={16} aria-hidden="true" /><b>AMC onboarding checklist{amc ? ` · ${amc}` : ""}</b><span className="tnum">{done} of {items.length} done</span></summary>
      <ul>
        {items.map(([t, n, sub, path]) => (
          <li key={t} className={n ? "todo" : "done"}>
            {n ? <AlertTriangle size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
            <span>{t}{sub && <small>{sub}</small>}</span>
            {n > 0 && <button type="button" className="link" onClick={() => nav(path)}>Fix <ArrowRight size={12} /></button>}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Sent back or drafts: grouped by type, a few rows per type, more on request. */
function WorkList({ list, fix, when, onOpen, extra }) {
  const [kind, setKind] = React.useState("all");
  const [shown, setShown] = React.useState({});
  const kinds = [...new Set(list.map((x) => x.kind))];
  const groups = (kind === "all" ? kinds : [kind]).map((k) => [k, list.filter((x) => x.kind === k)]).filter(([, l]) => l.length);
  if (!list.length) return <div className="rq">{extra && <div className="rq-bar">{extra}</div>}<div className="empty rq-empty" data-testid={"todo-list-" + (fix ? "fix" : "drafts")}><Art name="badges" size={64} /><h3>{fix ? "Nothing sent back" : "No drafts"}</h3><p>{fix ? "Every change you sent was approved or is still with a teammate." : "Anything you save without sending shows here."}</p></div></div>;
  return (
    <div className="rq" data-testid={"todo-list-" + (fix ? "fix" : "drafts")}>
      <div className="rq-bar"><Picker value={kind} onChange={setKind} label="Show" testid="fix-kind" width={260} options={[{ value: "all", label: "All types", count: list.length }, ...kinds.map((k) => ({ value: k, label: k, count: list.filter((x) => x.kind === k).length }))]} />{extra}</div>
      <div className="rq-panel">{groups.map(([k, l]) => {
        const lim = shown[k] ?? Math.min(kind === "all" ? 4 : STEP, l.length);
        return (
          <section key={k} className="rq-group">
            {kind === "all" && <header className="rq-gh"><h3>{k}</h3><em className="tnum">{l.length}</em></header>}
            <ul className="rq-list">
              {l.slice(0, lim).map((x) => (
                <li key={x.c.id}>
                  <button type="button" className="rq-row" onClick={() => onOpen(x)} data-testid={"todo-row-" + x.c.id}>
                    <span className={"rq-ic" + (fix ? " warn" : "")} aria-hidden="true"><FileText size={17} /></span>
                    <span className="rq-main"><b>{x.who} · {x.what}</b><small>{fix ? `“${x.c.rejection?.comment || "Sent back"}” · ${x.c.rejection?.by || ""}` : `Last saved by ${x.c.owner || "—"}`}{when(x) ? ` · ${timeAgo(when(x))}` : ""}</small></span>
                    <span className="rq-go">{fix ? "Fix" : "Continue"} <ArrowRight size={14} /></span>
                  </button>
                </li>
              ))}
            </ul>
            {l.length > lim && <button type="button" className="rq-more" onClick={() => setShown({ ...shown, [k]: lim + STEP })}>Show {Math.min(STEP, l.length - lim)} more <span className="tnum">· {l.length - lim} left</span></button>}
          </section>
        );
      })}</div>
    </div>
  );
}
