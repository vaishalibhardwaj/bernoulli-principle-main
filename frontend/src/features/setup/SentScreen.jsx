// What a maker sees right after sending a setup for approval, and the short note on how a sample file is read.
import React from "react";
import { useNavigate } from "react-router-dom";
import { Check } from "lucide-react";
import { Art } from "@/components/Art";

/** Full-screen confirmation: the setup is with a teammate, and what happens next. */
export function SentScreen({ what, name, listPath, listLabel, onAnother, anotherLabel, edited, extra }) {
  const nav = useNavigate();
  const steps = [
    ["done", "You sent it", "Just now"],
    ["now", "A teammate checks it", "Any one of the other five can approve"],
    ["next", edited ? "The change takes effect" : "It becomes active", "From the next file received"],
  ];
  return (
    <div className="sent" data-testid="sent-screen">
      <Art name="clipboard" className="sent-art" />
      <h1>Sent for approval</h1>
      <p className="sent-lede">{what} <b>{name}</b> is with your teammates now. You will see it in To do if it is sent back to you. There is nothing more for you to do here.</p>
      <ol className="sent-steps">
        {steps.map(([s, t, d]) => (
          <li key={t} className={s}>
            <span className="sent-dot">{s === "done" && <Check size={13} strokeWidth={3} />}</span>
            <b>{t}</b><small>{d}</small>
          </li>
        ))}
      </ol>
      {extra}
      <div className="sent-actions">
        <button className="btn btn-primary" onClick={() => nav(listPath)} data-testid="sent-back">{listLabel}</button>
        <button className="btn btn-outline" onClick={onAnother} data-testid="sent-another">{anotherLabel}</button>
      </div>
    </div>
  );
}

/** Plain account of how a dropped sample is checked. The system never fills in the maker's settings. */
export function HowRead({ credit }) {
  return (
    <details className="how-read" data-testid="how-read">
      <summary>How your settings are checked</summary>
      <ul>
        <li><b>File type</b> is checked against what is inside the file, not only its name.</li>
        <li><b>Separator</b> is checked against the character that splits every row into the same number of columns.</li>
        <li><b>Start row</b> is checked against the first row whose cells look like column names ({credit ? "transaction ID, amount, status, UTR" : "date, narration, debit, credit, balance"}). <b>Start column</b> is checked against the first column of that row that is not empty.</li>
        {!credit && <li><b>Bank and account</b> printed above the table are compared with the account you picked.</li>}
      </ul>
      <p>You type every setting; the system never fills them in. It reads the sample on its own, on CAMS's servers, and marks each setting Matches the sample, Does not match the sample, or Not system-verified when it cannot tell. A mismatch tells you where to look, not the answer. You can keep a value that does not match by giving a reason, and the checker sees it. A match is not proof: the checker still verifies the field.</p>
    </details>
  );
}
