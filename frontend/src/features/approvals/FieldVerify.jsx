// Field-by-field verification for Bank statement and Credit MIS setups (review notes, 30 Nov).
// - The checker verifies or flags each required field. There is no "Verify all".
// - The system's own result stays hidden until the checker clicks Verify, so it does not steer their judgment.
//   If the system disagrees or could not tell, it is shown then, and the field counts only after a second acknowledgement.
// - A system match never ticks a field. The checker can change any decision. They cannot edit the maker's values.
// - After a resubmission, fields whose value (and sample) did not change keep their earlier verification.
import React from "react";
import { Check, Flag, AlertTriangle, HelpCircle, Undo2, MessageSquare } from "lucide-react";
import { verifyFields, carriedVerification } from "@/lib/setupChecks";
import { BANK_MODES, CREDIT_MODES } from "@/lib/constants";
import { maskAccount } from "@/lib/format";

const RESULT = {
  match: { text: "The system's reading of the sample agrees.", icon: Check, tone: "ok" },
  mismatch: { text: "The system's reading of the sample does not agree with the maker's value.", icon: AlertTriangle, tone: "warn" },
  unverified: { text: "The system could not tell from the sample. Only your check covers this field.", icon: HelpCircle, tone: "info" },
  prompt: { text: "The system prompted the maker about this switch, and they kept it.", icon: AlertTriangle, tone: "warn" },
  incomplete: { text: "No manual fallback is set. The setup can still be approved; it stays flagged to the functional manager until it is set.", icon: AlertTriangle, tone: "warn" },
};

const show = (f, kind) => {
  if (f.key === "account") return f.value && /^\d+$/.test(f.value) ? maskAccount(f.value) : f.value;
  if (f.key === "mode") return (kind === "credit_config" ? CREDIT_MODES : BANK_MODES)[f.value]?.label || f.value;
  return f.value === "" || f.value == null ? "—" : String(f.value);
};

/** Returns { node, ready, extra, flagsText } so the review window can gate Approve and fill Send back. */
export function useFieldVerify(record) {
  const kind = record?._kind;
  const active = ["bank_config", "credit_config"].includes(kind);
  // The record object is rebuilt on every render upstream, so key everything on its id and last change.
  const stamp = `${record?.id || ""}|${record?.lastUpdated || ""}`;
  const ref = React.useRef(record); ref.current = record;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fields = React.useMemo(() => (active ? verifyFields(ref.current, kind) : []), [stamp, kind, active]);
  const [dec, setDec] = React.useState({});
  React.useEffect(() => { setDec(active ? carriedVerification(ref.current, kind) : {}); }, [stamp, kind, active]);
  if (!active) return { node: null, ready: true, extra: undefined, flagsText: "" };

  const set = (k, v) => setDec((d) => { const n = { ...d }; if (v) n[k] = v; else delete n[k]; return n; });
  const firstClick = (f) => {
    const odd = f.result && f.result !== "match";
    set(f.key, { state: odd ? "pending_ack" : "verified", value: String(f.value ?? ""), at: new Date().toISOString(), result: f.result || null });
  };
  const verified = fields.filter((f) => dec[f.key]?.state === "verified").length;
  const flagged = fields.filter((f) => dec[f.key]?.state === "flagged");
  const ready = verified === fields.length;
  const flagsText = flagged.map((f) => `${f.label}: ${dec[f.key].comment}`).join("\n");
  // Exceptions the maker declared (a reason given, or no fallback) go first. System-only results stay hidden until clicked.
  const order = [...fields].sort((a, b) => (b.reason || b.result === "incomplete" ? 1 : 0) - (a.reason || a.result === "incomplete" ? 1 : 0));
  const extra = {
    verifiedFields: Object.fromEntries(fields.filter((f) => dec[f.key]?.state === "verified").map((f) => [f.key, { state: "verified", value: String(f.value ?? ""), at: dec[f.key].at, ack: !!dec[f.key].ack, result: dec[f.key].result }])),
    verifiedSample: record.fileConfig?.sampleFileName || null,
    fieldFlags: flagged.length ? Object.fromEntries(flagged.map((f) => [f.key, { label: f.label, comment: dec[f.key].comment }])) : null,
  };

  const node = (
    <section className="fv" data-testid="field-verify">
      <header className="fv-head">
        <h3>Verify each field</h3>
        <span className={"fv-count" + (ready ? " done" : "")} data-testid="fv-count"><b className="tnum">{verified}</b> of {fields.length} verified{flagged.length ? ` · ${flagged.length} flagged` : ""}</span>
      </header>
      <p className="fv-note">Check each value yourself, then press Verify. If the system read the sample differently, you will see it after you press Verify. Approve stays off until every field is verified. Flag a field to send the setup back with a note on that field.</p>
      <ol className="fv-list">
        {order.map((f) => {
          const d = dec[f.key];
          const R = d && d.state !== "flagged" && f.result ? RESULT[f.result] : null;
          const changed = f.previous !== undefined && String(f.previous ?? "") !== String(f.value ?? "");
          return (
            <li key={f.key} className={"fv-row " + (d?.state || "open")} data-testid={"fv-" + f.key}>
              <div className="fv-main">
                <span className="fv-label">{f.label}{changed && <em className="fv-chg">Changed</em>}</span>
                <b className="fv-val tnum">{show(f, kind)}</b>
                {changed && <span className="fv-prev">Was: {f.key === "mode" ? show({ ...f, value: f.previous }, kind) : String(f.previous ?? "—")}</span>}
                <span className="fv-prompt">{f.prompt}</span>
                {f.reason && <span className="fv-reason"><MessageSquare size={12} /> The maker kept this on purpose: “{f.reason}”</span>}
                {f.result === "incomplete" && <span className="fv-reason"><AlertTriangle size={12} /> The maker sent this without a manual fallback.</span>}
                {R && <span className={"fv-result " + R.tone}><R.icon size={13} /> {R.text}{f.evidence && f.result !== "match" ? ` ${f.evidence}` : ""}</span>}
                {d?.state === "flagged" && <span className="fv-flag-note"><Flag size={12} /> {d.comment}</span>}
                {d?.state === "pending_ack" && (
                  <label className="fv-ack"><input type="checkbox" onChange={(e) => e.target.checked && set(f.key, { ...d, state: "verified", ack: true })} data-testid={"fv-ack-" + f.key} /> I have looked at this in the sample and the value is right.</label>
                )}
                {d?.state === "flagging" && (
                  <span className="fv-flagbox">
                    <input className="input" autoFocus placeholder="What is wrong with this field?" value={d.comment || ""} onChange={(e) => set(f.key, { ...d, comment: e.target.value })} data-testid={"fv-flag-text-" + f.key} />
                    <button type="button" className="btn btn-outline btn-sm" disabled={(d.comment || "").trim().length < 5} onClick={() => set(f.key, { ...d, state: "flagged", comment: d.comment.trim() })} data-testid={"fv-flag-save-" + f.key}>Flag it</button>
                  </span>
                )}
              </div>
              <div className="fv-do">
                {!d && <>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => firstClick(f)} data-testid={"fv-verify-" + f.key}><Check size={14} /> Verify</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => set(f.key, { state: "flagging", comment: "" })} data-testid={"fv-flag-" + f.key}><Flag size={14} /> Flag</button>
                </>}
                {d?.state === "verified" && <span className="fv-done"><Check size={14} /> Verified{d.ack ? " after a warning" : ""}</span>}
                {d && <button type="button" className="btn btn-ghost btn-sm" onClick={() => set(f.key, null)} aria-label={`Change your decision on ${f.label}`} data-testid={"fv-undo-" + f.key}><Undo2 size={14} /> Change</button>}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
  return { node, ready, extra, flagsText, flagged: flagged.length };
}
