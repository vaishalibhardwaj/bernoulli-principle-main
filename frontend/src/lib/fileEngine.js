// What setup controls when a file arrives (Central Setup PRD, section 11). The prototype runs this the moment a file
// is uploaded on screen, standing in for the 5-minute pickup. It reads the file for real (CSV, TXT), so what a person
// sees is what the rules decide:
//   1. a setup fits            2. not older than 5 days (bank holidays excused)   3. structure matches the fingerprint
//   4. one account per file    5. mandatory columns filled                        6. credit/debit values known
//   7. opening = previous closing   8. running balance holds row by row           9. duplicate rows (never fails)
// A failed check inserts nothing. Duplicates follow PRD 11.4: rows are fingerprinted and repeats numbered; a re-sent
// file must start exactly like what is stored, and only the tail loads. Banks set to "sends only new rows" (the legacy
// is_incremental flag) skip the start check and load rows not already stored.
// Credit MIS (section 10): setup chosen by file structure, header, data, then file name pattern; the file's status
// wins; duplicate key is the aggregator transaction ID plus status.
import { matchHeader, testNames } from "./setupSchema";
import { HOLIDAYS } from "./bizdays";

const KEYWORDS = /date|narration|description|particulars|debit|credit|withdrawal|deposit|balance|amount|cheque|ref|utr|txn|transaction|status|gross|net|fee|mdr|gst|settle/i;
const norm = (s) => String(s ?? "").trim();

// ---------------------------------------------------------------- reading
function splitLines(text) { return String(text || "").replace(/\r/g, "").split("\n"); }
function pickSep(lines) {
  const sample = lines.slice(0, 40).join("\n");
  const count = (ch) => sample.split(ch).length - 1;
  return [",", "|", "\t", ";"].sort((a, b) => count(b) - count(a))[0];
}
/** Header row = the row with the most banking words, among rows with at least three cells. */
export function readTable(text) {
  const lines = splitLines(text).filter((l) => l.trim() !== "");
  const sep = pickSep(lines);
  const cells = lines.map((l) => l.split(sep).map(norm));
  let best = -1, score = 0;
  cells.forEach((r, i) => { if (r.length < 3) return; const s = r.filter((c) => KEYWORDS.test(c)).length; if (s > score) { score = s; best = i; } });
  if (best < 0) return { sep, header: [], headerIdx: -1, body: [], preamble: lines };
  return { sep, header: cells[best], headerIdx: best, body: cells.slice(best + 1), preamble: lines.slice(0, best) };
}

const paise = (v) => { const t = norm(v).replace(/,/g, "").replace(/\b(cr|dr|inr)\b/gi, "").replace(/[a-z\s]/gi, ""); if (t === "" || t === "-") return null; const n = Number(t); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
const isoDate = (v) => {
  const t = norm(v);
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/); if (m) { const y = m[3].length === 2 ? "20" + m[3] : m[3]; return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
  return null;
};
export const rupees = (p) => (p == null || Number.isNaN(p) ? "—" : "₹" + (p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

const FIELDS = ["BANK_STMT_DATE", "VALUE_DATE", "BANK_NARRATION", "BANK_DESCRIPTION", "INSTRM_NO", "UTR_NUMBER", "INSTRM_AMOUNT", "INSTRM_AMOUNT_CREDIT", "INSTRM_AMOUNT_DEBIT", "INSTRM_STATUS", "CLOSING_BALANCE", "BANK_AC_NO"];

/** A bank statement as rows of typed values, in file order. Stops at the first row whose date is not a date (the footer). */
export function readStatement(text) {
  const t = readTable(text);
  const col = {};
  FIELDS.forEach((f) => { const i = t.header.findIndex((h) => matchHeader(f, h)); if (i >= 0 && !Object.values(col).includes(i)) col[f] = i; });
  if (col.VALUE_DATE == null && col.BANK_STMT_DATE != null) col.VALUE_DATE = col.BANK_STMT_DATE;
  if (col.BANK_STMT_DATE == null && col.VALUE_DATE != null) col.BANK_STMT_DATE = col.VALUE_DATE;
  const get = (r, f) => (col[f] == null ? "" : r[col[f]] ?? "");
  const rows = [];
  for (const r of t.body) {
    const d = isoDate(get(r, "BANK_STMT_DATE"));
    if (!d) break;
    const credit = col.INSTRM_AMOUNT_CREDIT != null ? paise(get(r, "INSTRM_AMOUNT_CREDIT")) : null;
    const debit = col.INSTRM_AMOUNT_DEBIT != null ? paise(get(r, "INSTRM_AMOUNT_DEBIT")) : null;
    rows.push({
      line: t.headerIdx + 2 + rows.length, txnDate: d, valueDate: isoDate(get(r, "VALUE_DATE")) || d,
      narration: norm(get(r, "BANK_NARRATION") || get(r, "BANK_DESCRIPTION")), ref: norm(get(r, "UTR_NUMBER") || get(r, "INSTRM_NO")).replace(/^0+/, ""),
      credit, debit, amount: col.INSTRM_AMOUNT != null ? paise(get(r, "INSTRM_AMOUNT")) : null, status: norm(get(r, "INSTRM_STATUS")),
      balance: paise(get(r, "CLOSING_BALANCE")), account: norm(get(r, "BANK_AC_NO")),
    });
  }
  // Newest first? The system reads the date order and puts rows oldest first (PRD 5.2).
  const descending = rows.length > 1 && rows[0].txnDate > rows[rows.length - 1].txnDate;
  if (descending) rows.reverse();
  return { ...t, col, rows, descending };
}

/** The layout's signature: column names, their order and the header row (PRD 11.2). */
export const layoutFingerprint = (header, headerIdx) => header.map((h) => h.toLowerCase().replace(/\s+/g, " ")).join("|") + "@" + (headerIdx + 1);

function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(16).padStart(8, "0"); }

// ---------------------------------------------------------------- duplicates (PRD 11.4)
/** Fingerprint each row and number identical repeats: the 2nd identical row is occurrence 2, and so on. */
export function keyRows(rows) {
  const seen = {};
  return rows.map((r) => {
    const fp = hash([r.txnDate, r.valueDate, r.dir, r.amt, r.narration.toUpperCase().replace(/\s+/g, " "), r.ref, r.balance].join("¦"));
    seen[fp] = (seen[fp] || 0) + 1;
    return { ...r, fp, occ: seen[fp], key: `${fp}#${seen[fp]}` };
  });
}
const label = (r) => `${r.txnDate} · ${r.narration || "—"} · ${r.dir === "C" ? "credit" : "debit"} ${rupees(r.amt)} · balance ${rupees(r.balance)}`;

export function dedupe(fileRows, stored, incremental) {
  const S = stored.map((r) => r.key), F = fileRows.map((r) => r.key);
  if (incremental) {
    const have = new Set(S);
    const fresh = fileRows.filter((r) => !have.has(r.key));
    return { kind: "tail", fresh, skipped: fileRows.length - fresh.length };
  }
  const same = (a, b, n) => { for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; };
  if (F.length >= S.length && same(F, S, S.length)) return { kind: F.length === S.length ? "same" : "tail", fresh: fileRows.slice(S.length), skipped: S.length };
  if (F.length < S.length && same(F, S, F.length)) return { kind: "older", fresh: [], skipped: F.length };
  const inF = new Set(F), inS = new Set(S);
  return {
    kind: "changed", fresh: [], skipped: 0,
    diff: {
      missing: stored.filter((r) => !inF.has(r.key)).map(label),
      added: fileRows.filter((r) => !inS.has(r.key)).map(label),
      kept: fileRows.filter((r) => inS.has(r.key)).length,
      firstBreak: F.findIndex((k, i) => k !== S[i]) + 1,
    },
  };
}

// ---------------------------------------------------------------- bank statement
const daysOld = (date, today) => {
  // Calendar days, not counting bank holidays in between (legacy: bank_holiday_master excuses them).
  let n = 0; const d = new Date(date + "T00:00"), t = new Date(today + "T00:00");
  for (let x = new Date(d); x < t; x.setDate(x.getDate() + 1)) { const k = x.toISOString().slice(0, 10); if (!HOLIDAYS.includes(k)) n++; }
  return n;
};
const lastBalanceBefore = (store, account, date) => {
  const prev = store.filter((s) => s.account === account && s.date < date && s.rows?.length).sort((a, b) => b.date.localeCompare(a.date))[0];
  return prev ? { date: prev.date, balance: prev.rows[prev.rows.length - 1].balance } : null;
};

/**
 * Run a bank statement file through the checks. ctx: { name, text, bank, account, date, today, setups, fps, store, statusMap }
 * Returns { outcome, checks, counts, rows, fingerprint, setup, diff, closing }. Nothing is written here.
 */
export function processStatement(ctx) {
  const checks = []; const add = (label, ok, msg) => { checks.push({ n: checks.length + 1, label, ok, msg }); return ok; };
  const stop = (outcome, extra = {}) => ({ outcome, checks, counts: { read: 0, fresh: 0, skipped: 0, held: 0 }, ...extra });

  const cands = (ctx.setups || []).filter((s) => s.accountNumber === ctx.account && s.status === "active" && s.processing?.isActive !== false);
  if (!add("A setup fits", cands.length > 0, cands.length ? `${cands.length} active setup${cands.length > 1 ? "s" : ""} for this account` : "No active setup for this bank account. Raise a setup request to Central Setup.")) return stop("unrecognised");

  const age = daysOld(ctx.date, ctx.today);
  if (!add("Not older than 5 days", age <= 5, age <= 5 ? `Business date is ${age} day${age === 1 ? "" : "s"} old (bank holidays not counted)` : "Statement date is older than 5 days")) return stop("stopped");

  const st = readStatement(ctx.text);
  if (!st.header.length) { add("Structure matches the fingerprint", false, "No header row found in the file."); return stop("stopped"); }
  const fp = layoutFingerprint(st.header, st.headerIdx);
  // Prefer the setup whose approved fingerprint matches; a setup with none yet takes this file's layout as approved.
  const known = cands.map((s) => ({ s, fp: (ctx.fps || []).find((f) => f.id === s.id)?.fp }));
  const hit = known.find((k) => k.fp === fp) || known.find((k) => !k.fp);
  const setup = (hit || known[0]).s;
  if (!hit) {
    const approved = known[0].fp.split("@")[0].split("|"), now = fp.split("@")[0].split("|");
    const gone = approved.filter((c) => !now.includes(c)), added = now.filter((c) => !approved.includes(c));
    add("Structure matches the fingerprint", false, `Layout changed: ${gone.length ? "removed " + gone.join(", ") : ""}${gone.length && added.length ? "; " : ""}${added.length ? "added " + added.join(", ") : ""}${!gone.length && !added.length ? "columns moved or the header row changed" : ""}. Rows are held until a new mapping is approved.`);
    return stop("held_layout", { setup, fingerprint: fp, counts: { read: st.rows.length, fresh: 0, skipped: 0, held: st.rows.length } });
  }
  add("Structure matches the fingerprint", true, hit.fp ? "Same columns, order and header row as the approved layout" : "First file for this setup: its layout is recorded as the approved fingerprint");

  const accts = [...new Set(st.rows.map((r) => r.account).filter(Boolean))];
  if (!add("One account per file", accts.length <= 1, accts.length <= 1 ? "One account" : `The file carries ${accts.length} accounts (${accts.map((a) => "·" + a.slice(-4)).join(", ")}). Set up each account separately.`)) return stop("stopped", { setup });

  if (!st.rows.length) {
    add("Rows to load", true, "NO TRANSACTION FOUND ON BANK STATEMENT. Status: No transactions; the statement date moves on.");
    return { outcome: "no_txn", checks, counts: { read: 0, fresh: 0, skipped: 0, held: 0 }, setup, fingerprint: fp, rows: [], closing: null };
  }

  const blanks = st.rows.filter((r) => r.balance == null || Number.isNaN(r.balance) || ((r.credit == null || Number.isNaN(r.credit)) && (r.debit == null || Number.isNaN(r.debit)) && (r.amount == null || Number.isNaN(r.amount))));
  if (!add("Mandatory columns filled", blanks.length === 0, blanks.length ? `Amount or balance blank or unreadable on line ${blanks.slice(0, 5).map((r) => r.line).join(", ")}. Ask the bank for a corrected file.` : "Date, amount, balance and narration present on every row")) return stop("stopped", { setup });

  // Credit or debit: from the column used, or the status value through transaction type mapping (PRD 8).
  const map = Object.fromEntries((ctx.statusMap || []).filter((m) => m.status === "active").map((m) => [String(m.source).toUpperCase(), m.system]));
  const unknown = new Set();
  st.rows.forEach((r) => {
    if (r.credit > 0) { r.dir = "C"; r.amt = r.credit; } else if (r.debit > 0) { r.dir = "D"; r.amt = r.debit; }
    else { const s = map[r.status.toUpperCase()]; if (s) { r.dir = s === "CREDIT" ? "C" : "D"; r.amt = Math.abs(r.amount); } else if (r.amount != null && !r.status) { r.dir = r.amount >= 0 ? "C" : "D"; r.amt = Math.abs(r.amount); } else unknown.add(r.status || "(blank)"); }
  });
  if (!add("Credit/debit values known", unknown.size === 0, unknown.size ? `Value${unknown.size > 1 ? "s" : ""} not in transaction type mapping: ${[...unknown].join(", ")}. Add ${unknown.size > 1 ? "them" : "it"} in Transaction type mapping.` : "Every row is a credit or a debit")) return stop("stopped", { setup });

  const opening = st.rows[0].balance - (st.rows[0].dir === "C" ? st.rows[0].amt : -st.rows[0].amt);
  const prev = lastBalanceBefore(ctx.store || [], ctx.account, ctx.date);
  if (!add("Opening = previous closing", !prev || prev.balance === opening, prev ? (prev.balance === opening ? `Opening ${rupees(opening)} equals the ${prev.date} closing` : `Opening ${rupees(opening)} does not match the ${prev.date} closing ${rupees(prev.balance)}. Ask the bank for a corrected statement.`) : "No earlier statement stored for this account")) return stop("stopped", { setup });

  for (let i = 1; i < st.rows.length; i++) {
    const a = st.rows[i - 1], b = st.rows[i];
    const want = a.balance + (b.dir === "C" ? b.amt : -b.amt);
    if (want !== b.balance) {
      add("Running balance holds row by row", false, `Continuity break in bank statement. Breaks between line ${a.line} and line ${b.line}: expected ${rupees(want)}, the file says ${rupees(b.balance)} (difference ${rupees(Math.abs(want - b.balance))}).`);
      return stop("stopped", { setup });
    }
  }
  add("Running balance holds row by row", true, `${st.rows.length} rows, closing ${rupees(st.rows[st.rows.length - 1].balance)}${st.descending ? "; newest-first file put in date order" : ""}`);

  const keyed = keyRows(st.rows);
  const storeRec = (ctx.store || []).find((s) => s.id === `${ctx.account}|${ctx.date}`);
  const d = dedupe(keyed, storeRec?.rows || [], !!setup.processing?.incremental);
  const msg = { same: "Identical to what is stored: nothing new", older: "An older, shorter dump: nothing new", tail: `${d.fresh.length} new row${d.fresh.length === 1 ? "" : "s"}; ${d.skipped} already loaded, skipped`, changed: "The file does not start like the stored rows: held as Statement changed" }[d.kind];
  add("Duplicate rows", true, setup.processing?.incremental ? `${msg} (bank sends only new rows)` : msg);
  const outcome = d.kind === "changed" ? "held_changed" : d.fresh.length ? "loaded" : "nothing";
  return { outcome, checks, setup, fingerprint: fp, rows: keyed, fresh: d.fresh, diff: d.diff, counts: { read: keyed.length, fresh: d.fresh.length, skipped: d.skipped, held: d.kind === "changed" ? keyed.length : 0 }, closing: keyed[keyed.length - 1].balance };
}

// ---------------------------------------------------------------- Credit MIS
const CMIS_COLS = {
  txn: /^(txn|transaction|payment|order)\s*(id|no|ref)/i, aggregator: /aggregator|gateway/i, gross: /gross|^amount$/i, fee: /fee|mdr/i, gst: /gst|tax/i,
  net: /^net|net amount|settled amount/i, date: /settle.*date|^date$|value date/i, status: /status/i, utr: /utr|settlement (ref|id)|batch/i,
};
const STATUS = (v) => { const s = norm(v).toUpperCase(); if (["P", "C", "SUCCESS", "CAPTURED", "SETTLED", "CREDIT"].includes(s)) return "C"; if (["R", "D", "CANCELLED", "FAILED", "REFUND", "REFUNDED", "CHARGEBACK", "DEBIT"].includes(s)) return "D"; return null; };

export function readCreditMis(text) {
  const t = readTable(text);
  const col = {};
  Object.entries(CMIS_COLS).forEach(([k, re]) => { const i = t.header.findIndex((h, j) => re.test(h) && !Object.values(col).includes(j)); if (i >= 0) col[k] = i; });
  const rows = t.body.filter((r) => r.some((c) => c)).map((r, i) => ({ line: t.headerIdx + 2 + i, ...Object.fromEntries(Object.entries(col).map(([k, j]) => [k, norm(r[j])])) }));
  return { ...t, col, rows };
}

/** Credit MIS: pick the setup (structure → header → data → file name), then the checks. ctx: { name, text, date, today, setups, store } */
export function processCreditMis(ctx) {
  const checks = []; const add = (label, ok, msg) => { checks.push({ n: checks.length + 1, label, ok, msg }); return ok; };
  const stop = (outcome, extra = {}) => ({ outcome, checks, counts: { read: 0, fresh: 0, skipped: 0, held: 0 }, ...extra });
  const ext = (ctx.name.split(".").pop() || "").toUpperCase();
  const t = readCreditMis(ctx.text);
  let pool = (ctx.setups || []).filter((s) => s.status === "active" && s.processing?.isActive !== false);
  const steps = [];
  const narrow = (label, fn) => { if (pool.length <= 1) return; const next = pool.filter(fn); steps.push(`${label}: ${pool.length} → ${next.length}`); if (next.length) pool = next; };
  narrow("File structure", (s) => !(s.fileConfig?.fileFormat || s.fileFormat) || (s.fileConfig?.fileFormat || s.fileFormat).toUpperCase() === ext || (ext === "TXT" && (s.fileConfig?.fileFormat || "").toUpperCase() === "CSV"));
  narrow("Header mapping", () => t.col.txn != null && (t.col.gross != null || t.col.net != null));
  narrow("Data mapping", () => t.rows.length === 0 || t.rows.every((r) => !r.date || isoDate(r.date)));
  narrow("File name pattern", (s) => { const p = s.connection?.fileNamePattern; if (!p) return false; return testNames(p, s.connection?.matchType || "Prefix", [ctx.name]).results[0]?.ok; });
  if (!pool.length) { add("A setup fits", false, "No active Credit MIS setup matches this file. Raise a setup request to Central Setup."); return stop("unrecognised"); }
  if (pool.length > 1) { add("A setup fits", false, "Unable to identify unique configuration based on File Name Pattern."); return stop("ambiguous", { steps }); }
  const setup = pool[0];
  add("A setup fits", true, `${setup.bankName} ·${String(setup.accountNumber).slice(-4)}${steps.length ? " (" + steps.join("; ") + ")" : ""}`);

  const aggs = [...new Set(t.rows.map((r) => r.aggregator).filter(Boolean))];
  if (!add("One aggregator per file", aggs.length <= 1, aggs.length <= 1 ? "One aggregator" : `The file carries ${aggs.length} aggregators: ${aggs.join(", ")}`)) return stop("stopped", { setup });
  const missing = t.rows.filter((r) => !r.txn || !(r.gross || r.net));
  if (!add("Required fields filled", missing.length === 0, missing.length ? `Transaction ID or amount blank on line ${missing.slice(0, 5).map((r) => r.line).join(", ")}` : "Transaction ID and amount on every row")) return stop("stopped", { setup });
  const future = t.rows.filter((r) => r.date && isoDate(r.date) > ctx.today);
  if (!add("Settlement date not in the future", future.length === 0, future.length ? `Future settlement date on line ${future.map((r) => r.line).join(", ")}` : "All settlement dates today or earlier")) return stop("stopped", { setup });
  // The file's status wins; the setup's instrument status fills only a blank (PRD 10.5).
  const fallback = setup.fileConfig?.instrumentStatus || "";
  const bad = t.rows.filter((r) => !(r.status ? STATUS(r.status) : fallback));
  if (!add("Status values known", bad.length === 0, bad.length ? `Unknown status on line ${bad.slice(0, 5).map((r) => r.line).join(", ")}: ${[...new Set(bad.map((r) => r.status || "(blank)"))].join(", ")}` : t.col.status != null ? "Status read from the file" : `No status column: the setup's value (${fallback === "C" ? "all successful" : "all failed"}) applies`)) return stop("stopped", { setup });
  if (t.col.gross != null && t.col.net != null && (t.col.fee != null || t.col.gst != null)) {
    const off = t.rows.filter((r) => (paise(r.gross) || 0) - (paise(r.fee) || 0) - (paise(r.gst) || 0) !== (paise(r.net) || 0));
    if (!add("Gross − fee − GST = net", off.length === 0, off.length ? `Does not add up on line ${off.slice(0, 5).map((r) => r.line).join(", ")}` : "Every row adds up")) return stop("stopped", { setup });
  }
  const stored = new Set(((ctx.store || []).find((s) => s.id === setup.id)?.keys) || []);
  const keyed = t.rows.map((r) => ({ ...r, st: r.status ? STATUS(r.status) : fallback, key: `${r.txn}|${r.status ? STATUS(r.status) : fallback}` }));
  const fresh = keyed.filter((r) => !stored.has(r.key));
  add("Duplicate rows", true, `${fresh.length} new; ${keyed.length - fresh.length} already loaded (same transaction ID and status), skipped`);
  const refunds = fresh.filter((r) => r.st === "D").length;
  return { outcome: fresh.length ? "loaded" : "nothing", checks, setup, rows: keyed, fresh, refunds, counts: { read: keyed.length, fresh: fresh.length, skipped: keyed.length - fresh.length, held: 0 } };
}
