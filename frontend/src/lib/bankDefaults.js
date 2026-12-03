// Default bank setups (requested 1 Dec).
//
// The CAMS central super admin sets each bank up once, on a dummy account: how the bank's statement file is laid out and
// read. When anyone sets up an account at that bank, these values cascade into the account's setup on submit, and the
// person only enters what belongs to the account. A bank with no default does not appear in the setup's bank list.
// When a bank changes its format, the super admin changes the default once; after a teammate approves, it cascades to
// every account at that bank. Users see these values read-only, unless the super admin opens a field for them.
import { uid } from "@/lib/format";

/** File variants a bank can send for the same account (1 Dec): one setup per variant. Shown on setups, lists and column mapping. */
export const VARIANTS = ["Today only", "Yesterday + today", "Intraday (growing through the day)", "End of day", "Standard layout"];

/** The bank-level values that cascade to every account. Everything else in a setup is entered per account. */
export const DEFAULT_FIELDS = [
  { key: "fileType", label: "File type", group: "file" },
  { key: "separator", label: "Separator", group: "file" },
  { key: "startRow", label: "Start row", group: "file" },
  { key: "startColumn", label: "Start column", group: "file" },
  // 3 Dec: footer rows, newest-first order, balance clean-up (Cr/Dr) and the worked-out running balance are no longer
  // set by anyone. The system finds where the transactions end, reads the date order, strips Cr/Dr and works out the
  // running balance on every file (AUTO_READ below).
];
/** Done by the system on every file (3 Dec): shown, never set. */
export const AUTO_READ = [
  ["Where the transactions end", "The note after the last transaction (totals, \"end of statement\") is found and skipped."],
  ["Newest or oldest first", "The date order is read from the file, so balances are checked in the right order."],
  ["Cr and Dr in the balance", "Letters such as Cr or Dr before or after the balance are removed before it is read."],
  ["Running balance", "Worked out from the transactions and compared with the bank's balance on every row."],
  ["Several accounts in one file", "Always checked. If a file carries more than one account, you are asked to set up each account separately."],
];
export const DEFAULT_LABEL = Object.fromEntries(DEFAULT_FIELDS.map((f) => [f.key, f.label]));

/**
 * What the system can and cannot read from a sample statement. It reads the file; it never sees the bank's portal,
 * the AMC's decisions or anything about how the file reaches CAMS.
 */
export const AI_READS = {
  can: ["Bank (from the header, IFSC or name printed)", "Account number as printed (often masked)", "File type", "Separator", "Start row (the row with the column names)", "Start column", "Whether the newest transaction comes first", "Letters such as Cr or Dr in the balance column"],
  cannot: ["How the file reaches CAMS (download mode)", "Portal or API address, login and password, pull schedule", "Email sender and subject", "File name pattern in the SFTP folder", "Sub-fund and account type", "Subscription or liability, and the liability type", "Direct match, download priority, active"],
};

const day = 86400000;
const at = (n) => new Date(Date.now() - n * day).toISOString();
const D = (bankName, bankCode, v, sampleFileName, n) => ({
  id: "bd_" + bankCode.toLowerCase(), bankName, bankCode, dummyAccount: `${bankCode} dummy account (not a real account)`,
  formatName: "Standard layout", sampleFileName: sampleFileName || null,
  fileType: v.fileType, separator: v.separator ?? "", startRow: v.startRow ?? "", startColumn: v.startColumn ?? "", footerRows: v.footerRows ?? (v.fileType === "MT940" ? "" : "0"),
  descendingOrder: !!v.descendingOrder, runningBalanceCleanup: !!v.cleanupChars, cleanupChars: v.cleanupChars || "", computeRunningBalance: !!v.computeRunningBalance,
  editableFields: v.editableFields || [], editors: v.editors || [],
  version: n, status: "active", updatedBy: "Sparky", updatedAt: at(n * 9), pending: null,
});

/** Demo data. Standard Chartered Bank and Citibank have no default yet, so they cannot be picked in a setup. */
export function seedBankDefaults() {
  return [
    D("HDFC Bank", "HDFC", { fileType: "CSV", separator: ",", startRow: "12", startColumn: "1" }, "hdfc_statement_sep.csv", 3),
    D("ICICI Bank", "ICIC", { fileType: "CSV", separator: ",", startRow: "4", startColumn: "1" }, null, 2),
    D("Axis Bank", "UTIB", { fileType: "CSV", separator: ",", startRow: "3", startColumn: "1", descendingOrder: true }, "axis_statement_newest_first.csv", 2),
    D("State Bank of India", "SBIN", { fileType: "MT940" }, "sbin_3313_20261020.sta", 1),
    D("Kotak Mahindra Bank", "KKBK", { fileType: "CSV", separator: ",", startRow: "3", startColumn: "1" }, null, 1),
    D("South Indian Bank", "SIBL", { fileType: "XLSX", startRow: "8", startColumn: "2", editableFields: ["startRow"], editors: ["usr_meera"] }, "south_indian_bank.xlsx", 2),
    D("Yes Bank", "YESB", { fileType: "CSV", separator: ",", startRow: "4", startColumn: "1", cleanupChars: "Cr, Dr" }, null, 1),
    D("IndusInd Bank", "INDB", { fileType: "CSV", separator: "|", startRow: "2", startColumn: "1" }, null, 1),
  ];
}

export const defaultFor = (list, bankName) => (list || []).find((d) => d.bankName === bankName && d.status !== "draft") || null;
export const banksWithDefault = (list) => (list || []).filter((d) => d.status !== "draft").map((d) => d.bankName);

/** Can this person change this cascaded field on an account's setup? Opened to named people or whole roles (RBAC, 1 Dec). */
export const canEditDefaultField = (def, userId, key, roles = []) => !!def && (def.editableFields || []).includes(key)
  && ((def.editors || []).includes(userId) || (def.editorRoles || []).some((r) => roles.includes(r)));

/** The default's value for a field, as the setup form stores it. */
export const defaultValue = (def, key) => (def ? def[key] : undefined);

/**
 * The account setup with the bank's defaults poured in. Fields the person was allowed to change and did change
 * (listed in rec.ownValues) keep the person's value.
 */
export function withDefaults(rec, def) {
  if (!def) return rec;
  const own = rec.ownValues || [];
  const fc = { ...rec.fileConfig };
  const p = { ...rec.processing };
  DEFAULT_FIELDS.forEach(({ key, group }) => {
    if (own.includes(key)) return;
    if (group === "file") fc[key] = def[key] ?? "";
    else p[key] = def[key];
  });
  return { ...rec, fileConfig: fc, processing: p, defaultId: def.id, defaultVersion: def.version };
}

/** Which fields of a pending default change differ from the live default. */
export function defaultDiff(live, next) {
  return DEFAULT_FIELDS.filter(({ key }) => String(live?.[key] ?? "") !== String(next?.[key] ?? "")).map(({ key, label }) => ({ key, label, from: live?.[key], to: next?.[key] }));
}

export const newDefault = (bankName, bankCode) => ({ ...D(bankName, bankCode, { fileType: "" }, null, 0), id: uid("bd"), status: "draft", version: 0, updatedAt: new Date().toISOString() });

/** Display a stored value. */
export const showValue = (key, v) => (typeof v === "boolean" ? (v ? "On" : "Off") : key === "separator" ? ({ ",": "Comma ,", "|": "Pipe |", "\t": "Tab", ";": "Semicolon ;", "~": "Tilde ~", "^": "Caret ^", "$": "Dollar $", "/": "Slash /", "-": "Hyphen -", " ": "Space" }[v] || v || "—") : v === "" || v == null ? "—" : String(v));
