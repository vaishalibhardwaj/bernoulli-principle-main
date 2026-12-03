// Pieces shared by the Bank statement and Credit MIS setup flows (changed 1 Dec):
// - the tick or warning under each value the person enters (against the system's reading and the bank's default);
// - what the system reads from the sample, and what it cannot read;
// - the fallback order and the account's Manual setup, the pop-up when it is missing, and the dual-entry dialog.
import React from "react";
import { Check, AlertTriangle, HelpCircle, Copy, LifeBuoy, ScanLine, Lock, ArrowRight } from "lucide-react";
import { Modal } from "@/components/Modal";
import { FALLBACK_ORDER } from "@/lib/setupChecks";
import { AI_READS } from "@/lib/bankDefaults";

const LABEL = { fileType: "File type", separator: "Separator", startRow: "Start row", startColumn: "Start column", bankName: "Bank", accountNumber: "Account number", maskedPattern: "Masked account number" };

/**
 * Tick when the value agrees with the system's reading of the sample (and the bank default, if any); warning when not.
 * Never shows the system's value. A warning must be resolved before the step can be left.
 */
export function CheckBadge({ c, compact, locked, bankName }) {
  if (c.status === "blank") return null;
  const Icon = c.status === "match" ? Check : c.status === "mismatch" ? AlertTriangle : HelpCircle;
  const label = c.label || LABEL[c.key];
  const against = c.against || [];
  const text = c.status === "match" ? (c.key in LABEL && ["fileType", "separator", "startRow", "startColumn"].includes(c.key) ? "Matches the sample" : "Matches what is printed in the sample")
    : c.status === "unverified" ? "Not system-verified: the sample does not show it"
    : against.includes("sample") && against.includes("default") ? `Differs from the sample and from the ${bankName || "bank"} default`
    : against.includes("default") ? `Differs from the ${bankName || "bank"} default`
    : "Does not match the sample";
  return (
    <div className={"sc-badge " + c.status} data-testid={"check-" + c.key}>
      <span className="sc-line"><Icon size={13} aria-hidden="true" />{compact && <b>{label}</b>}{text}.</span>
      {c.status === "mismatch" && !compact && (
        <span className="sc-where">{locked
          ? <>This value comes from the {bankName || "bank"} default and you can't change it. Check you picked the right bank and a sample from this account. If the bank's format has changed, ask the super admin to update the default.</>
          : <>{c.where} Fix it to go on. You will type it once more before sending.</>}</span>
      )}
    </div>
  );
}

/** Which values the system read from the sample (without showing them), and what it cannot read. */
export function AiReadPanel({ sys, detected, filled }) {
  const read = [
    ["Bank and account", !!detected], ["File type", !!sys?.fileType], ["Separator", !!sys?.separator],
    ["Start row", !!sys?.startRow], ["Start column", !!sys?.startColumn], ["Date order", sys?.descending != null], ["Balance letters", !!(sys?.affixes || []).length || sys?.balCol >= 0],
  ];
  return (
    <section className="ai-read" data-testid="ai-read">
      <header><ScanLine size={16} aria-hidden="true" /><div><b>The system has read the sample</b><span>{filled ? "It filled in the bank details it found below. Check each one and change anything that is wrong; every value is still checked against the sample." : "It checks each value you enter. It does not fill anything in for you, so your entry and its reading are two separate checks."}</span></div></header>
      <ul className="ai-read-got">{read.map(([k, ok]) => <li key={k} className={ok ? "ok" : "no"}>{ok ? <Check size={12} /> : <HelpCircle size={12} />}{k}{ok ? "" : ": not shown in this sample"}</li>)}</ul>
      <details className="ai-read-what">
        <summary>What the system can and cannot read</summary>
        <div className="ai-read-cols">
          <div><b>Can read from a statement</b><ul>{AI_READS.can.map((x) => <li key={x}>{x}</li>)}</ul></div>
          <div><b>Cannot read; you enter these</b><ul>{AI_READS.cannot.map((x) => <li key={x}>{x}</li>)}</ul></div>
        </div>
      </details>
    </section>
  );
}

/** A value that comes from the bank's default setup: shown, not typed. */
export function DefaultValue({ label, value, def, editable, children }) {
  if (editable) return children;
  return (
    <div className="field" data-testid={"default-" + label.toLowerCase().replace(/\s+/g, "-")}>
      <label className="field-label">{label} <span className="dv-tag"><Lock size={11} /> {def?.bankName} default</span></label>
      <div className="dv-value">{value || "—"}</div>
    </div>
  );
}

/** The fallback order, and whether this account has its Manual (SFTP and on-screen upload) setup. */
export function FallbackPanel({ state, manual, modeLabel, onCreate, compact }) {
  return (
    <section className={"sc-fallback" + (compact ? " compact" : "")} data-testid="fallback">
      <h4><LifeBuoy size={15} aria-hidden="true" /> A manual fallback is mandatory</h4>
      <ol className="fb-order">{FALLBACK_ORDER.map(([t, d], i) => <li key={t}><b>{i + 1}. {t}</b><span>{d}</span></li>)}</ol>
      {state === "na" && <p className="fb-line ok"><Check size={13} /> {modeLabel} is the manual route itself: this setup is the fallback for the account's other channels.</p>}
      {state === "complete" && <p className="fb-line ok"><Check size={13} /> {manual ? <>This account's Manual (SFTP) setup exists{manual.status !== "active" ? ` (${manual.status === "pending" ? "waiting for approval" : manual.status})` : ""}. Its SFTP details are used here.</> : "Fallback recorded on this setup."}</p>}
      {state === "incomplete" && <p className="fb-line warn"><AlertTriangle size={13} /> No Manual (SFTP) setup for this account yet. You can send this setup, but it is flagged on the dashboard and to the functional manager until the fallback exists.
        {onCreate && <button type="button" className="link" onClick={onCreate} data-testid="fallback-create">Set up the fallback next <ArrowRight size={12} /></button>}</p>}
    </section>
  );
}

/** Pop-up the moment an Auto, API or Email setup is made for an account with no Manual setup. */
export function FallbackPopup({ modeLabel, account, onPlan, onLater, onClose }) {
  return (
    <Modal id="fallback-popup" title="This account has no manual fallback" onClose={onClose}
      footer={<>
        <button className="btn btn-ghost" onClick={onLater} data-testid="fallback-later">Continue, remind me later</button>
        <button className="btn btn-primary" onClick={onPlan} data-testid="fallback-plan">Set up the fallback after this</button>
      </>}>
      <p style={{ marginTop: 0 }}>You are setting up <b>{modeLabel}</b> for <b>{account}</b>. If that fails, Ops need a Manual (SFTP and on-screen upload) setup to load the file by hand.</p>
      <ol className="fb-order">{FALLBACK_ORDER.map(([t, d], i) => <li key={t}><b>{i + 1}. {t}</b><span>{d}</span></li>)}</ol>
      <p className="muted" style={{ fontSize: 13 }}>If you continue without it, this setup is marked <b>Fallback missing</b> on the dashboard and your functional manager is told.</p>
    </Modal>
  );
}

/**
 * Dual data entry on submit: every field that showed a warning is typed again. The second entry must equal the value
 * on the form; nothing is sent until it does.
 */
export function DualEntryModal({ fields, onCancel, onConfirm }) {
  const [vals, setVals] = React.useState({});
  const ok = (f) => String(vals[f.key] ?? "").trim().toLowerCase() === String(f.value ?? "").trim().toLowerCase();
  const all = fields.every(ok);
  return (
    <Modal id="dual-entry" title="Type these again before sending" onClose={onCancel}
      footer={<>
        <button className="btn btn-ghost" onClick={onCancel}>Back to the setup</button>
        <button className="btn btn-primary" disabled={!all} onClick={() => onConfirm(fields.map((f) => f.key))} data-testid="dual-entry-send">Send for approval</button>
      </>}>
      <p style={{ marginTop: 0 }}>These fields did not match the sample at first. Type each one again without looking at the form. Both entries must agree.</p>
      <div className="de-list">
        {fields.map((f) => (
          <label key={f.key} className="de-row">
            <span>{f.label}</span>
            <input className={"input tnum" + (vals[f.key] && !ok(f) ? " invalid" : "")} value={vals[f.key] || ""} autoComplete="off" onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))} data-testid={"dual-" + f.key} />
            {vals[f.key] ? (ok(f) ? <em className="ok"><Check size={12} /> Matches</em> : <em className="bad"><AlertTriangle size={12} /> Does not match your first entry</em>) : <em />}
          </label>
        ))}
      </div>
    </Modal>
  );
}

/** What the checker sees instead of verifying each field: the result of the maker's checks. */
export function MakerChecksSummary({ rec }) {
  const re = rec.reentered || [];
  // Setups sent before 1 Dec carry no record of these checks: say so rather than claim they passed.
  if (rec.reentered === undefined) return (
    <div className="sc-review" data-testid="maker-checks">
      <h4>Checks done before it was sent</h4>
      <div className="sc-badge unverified"><span className="sc-line"><HelpCircle size={13} />Sent before the sample checks were added. Compare the file settings with the sample yourself before you approve.</span></div>
    </div>
  );
  return (
    <div className="sc-review" data-testid="maker-checks">
      <h4>Checks done before it was sent</h4>
      <div className="sc-badge match"><span className="sc-line"><Check size={13} />Every value agrees with the system's reading of the sample{rec.defaultVersion ? ` and with the ${rec.bankName} default (version ${rec.defaultVersion})` : ""}.</span></div>
      {re.length > 0 && <div className="sc-badge match"><span className="sc-line"><Check size={13} />Typed twice after a warning: {re.map((k) => LABEL[k] || k).join(", ")}.</span></div>}
      <p className="muted" style={{ fontSize: 12.5, margin: "6px 0 0" }}>There is no field-by-field check here. Look at the summary, then approve or send back with a reason.</p>
    </div>
  );
}

/** Where a copied setup came from and what was carried over. */
export function CopiedNote({ from }) {
  if (!from) return null;
  return (
    <div className="sc-copied" data-testid="copied-note">
      <Copy size={14} aria-hidden="true" />
      <span>{from.how === "channel"
        ? <>Adding a channel to <b>{from.label}</b>. Bank and account are kept. Pick a different channel; its connection, sample and file settings start empty, because another channel usually sends a different file.</>
        : from.how === "sftp"
          ? <>SFTP details copied from this account's Manual setup (<b>{from.label}</b>), so you don't type them again.</>
          : <>Copied from <b>{from.label}</b>. Pick the new account. File settings are copied and must be checked against a sample from the new account; passwords are never copied.</>}</span>
    </div>
  );
}
