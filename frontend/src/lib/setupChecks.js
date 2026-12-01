// Checks for Bank statement and Credit MIS setups (review notes, confirmed 30 Nov; changed 1 Dec).
//
// 1 Dec changes, which replace points 1, 3 and 4 below where they differ:
// - AI as maker, person as checker. The system reads the sample first. Each value the person enters is compared with
//   that reading and with the bank's default (its fingerprint), where there is one: a tick when they agree, a warning
//   when they do not. A warning must be resolved before the step can be left; there is no "keep it with a reason".
//   Every field that showed a warning is typed a second time on submit (dual entry). The checker's field-by-field
//   verification is dropped: the checker reviews the summary and approves or sends back.
// - Fallback: Auto, API and Email setups need a Manual (SFTP and on-screen upload) setup for the same account.
//   Fallback order: API or auto download, then SFTP, then on-screen upload.
//
//
// 1. No AI pre-fill. The maker types every file setting. The system reads the sample on its own and keeps its result
//    out of sight. Each setting then shows Match, Does not match, or Not system-verified (the system could not tell).
//    A mismatch never shows the system's value, only where to look. The maker can still submit a mismatch with a reason;
//    the checker sees it as overridden. A fixed business rule that fails blocks submission.
// 2. Processing prompts: the system flags a switch that looks wrong for the sample (newest-first dates, letters in the
//    balance). It never sets the switch or types the characters.
// 3. Fallback: Auto and API setups need a manual fallback (hand-fed SFTP folder or screen upload). A missing fallback does
//    not block approval; the setup is marked "Fallback incomplete", owned by its maker, due in 2 days, and flagged to the
//    functional manager. Manual and Email setups need none.
// 4. Field verification: the checker verifies a short list of fields one by one. A system match never ticks a field.
import { detectFor, sampleTable } from "@/mock/sampleFiles";
import { isStandard, isDelimited } from "@/lib/setupSchema";

// ---------------------------------------------------------------- system reading of the sample
const DATE_RE = /^(\d{1,2})[-/.](\d{1,2}|[A-Za-z]{3})[-/.](\d{2,4})/;
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const dayNum = (v) => {
  const m = DATE_RE.exec(String(v || "").trim());
  if (!m) return null;
  const mo = isNaN(m[2]) ? MON[m[2].toLowerCase()] : Number(m[2]);
  const y = Number(m[3].length === 2 ? "20" + m[3] : m[3]);
  return mo ? y * 400 + mo * 32 + Number(m[1]) : null;
};

/** What the system reads from a sample on its own. null = it could not read the file at all. */
export function systemRead(fileName) {
  const d = detectFor(fileName);
  if (!d) return null;
  const standard = !!d.standard || isStandard(d.detect.fileType);
  const t = standard ? null : sampleTable(fileName);
  let descending = null; let affixes = null; let dateCol = -1; let balCol = -1;
  if (t) {
    dateCol = t.header.findIndex((h) => /date/i.test(h || ""));
    balCol = t.header.findIndex((h) => /balance/i.test(h || ""));
    if (dateCol >= 0) {
      const days = t.data.map((r) => dayNum(r[dateCol])).filter((x) => x != null);
      if (days.length >= 2 && days[0] !== days[days.length - 1]) descending = days[0] > days[days.length - 1];
    }
    if (balCol >= 0) {
      const set = new Set();
      t.data.forEach((r) => { const s = String(r[balCol] || "").trim(); const head = s.match(/^[A-Za-z]+/); const tail = s.match(/[A-Za-z]+\.?$/); if (head) set.add(head[0]); if (tail) set.add(tail[0].replace(/\.$/, "")); });
      affixes = [...set];
    }
  }
  return {
    // An extension that disagrees with the content means the system is not sure of the type.
    fileType: d.mismatch ? null : d.detect.fileType,
    separator: d.detect.separator || null,
    startRow: standard ? null : d.detect.startRow || null,
    startColumn: standard ? null : d.detect.startColumn || null,
    standard, descending, affixes, dateCol, balCol,
    headerName: t ? t.header : null,
  };
}

const norm = (v) => String(v ?? "").trim().toLowerCase();

/** Where to look in the sample, without giving the answer away. */
const WHERE = {
  fileType: "Open the file and check what it really is, not only its name.",
  separator: "Look at a data row and check which character splits the columns.",
  startRow: "Find the row that holds the column names in the preview.",
  startColumn: "Find the first column of the header row that is not empty.",
};

/**
 * One check per file setting the maker entered. status: match | mismatch | unverified | blank.
 * keys: which settings apply (depends on file type and channel).
 */
export function fileChecks(fc, sys, keys, def) {
  return keys.map((key) => {
    const entered = fc[key === "fileType" && fc.fileFormat !== undefined ? "fileFormat" : key];
    const s = sys ? sys[key] : null;
    const d = def && def[key] !== "" && def[key] != null ? def[key] : null;
    let status; let against = [];
    if (entered === "" || entered == null) status = "blank";
    else if (s == null && d == null) status = "unverified";
    else {
      const offSample = s != null && norm(entered) !== norm(s);
      const offDefault = d != null && norm(entered) !== norm(d);
      against = [...(offSample ? ["sample"] : []), ...(offDefault ? ["default"] : [])];
      status = offSample || offDefault ? "mismatch" : "match";
    }
    return { key, entered, status, against, where: WHERE[key], reason: (fc.overrides || {})[key] || "" };
  });
}

/**
 * The bank and account the person picked, and the masked number they typed, against what is printed in the sample.
 * detected: the result of reading the sample's header (bank name, printed account). null when nothing is printed.
 */
export function accountChecks(form, detected) {
  if (!detected) return [];
  const out = [];
  if (form.bankName) out.push({ key: "bankName", label: "Bank", status: detected.bankName === form.bankName ? "match" : "mismatch", where: "Check the bank's name, logo text or IFSC at the top of the sample." });
  if (form.accountNumber) out.push({ key: "accountNumber", label: "Account number", status: detected.accountNumber === form.accountNumber ? "match" : "mismatch", where: "Check the account number printed at the top of the sample." });
  if (form.maskedPattern && detected.printedAcct && /[X*]/i.test(detected.printedAcct)) out.push({ key: "maskedPattern", label: "Masked account number", status: norm(form.maskedPattern) === norm(detected.printedAcct) ? "match" : "mismatch", where: "Type it exactly as the sample prints it." });
  return out;
}

/** Which file settings a setup has, for its file type. */
export function fileKeys(fileType) {
  if (!fileType) return ["fileType"];
  if (isStandard(fileType)) return ["fileType"];
  return ["fileType", ...(isDelimited(fileType) ? ["separator"] : []), "startRow", "startColumn"];
}

/** Processing prompts for a bank statement setup. Prompts only: nothing is switched or typed for the maker. */
export function processingPrompts(p, sys) {
  if (!sys) return [];
  const out = [];
  if (sys.descending === true && !p.descendingOrder) out.push({ key: "descendingOrder", text: "The dates in the sample seem to run newest first, but “Newest transaction first” is off. Check the date column." });
  if (sys.descending === false && p.descendingOrder) out.push({ key: "descendingOrder", text: "The dates in the sample seem to run oldest first, but “Newest transaction first” is on. Check the date column." });
  if (sys.affixes && sys.affixes.length) {
    const typed = (p.cleanupChars || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!p.runningBalanceCleanup) out.push({ key: "runningBalanceCleanup", text: "Some balances in the sample have letters before or after the number, but “Clean the balance text” is off. Check the balance column." });
    else if (sys.affixes.some((a) => !typed.includes(a.toLowerCase()))) out.push({ key: "runningBalanceCleanup", text: "Some letters in the sample's balance column are not in your list. Check every row of the balance column." });
  }
  return out;
}

// ---------------------------------------------------------------- fallback
export const FALLBACK_METHODS = { sftp: "Hand-fed SFTP folder", upload: "Screen upload (File upload)" };
export const modeOf = (rec, kind) => (kind === "credit_config" ? rec.feedMode : rec.downloadMode);
export const needsFallback = (rec, kind) => ["auto", "api", "email"].includes(modeOf(rec, kind));

/** The Manual (SFTP and on-screen upload) setup for the same account, if there is one. */
export const manualSetupFor = (list, rec, kind) => (list || []).find((x) => x.id !== rec.id && x.status !== "rejected" && x.accountNumber && x.accountNumber === rec.accountNumber && modeOf(x, kind) === "manual" && (kind !== "credit_config" || (x.paCode || "") === (rec.paCode || ""))) || null;

/**
 * na (Manual) | complete | incomplete.
 * Complete when the account has a Manual setup (list given), or an older setup recorded its fallback in place.
 */
export function fallbackState(rec, kind, list) {
  if (!needsFallback(rec, kind)) return "na";
  if (list && manualSetupFor(list, rec, kind)) return "complete";
  const fb = rec.fallback || {};
  if (fb.method === "upload") return "complete";
  if (fb.method === "sftp" && (fb.fileNamePattern || "").trim()) return "complete";
  return "incomplete";
}

/** The fallback order shown on every setup screen. */
export const FALLBACK_ORDER = [
  ["API or auto download", "The file is pulled from the bank or aggregator on a schedule."],
  ["SFTP", "If the pull fails, a person downloads the file and drops it in the AMC's SFTP folder."],
  ["Upload on screen", "If SFTP is not possible, the person uploads it on the File upload screen."],
];

export const FALLBACK_DAYS = 2;
export function fallbackDue(rec) {
  const from = rec.submittedAt || rec.lastUpdated;
  if (!from) return null;
  const d = new Date(from); d.setDate(d.getDate() + FALLBACK_DAYS);
  return d.toISOString();
}

// ---------------------------------------------------------------- uniqueness for Add channel / Copy to another account
/** Account + channel (+ format name) must be unique among setups that are not rejected. */
export function duplicateSetup(list, rec, kind) {
  const mode = modeOf(rec, kind);
  return (list || []).find((x) => x.id !== rec.id && x.status !== "rejected" && x.accountNumber && x.accountNumber === rec.accountNumber
    && modeOf(x, kind) === mode && (x.formatName || "") === (rec.formatName || "") && (kind !== "credit_config" || (x.paCode || "") === (rec.paCode || "")));
}

// ---------------------------------------------------------------- checker verification
const LABEL = { fileType: "File type", separator: "Separator", startRow: "Start row", startColumn: "Start column" };
export const STATUS_TEXT = { match: "Matches the sample", mismatch: "Does not match the sample", unverified: "Not system-verified", blank: "Not entered" };

/**
 * The fields a checker must verify one by one, each with what to check (default prompt), the system result,
 * evidence, the maker's reason and the previous value. Short on purpose: only what decides how money is read.
 */
export function verifyFields(rec, kind) {
  const credit = kind === "credit_config";
  const fc = rec.fileConfig || {};
  const prev = rec.baseline || null;
  const pv = (get) => (prev ? get(prev) : undefined);
  const sys = systemRead(fc.sampleFileName);
  const ftype = credit ? fc.fileFormat : fc.fileType;
  const checks = Object.fromEntries(fileChecks(fc, sys, fileKeys(ftype)).map((c) => [c.key, c]));
  const out = [];
  out.push({ key: "account", label: "Account number", value: rec.accountNumber || "From the file (several accounts)", prompt: "Is this the collection account the request was raised for?", previous: pv((p) => p.accountNumber) });
  out.push({ key: "mode", label: credit ? "Feed mode" : "Download mode", value: modeOf(rec, kind), prompt: "Is this how the file really reaches CAMS for this account?", previous: pv((p) => modeOf(p, kind)) });
  if (needsFallback(rec, kind)) {
    const st = fallbackState(rec, kind);
    out.push({ key: "fallback", label: "Manual fallback", value: st === "complete" ? FALLBACK_METHODS[rec.fallback.method] + (rec.fallback.fileNamePattern ? ` · ${rec.fallback.fileNamePattern}` : "") : "Fallback incomplete", prompt: "If the automatic pull fails, can Ops get this file by this route?", result: st === "complete" ? null : "incomplete", previous: pv((p) => p.fallback?.method) });
  }
  if (fc.sampleFileName) out.push({ key: "sample", label: "Sample file", value: fc.sampleFileName, prompt: "Is this a real recent file from this channel? The settings below were checked against it.", previous: pv((p) => p.fileConfig?.sampleFileName) });
  Object.values(checks).forEach((c) => out.push({
    key: c.key, label: LABEL[c.key], value: c.entered, prompt: `Does the ${LABEL[c.key].toLowerCase()} fit the sample file?`, result: c.status, reason: c.reason,
    evidence: c.status === "mismatch" || c.status === "unverified" ? `${c.where}${sys && c.key === "startRow" && sys.startRow ? "" : ""}` : null,
    system: sys ? sys[c.key] : null, previous: pv((p) => (p.fileConfig || {})[c.key === "fileType" && credit ? "fileFormat" : c.key]),
  }));
  if (!credit) {
    const p = rec.processing || {};
    const prompts = processingPrompts(p, sys);
    out.push({ key: "descendingOrder", label: "Newest transaction first", value: p.descendingOrder ? "On" : "Off", prompt: "Does the sample list the latest transaction at the top?", result: prompts.some((x) => x.key === "descendingOrder") ? "prompt" : sys && sys.descending != null ? "match" : "unverified", reason: (rec.overrides || {}).descendingOrder || "", evidence: prompts.find((x) => x.key === "descendingOrder")?.text, previous: pv((x) => (x.processing?.descendingOrder ? "On" : "Off")) });
    out.push({ key: "runningBalanceCleanup", label: "Clean the balance text", value: p.runningBalanceCleanup ? `On · remove “${p.cleanupChars}”` : "Off", prompt: "Does the balance column carry letters such as Cr or Dr?", result: prompts.some((x) => x.key === "runningBalanceCleanup") ? "prompt" : sys && sys.affixes ? "match" : "unverified", reason: (rec.overrides || {}).runningBalanceCleanup || "", evidence: prompts.find((x) => x.key === "runningBalanceCleanup")?.text, previous: pv((x) => (x.processing?.runningBalanceCleanup ? `On · remove “${x.processing.cleanupChars}”` : "Off")) });
  }
  return out;
}

/** After a resubmission, only changed fields (and those that depend on a new sample or channel) need checking again. */
export function carriedVerification(rec, kind) {
  const prev = rec.verifiedFields || {};
  if (!Object.keys(prev).length) return {};
  const now = verifyFields(rec, kind);
  const sampleChanged = (rec.verifiedSample || null) !== ((rec.fileConfig || {}).sampleFileName || null);
  const out = {};
  now.forEach((f) => {
    const old = prev[f.key];
    const dependsOnSample = ["sample", "fileType", "separator", "startRow", "startColumn", "descendingOrder", "runningBalanceCleanup"].includes(f.key);
    if (old && String(old.value) === String(f.value) && !(sampleChanged && dependsOnSample) && f.key !== "mode") out[f.key] = old;
  });
  return out;
}

/** Demo data: give older Auto and API setups a fallback, leaving about one in seven without, so the flag has real rows. */
export function withSeedFallback(rec, kind) {
  if (rec.fallback !== undefined || !needsFallback(rec, kind)) return rec;
  const i = Number(rec.sno) || 0;
  const tail = String(rec.accountNumber || "").slice(-4);
  const fallback = i % 7 === 3 ? { method: "", fileNamePattern: "" } : i % 2 ? { method: "upload", fileNamePattern: "" } : { method: "sftp", fileNamePattern: `${rec.bankCode || "BANK"}_${tail}_\\d{8}\\.csv` };
  return { ...rec, fallback, submittedAt: rec.submittedAt || rec.lastUpdated };
}
