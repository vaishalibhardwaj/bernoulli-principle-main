import React from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Save, RotateCcw, Send, AlertTriangle, ShieldCheck, Pencil, Wand2, FileText, Check, Loader2, MoreHorizontal, Mail, X, Lock } from "lucide-react";
import { useStore } from "@/state/store";
import { BANK_MODES, RECON_TYPES } from "@/lib/constants";
import { BANKS, accountsFor, accountMeta, subFundOf } from "@/mock/bankMaster";
import { af, mockValue, pick } from "@/lib/autofill";
import StepIndicator from "@/components/StepIndicator";
import FileDropZone from "@/components/FileDropZone";
import PreviewTable from "@/components/PreviewTable";
import { ConfirmModal, Modal } from "@/components/Modal";
import { Toggle, PasswordInput, Note, VaultNote } from "@/components/bits";
import { detectFor, buildPreview, detectAccountInSample, accountsInFile, transactionsEnd } from "@/mock/sampleFiles";
import { ACCOUNTS } from "@/mock/bankMaster";
import MappingStep, { mappingProblems, emptyMapping } from "./MappingStep";
import { LIABILITY_CATEGORIES, PA_OPTIONS } from "@/lib/setupSchema";
import { FILE_TYPES, STANDARD_FORMATS, isStandard, isDelimited, SEPARATORS, sepLabel, attachmentTypesFor, CAMS_DOMAIN, exampleFileNames, exampleSubjects, extFor, defaultSchedule, scheduleText, scheduleProblems } from "@/lib/setupSchema";
import { PatternTester, ScheduleField, TestConnection, ChangesCard } from "@/features/setup/SetupBits";
import { maskAccount, formatDate, uid } from "@/lib/format";
import { toast } from "sonner";
import { SentScreen, HowRead } from "@/features/setup/SentScreen";
import { systemRead, fileChecks, fileKeys, needsFallback, fallbackState, accountChecks, manualSetupFor } from "@/lib/setupChecks";
import { CheckBadge, CopiedNote, AiReadPanel, DefaultValue, FallbackPanel, FallbackPopup, DualEntryModal } from "@/features/setup/SetupChecksUI";
import { fieldLocked } from "@/lib/fieldAccess";
import { defaultFor, banksWithDefault, canEditDefaultField, withDefaults, DEFAULT_LABEL } from "@/lib/bankDefaults";

const STEPS = [
  // 3 Dec: download mode first, then the sample and bank account, then connection. Column mapping, transaction types
  // and narration tags are done inside the setup, on one screen, after the file configuration.
  { key: "mode", label: "Download Mode" },
  { key: "bank", label: "Sample & Bank" },
  { key: "conn", label: "Connection Details" },
  { key: "file", label: "File Configuration" },
  { key: "map", label: "Mapping" },
  { key: "proc", label: "Processing Options" },
  { key: "review", label: "Review & Submit" },
];
/** Step index by key, so validation and Edit links follow the order above. */
const I = Object.fromEntries(STEPS.map((s, i) => [s.key, i]));

function defaults() {
  return {
    id: uid("bc"), kind: "bank_config", sno: null, downloadMode: "auto",
    bankName: "", bankCode: "", accountNumber: "", schemeOrCollection: "Scheme",
    schemeCode: "", schemeName: "", assetClass: "", status: "new", owner: "Priya",
    rejection: null, lastUpdated: null,
    maskedPattern: "", priority: "low", formatName: "",
    connection: { url: "", path: "", corporateId: "", loginId: "", passwordSet: false, _newPassword: "", _confirmPassword: "", schedule: defaultSchedule(), tested: null, subjectPattern: "", sender: "", receiver: "", attachmentPattern: "", zipOption: "none", _zipPassword: "" },
    fileConfig: { fileType: "", separator: "", startRow: "", startColumn: "", uploadPath: "", uploadUser: "", uploadPasswordSet: false, _uploadPassword: "", fileNamePattern: "", sampleFileName: null, detected: {}, edited: {}, overrides: {} },
    fallback: { method: "", fileNamePattern: "" }, overrides: {}, copiedFrom: null, mapping: emptyMapping(),
    processing: { isActive: true, bulkUpload: false, computeRunningBalance: false, validateRunningBalance: true, runningBalanceCleanup: false, cleanupChars: "", directMatch: false, reconciliationType: "Subscription", liabilityCategory: "", descendingOrder: false },
  };
}

export default function BankConfigWizard() {
  const { mode, id } = useParams();
  const nav = useNavigate();
  const { get, saveDraft, submit, collections, personaUser } = useStore();
  const [sp] = useSearchParams();
  const highCount = (collections.bank_config || []).filter((c) => c.priority === "high" && c.status === "active").length;
  const isView = mode === "view";

  const initial = React.useMemo(() => {
    const base = defaults();
    if (id) {
      const rec = get("bank_config", id);
      if (rec) {
        const clone = JSON.parse(JSON.stringify(rec));
        // R7 — editing a live setup: keep the live version so the review shows what changes.
        if (mode === "edit" && ["active", "inactive"].includes(rec.status)) clone.baseline = JSON.parse(JSON.stringify(rec));
        const fresh = { id: uid("bc"), status: "new", rejection: null, baseline: null, approved: false, sno: null, remarks: [], verifiedFields: {}, verifiedSample: null };
        const from = { id: rec.id, label: `${rec.bankName} ·${(rec.accountNumber || "").slice(-4)} · ${BANK_MODES[rec.downloadMode]?.label || rec.downloadMode}` };
        // Copy to another account: same bank and file settings, new account. Credentials are never copied.
        if (mode === "copy") Object.assign(clone, fresh, { accountNumber: "", schemeCode: "", assetClass: "", schemeName: "", maskedPattern: "", copiedFrom: { ...from, how: "copy" },
          connection: { ...clone.connection, passwordSet: false, credentialUpdatedAt: null, credentialUpdatedBy: null, tested: null },
          fileConfig: { ...clone.fileConfig, sampleFileName: null, overrides: {} }, overrides: {} });
        // Add channel: same account by another route. Bank details are kept; channel, connection, file settings and the
        // file-reading switches start empty, because another channel usually sends a different file.
        if (mode === "channel") Object.assign(clone, fresh, { downloadMode: "", formatName: "", connection: base.connection, fileConfig: base.fileConfig, fallback: base.fallback, overrides: {}, copiedFrom: { ...from, how: "channel", mode: rec.downloadMode },
          processing: { ...base.processing, reconciliationType: rec.processing?.reconciliationType || "Subscription", liabilityCategory: rec.processing?.liabilityCategory || "", directMatch: !!rec.processing?.directMatch } });
        return { ...base, ...clone, fallback: { ...base.fallback, ...(clone.fallback || {}) }, overrides: clone.overrides || {}, connection: { ...base.connection, ...clone.connection }, fileConfig: { ...base.fileConfig, ...clone.fileConfig, overrides: clone.fileConfig?.overrides || {} }, processing: { ...base.processing, ...clone.processing } };
      }
    }
    // Opened from "Set up the fallback next": a Manual setup for the same bank and account.
    if (sp.get("mode")) base.downloadMode = sp.get("mode");
    if (sp.get("bank")) { const b = BANKS.find((x) => x.name === sp.get("bank")); const a = accountMeta(sp.get("bank"), sp.get("account")); Object.assign(base, { bankName: sp.get("bank"), bankCode: b?.code || "", accountNumber: a?.accountNumber || "", schemeCode: a?.schemeCode || "", schemeName: a?.schemeName || "", assetClass: a?.assetClass || "" }); }
    return base;
  }, [id, mode, get]); // eslint-disable-line react-hooks/exhaustive-deps

  const [form, setForm] = React.useState(initial);
  const savedRef = React.useRef(initial);
  const [step, setStep] = React.useState(0);
  const [maxReached, setMaxReached] = React.useState(id ? STEPS.length - 1 : 0);
  const [errors, setErrors] = React.useState({});
  const [errorSteps, setErrorSteps] = React.useState({});
  const [analysing, setAnalysing] = React.useState(false);
  const [showPreview, setShowPreview] = React.useState(!!initial.fileConfig.sampleFileName);
  const [confirmReset, setConfirmReset] = React.useState(false);
  const [submitShow, setSubmitShow] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [replacingCred, setReplacingCred] = React.useState(!id);
  const [fallbackPop, setFallbackPop] = React.useState(false);
  const [dualOpen, setDualOpen] = React.useState(false);
  // Fields that showed a warning at any point; each is typed again on submit (dual entry).
  const [warned, setWarned] = React.useState(() => new Set(initial.reentered || []));

  const isManual = form.downloadMode === "manual";
  const label = `${form.bankName || "New Bank"} · ${form.accountNumber ? maskAccount(form.accountNumber) : "—"}`;

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setConn = (patch) => setForm((f) => ({ ...f, connection: { ...f.connection, ...patch } }));
  const setFile = (patch) => setForm((f) => ({ ...f, fileConfig: { ...f.fileConfig, ...patch } }));
  const setProc = (patch) => setForm((f) => ({ ...f, processing: { ...f.processing, ...patch } }));

  const markEdited = (key) => setForm((f) => ({ ...f, fileConfig: { ...f.fileConfig, edited: { ...f.fileConfig.edited, [key]: true } } }));

  // step status map for indicator
  const statusMap = {};
  STEPS.forEach((s, i) => {
    if (s.key === "conn" && (isManual || !form.downloadMode)) statusMap[s.key] = "na";
    else if (errorSteps[i]) statusMap[s.key] = "error";
    else if (i === step) statusMap[s.key] = "current";
    else if (i < step) statusMap[s.key] = "complete";
    else statusMap[s.key] = "upcoming";
  });

  const gotoStep = (i) => { setStep(i); setMaxReached((m) => Math.max(m, i)); window.scrollTo(0, 0); };
  const next = (force) => {
    const k = STEPS[step].key;
    const mm = stepMismatches(k);
    if (k === "map" && mapIssues.length && !isView) { toast.error(mapIssues[0]); return; }
    if (k === "bank" && many.length > 1 && !isView) { toast.error("This file has several bank accounts. Add a statement for one account."); return; }
    if (mm.length && !isView) { const { e, es } = validate(); setErrors(e); setErrorSteps(es); toast.error(`Fix the ${mm.length === 1 ? "value" : `${mm.length} values`} marked with a warning first`); return; }
    if (k === "bank" && force !== true && !isView && form.accountNumber && needsFallback(form, "bank_config") && fbState === "incomplete" && !form.fallbackAsked) { setFallbackPop(true); return; }
    setErrors({}); setErrorSteps({});
    let n = step + 1;
    if (STEPS[n]?.key === "conn" && (isManual || !form.downloadMode)) n += 1;
    gotoStep(Math.min(n, STEPS.length - 1));
  };
  const back = () => {
    let p = step - 1;
    if (STEPS[p]?.key === "conn" && (isManual || !form.downloadMode)) p -= 1;
    gotoStep(Math.max(p, 0));
  };

  // The system reads the sample, then fills in the bank, account number and masked number
  // it found. The maker checks each one and can change it; every value is still checked against the sample.
  const onPickFile = (name) => {
    setFile({ sampleFileName: name, detected: {}, edited: {} });
    set({ mapping: emptyMapping(form.mapping?.tags || [], form.mapping?.newTypes || []) }); // a new sample is mapped afresh
    setAnalysing(true); setShowPreview(false);
    setTimeout(() => {
      setAnalysing(false);
      if (!systemRead(name)) { setShowPreview(false); toast.error("Could not read this file. Please use one of the demo files."); return; }
      setShowPreview(true);
      // Auto-detect (2 Dec): with no bank default, file type, separator, start row and column are filled from the file.
      const r = systemRead(name);
      const dBank = detectAccountInSample(name)?.bankName;
      if (r && !defaultFor(collections.bank_defaults, dBank || form.bankName)) setForm((f) => ({ ...f, fileConfig: { ...f.fileConfig, fileType: f.fileConfig.fileType || r.fileType || "", separator: f.fileConfig.separator || r.separator || "", startRow: f.fileConfig.startRow || (r.startRow ? String(r.startRow) : ""), startColumn: f.fileConfig.startColumn || (r.startColumn ? String(r.startColumn) : "") } }));
      // Several accounts in one file (3 Dec): always checked. Each account needs its own setup.
      const many = accountsInFile(name);
      if (many.length > 1) {
        const b = BANKS.find((x) => (ACCOUNTS[x.name] || []).some((a) => a.accountNumber === many[0]));
        if (b && form.copiedFrom?.how !== "channel") set({ bankName: b.name, bankCode: b.code, accountNumber: "", schemeCode: "", assetClass: "", schemeName: "", readFromFile: ["bankName"] });
        toast.warning(`This file has ${many.length} bank accounts. Set up each account separately.`);
        return;
      }
      const d = detectAccountInSample(name);
      if (!d || form.copiedFrom?.how === "channel") { toast.success("Statement read. The bank and account were not printed on it, so pick them below."); return; }
      const a = accountMeta(d.bankName, d.accountNumber);
      const masked = /[X*]/i.test(d.printedAcct || "") ? d.printedAcct.toUpperCase() : "";
      set({ bankName: d.bankName, bankCode: d.bankCode, accountNumber: d.accountNumber, schemeCode: a?.schemeCode || "", assetClass: a?.assetClass || "", schemeName: a?.schemeName || "", ownValues: [], fallbackAsked: false,
        ...(masked ? { maskedPattern: masked } : {}), readFromFile: ["bankName", "accountNumber", ...(masked ? ["maskedPattern"] : [])] });
      toast.success(`Read from the file: ${d.bankName} · ${maskAccount(d.accountNumber)}. Check the details and change anything that is wrong.`);
    }, 850);
  };
  const fromFile = (k) => (form.readFromFile || []).includes(k) && <span className="from-file" data-testid={"from-file-" + k}>Read from the file</span>;
  const edited = (k) => setForm((f) => ({ ...f, readFromFile: (f.readFromFile || []).filter((x) => x !== k) }));
  // The bank's default setup (super admin): its values cascade; a field is editable only if opened for this person.
  const def = defaultFor(collections.bank_defaults, form.bankName);
  const editable = (k) => !def || canEditDefaultField(def, personaUser.id, k, personaUser.roles || []);
  // Field access (2 Dec): the super admin can make any field read-only for a role, with no change request.
  const locked = (k) => !isView && fieldLocked((collections.field_access || []).filter((r) => !r.removed), "bank_setup", k, personaUser.roles || []);
  const lockTag = (k) => locked(k) && <span className="dv-tag" data-testid={"locked-" + k}><Lock size={11} /> Read-only for your role</span>;
  const ownValue = (k) => setForm((f) => ({ ...f, ownValues: [...new Set([...(f.ownValues || []), k])] }));
  React.useEffect(() => { if (def && !isView) setForm((f) => withDefaults(f, def)); }, [def?.id, def?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  // SFTP details typed once on the account's Manual setup are copied into its Auto, API and Email setups.
  const manual = manualSetupFor(collections.bank_config, form, "bank_config");
  React.useEffect(() => {
    if (!manual || isView || form.downloadMode === "manual" || form.sftpFrom?.id === manual.id) return;
    setForm((f) => ({ ...f, fileConfig: { ...f.fileConfig, uploadPath: manual.fileConfig?.uploadPath || f.fileConfig.uploadPath, fileNamePattern: f.fileConfig.fileNamePattern || manual.fileConfig?.fileNamePattern || "" }, sftpFrom: { id: manual.id, label: `${manual.bankName} ·${(manual.accountNumber || "").slice(-4)} · Manual (SFTP)`, how: "sftp" } }));
  }, [manual?.id, form.downloadMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const sys = systemRead(form.fileConfig.sampleFileName);
  const detected = form.fileConfig.sampleFileName ? detectAccountInSample(form.fileConfig.sampleFileName) : null;
  const acctChecks = form.fileConfig.sampleFileName ? accountChecks(form, detected) : [];
  const checks = form.fileConfig.sampleFileName ? fileChecks(form.fileConfig, sys, fileKeys(form.fileConfig.fileType), def) : [];
  const many = form.fileConfig.sampleFileName ? accountsInFile(form.fileConfig.sampleFileName) : [];
  const tEnd = form.fileConfig.sampleFileName ? transactionsEnd(form.fileConfig.sampleFileName) : null;
  const mapIssues = mappingProblems(form);
  // Other setups for this account (3 Dec): a bank usually sends two formats, morning and end of day. Information only.
  const sameAccount = form.accountNumber ? (collections.bank_config || []).filter((c) => c.id !== form.id && c.accountNumber === form.accountNumber && c.status !== "rejected") : [];
  const fbState = fallbackState(form, "bank_config", collections.bank_config);
  // Every warning is remembered, so the field is typed again on submit.
  const warnKeys = [...acctChecks, ...checks].filter((c) => c.status === "mismatch").map((c) => c.key).join(",");
  React.useEffect(() => { if (warnKeys) setWarned((w) => new Set([...w, ...warnKeys.split(",")])); }, [warnKeys]);
  const stepMismatches = (k) => (k === "bank" ? acctChecks : k === "file" ? checks : []).filter((c) => c.status === "mismatch").map((c) => c.key).concat(k === "bank" && many.length > 1 ? ["multi"] : []);

  const validate = () => {
    const e = {}; const es = {};
    if (!form.downloadMode) { e.downloadMode = "Pick how the file reaches CAMS"; es[I.mode] = true; }
    if (!form.bankName) { e.bankName = "Select a bank"; es[I.bank] = true; }
    if (form.copiedFrom?.how === "copy" && form.accountNumber && form.accountNumber === get("bank_config", form.copiedFrom.id)?.accountNumber) { e.accountNumber = "Pick the new account. Copy to another account needs a different account number"; es[I.bank] = true; }
    // Another setup for the same account is never blocked (3 Dec): a bank can send more than one format.
    if (!form.processing.bulkUpload && !form.accountNumber) { e.accountNumber = "Select an account"; es[I.bank] = true; }
    const c = form.connection, fc = form.fileConfig, p = form.processing;
    if (form.maskedPattern && !/^[X*]+\d{2,}$/i.test(form.maskedPattern.trim())) { e.maskedPattern = "Masked pattern must look like XXXXXX1234 (X or * then the visible digits)"; es[I.bank] = true; }
    if (!isManual) {
      if (form.downloadMode === "email") {
        if (!c.sender) { e.sender = "Sender required"; es[I.conn] = true; }
        if (!c.receiver) { e.receiver = "Receiver required"; es[I.conn] = true; }
        else if (!c.receiver.toLowerCase().endsWith(CAMS_DOMAIN)) { e.receiver = `Receiver must be a CAMS mailbox (${CAMS_DOMAIN})`; es[I.conn] = true; }
        if (!c.subjectPattern) { e.subjectPattern = "Subject pattern required"; es[I.conn] = true; }
        if (c.zipOption === "zippw" && !c._zipPassword && !c.zipPasswordSet) { e.zipPassword = "ZIP password required"; es[I.conn] = true; }
      } else {
        if (!c.url) { e.url = "URL required"; es[I.conn] = true; }
        if (!c.corporateId) { e.corporateId = "Corporate ID required"; es[I.conn] = true; }
        if (!c.loginId) { e.loginId = "Login ID required"; es[I.conn] = true; }
        if (!c.passwordSet && !c._newPassword) { e.password = "Password required"; es[I.conn] = true; }
        else if (c._newPassword && c._newPassword !== c._confirmPassword) { e.password = "The Password and Re-enter Password fields do not match. Please enter matching values and try again."; es[I.conn] = true; }
        const sp2 = scheduleProblems(c.schedule); if (sp2.length) { e.schedule = sp2[0]; es[I.conn] = true; }
      }
    }
    if (!fc.fileType) { e.fileType = "File type required"; es[I.file] = true; }
    if (!isStandard(fc.fileType)) {
      if (isDelimited(fc.fileType) && !fc.separator) { e.separator = "File separator required for delimited files"; es[I.file] = true; }
      if (!(Number(fc.startRow) >= 1 && Number.isInteger(Number(fc.startRow)))) { e.startRow = "Start row must be a whole number ≥ 1"; es[I.file] = true; }
      if (!(Number(fc.startColumn) >= 1 && Number.isInteger(Number(fc.startColumn)))) { e.startColumn = "Start column must be a whole number ≥ 1"; es[I.file] = true; }
    }
    // SFTP path / user / password are parked: SFTP is one per AMC and will move to a central table.
    if (fc.fileNamePattern && testRegex(fc.fileNamePattern) === false) { e.fileNamePattern = "File name pattern is not a valid pattern"; es[I.file] = true; }
    if (p.reconciliationType === "Liability" && !p.liabilityCategory) { e.liabilityCategory = "Pick the liability type"; es[I.proc] = true; }
    if (!fc.sampleFileName) { e.sample = "Add a sample statement. Every value is checked against it"; es[I.bank] = true; }
    // A warning must be resolved: there is no keeping a value that disagrees with the sample or the bank default.
    acctChecks.filter((c) => c.status === "mismatch").forEach((c) => { e["mm_" + c.key] = `${c.label} does not match the sample. Fix it to send`; es[I.bank] = true; });
    checks.filter((c) => c.status === "mismatch").forEach((c) => { e["mm_" + c.key] = `${DEFAULT_LABEL[c.key] || c.key} ${(c.against || []).includes("default") && !(c.against || []).includes("sample") ? `differs from the ${form.bankName} default` : "does not match the sample"}. Fix it to send`; es[I.file] = true; });
    if (many.length > 1) { e.multi = `The sample has ${many.length} bank accounts. Use a statement for one account; set up each account separately`; es[I.bank] = true; }
    mapIssues.forEach((x, i) => { e["map_" + i] = x; es[I.map] = true; });
    if (form.processing.paSettlement && !form.processing.paCode) { e.paCode = "Pick the aggregator that settles into this account"; es[I.proc] = true; }
    if (form.processing.paSettlement && !form.processing.merchantId) { e.merchantId = "Enter the merchant ID"; es[I.proc] = true; }
    return { e, es };
  };

  const persist = (data) => {
    const toStore = { ...data };
    if (toStore.connection._newPassword) { toStore.connection = { ...toStore.connection, passwordSet: true, _newPassword: "", credentialUpdatedAt: new Date().toISOString(), credentialUpdatedBy: "Priya" }; }
    if (toStore.connection._zipPassword) toStore.connection = { ...toStore.connection, zipPasswordSet: true };
    if (toStore.fileConfig._uploadPassword) toStore.fileConfig = { ...toStore.fileConfig, uploadPasswordSet: true, _uploadPassword: "" };
    toStore.connection = { ...toStore.connection, _confirmPassword: "", _zipPassword: "" };
    delete toStore.connection._newPassword;
    return toStore;
  };

  const doSaveDraft = () => {
    const saved = saveDraft("bank_config", persist(form), label);
    savedRef.current = saved;
    toast.success("Saved as Draft");
    nav("/bank-setup?status=draft");
  };

  // Fields the person typed or picked themselves that showed a warning (cascaded values are not typed, so not re-entered).
  const dualFields = [...warned].filter((k) => k === "accountNumber" || k === "maskedPattern" || (DEFAULT_LABEL[k] && editable(k))).map((k) => ({
    key: k, label: k === "accountNumber" ? "Account number" : k === "maskedPattern" ? "Masked account number" : DEFAULT_LABEL[k],
    value: k === "accountNumber" ? form.accountNumber : k === "maskedPattern" ? form.maskedPattern : form.fileConfig[k] ?? form.processing[k],
  }));
  const askSubmit = () => (dualFields.length ? setDualOpen(true) : setSubmitShow(true));
  const doSubmitConfirmed = (reentered) => {
    submit("bank_config", persist({ ...form, reentered: reentered || [], fallbackMissing: fbState === "incomplete" }), label);
    setDualOpen(false);
    setSubmitShow(false);
    setSent(true);
    window.scrollTo(0, 0);
  };

  const doReset = () => {
    setForm(JSON.parse(JSON.stringify(savedRef.current)));
    setErrors({}); setErrorSteps({});
    toast("Changes reset to last saved state");
  };

  const accounts = accountsFor(form.bankName);
  const ctx = { bankName: form.bankName };
  const A = (key, value, apply) => af(key, value, apply, ctx);

  const bankChoices = BANKS.filter((b) => banksWithDefault(collections.bank_defaults).includes(b.name));
  const fillBank = () => { const b = pick(bankChoices); const a = pick(accountsFor(b.name)); set({ bankName: b.name, bankCode: b.code, accountNumber: a.accountNumber, schemeCode: a.schemeCode, assetClass: a.assetClass, schemeName: a.schemeName }); return b.name; };
  const fillConn = (bn, dm) => { const c = { bankName: bn }; const pw = mockValue("password"); setConn(dm === "email"
    ? { subjectPattern: mockValue("subjectPattern", c), sender: mockValue("sender", c), receiver: mockValue("receiver", c) }
    : { url: mockValue("url", c), path: mockValue("path", c), corporateId: mockValue("corporateId"), loginId: mockValue("loginId"), _newPassword: pw, _confirmPassword: pw }); setReplacingCred(true); };
  const fillFile = (bn) => { if (!form.fileConfig.sampleFileName) onPickFile("idbi_statement_oct.csv"); const b = BANKS.find((x) => x.name === bn); setFile({ uploadPath: mockValue("uploadPath", { bankName: bn }), uploadUser: mockValue("uploadUser"), _uploadPassword: mockValue("uploadPassword"), fileNamePattern: `${b?.code || "BANK"}_${(form.accountNumber || "0000").slice(-4)}_\\d{8}\\.csv` }); };
  const fillStep = () => {
    const k = STEPS[step].key;
    if (k === "mode") set({ downloadMode: pick(Object.keys(BANK_MODES)) });
    else if (k === "bank") fillBank();
    else if (k === "conn") fillConn(form.bankName, form.downloadMode);
    else if (k === "file") fillFile(form.bankName);
    else if (k === "proc") setProc({ reconciliationType: pick(RECON_TYPES) });
    else { const dm = form.downloadMode === "manual" ? "auto" : form.downloadMode; const bn = form.bankName || fillBank(); set({ downloadMode: dm }); if (dm !== "manual") fillConn(bn, dm); fillFile(bn); }
    toast.success(k === "review" ? "All steps filled with sample data" : "Step filled with sample data");
  };

  const reviewVal = STEPS[step].key === "review" ? validate() : { e: {}, es: {} };
  const hasIssues = Object.keys(reviewVal.es).length > 0;

  const procRow = ([k, t, h]) => (
    <React.Fragment key={k}>
                    <div className="toggle-row">
                      <div className="tr-txt"><b>{t}{DEFAULT_LABEL[k] && def && !editable(k) && <span className="dv-tag"> {form.bankName} default</span>}{lockTag(k)}</b><span>{h}</span></div>
                      <div className="sw-wrap"><Toggle say checked={form.processing[k]} disabled={isView || locked(k) || (DEFAULT_LABEL[k] && def && !editable(k))} onChange={(v) => { setProc({ [k]: v }); if (DEFAULT_LABEL[k]) ownValue(k); }} id={"toggle-" + k} /></div>
                    </div>
                    {k === "runningBalanceCleanup" && form.processing.runningBalanceCleanup && (
                      <div className="toggle-sub" data-testid="cleanup-chars">
                        <label className="field-label">Character(s) to remove from the start or end of the balance</label>
                        <input className={"input tnum" + (errors.cleanupChars ? " invalid" : "")} style={{ maxWidth: 220 }} value={form.processing.cleanupChars} disabled={isView || (def && !editable("cleanupChars"))} placeholder="e.g. C, Cr, Dr" onChange={(e) => setProc({ cleanupChars: e.target.value })} data-testid="field-cleanup-chars" />
                        <span className="muted">{form.processing.cleanupChars ? <>Example: <span className="tnum">{form.processing.cleanupChars.split(",")[0].trim()}12345</span> is read as <span className="tnum">12345</span></> : "Example: C12345 with “C” is read as 12345"}</span>
                        {errors.cleanupChars && <span className="field-error">{errors.cleanupChars}</span>}
                      </div>
                    )}
                  </React.Fragment>
  );

  if (sent) return (
    <SentScreen what="The bank statement setup for" name={label} edited={!!form.baseline} listPath="/bank-setup" listLabel="Back to bank statements"
      extra={fbState === "incomplete" ? <div className="sent-fallback" data-testid="sent-fallback"><b>This account still needs its manual fallback.</b><span>Until a Manual (SFTP) setup exists, it is flagged on the dashboard and to your functional manager.</span><button className="btn btn-primary" onClick={() => { const d = { ...defaults(), downloadMode: "manual", bankName: form.bankName, bankCode: form.bankCode, accountNumber: form.accountNumber, schemeCode: form.schemeCode, schemeName: form.schemeName, assetClass: form.assetClass }; savedRef.current = d; setForm(d); setWarned(new Set()); setStep(0); setMaxReached(0); setShowPreview(false); setSubmitShow(false); setSent(false); nav(`/bank-setup/new?mode=manual&bank=${encodeURIComponent(form.bankName)}&account=${form.accountNumber}`); }} data-testid="sent-fallback-go">Set up the Manual (SFTP) fallback now</button></div> : null}
      anotherLabel="Set up another account" onAnother={() => { const d = defaults(); savedRef.current = d; setForm(d); setStep(0); setMaxReached(0); setShowPreview(false); setSubmitShow(false); setSent(false); nav("/bank-setup/new"); }} />
  );

  return (
    <div data-testid="bank-config-wizard">
      <div className="page-head">
        <div>
          <button className="link" onClick={() => nav("/bank-setup")} data-testid="wizard-back-list"><ArrowLeft size={14} style={{ verticalAlign: -2 }} /> Back to list</button>
          <h1 style={{ marginTop: 6 }}>{isView ? "View bank statement setup" : mode === "copy" ? "Copy to another account" : mode === "channel" ? "Add a channel for this account" : mode === "edit" ? "Edit bank statement setup" : "New bank statement setup"}</h1>
        </div>
      </div>

      <div className="card wizard">
        {form.rejection && (
          <div className="reject-banner" data-testid="rejection-banner">
            <AlertTriangle className="rb-ico" size={20} />
            <div>
              <h4>Rejected by {form.rejection.by}</h4>
              <div className="meta">on {formatDate(form.rejection.date)}</div>
              <p>{form.rejection.comment}</p>
              {form.fieldFlags && <ul className="fv-flags" data-testid="field-flags">{Object.values(form.fieldFlags).map((x) => <li key={x.label}><b>{x.label}:</b> {x.comment}</li>)}</ul>}
            </div>
          </div>
        )}

        <StepIndicator steps={STEPS.map((s) => ({ ...s }))} current={step} status={statusMap}
          onJump={isView ? null : gotoStep} maxReachable={Math.max(maxReached, step)} />

        <div className="wiz-body">
          {/* STEP 1 — download mode. The manual-fallback notice is on Review, once the account is known (3 Dec). */}
          {STEPS[step].key === "mode" && (
            <>
              <div className="step-title">Choose Download Mode</div>
              <p className="step-desc">How should statements for this account be collected? {lockTag("downloadMode")}</p>
              <CopiedNote from={form.copiedFrom} />
              <div className="mode-cards">
                {Object.entries(BANK_MODES).filter(([k]) => !(form.copiedFrom?.how === "channel" && k === form.copiedFrom.mode)).map(([k, m]) => (
                  <button key={k} className={"mode-card" + (form.downloadMode === k ? " on" : "")} disabled={isView || locked("downloadMode")}
                    data-testid={"mode-" + k} onClick={() => set({ downloadMode: k })}>
                    <div className="mc-ico"><m.icon size={20} /></div>
                    <div><h4>{m.label}</h4><p>{m.desc}</p><div className="req">{m.req}</div></div>
                  </button>
                ))}
              </div>
              {errors.downloadMode && <span className="field-error">{errors.downloadMode}</span>}
            </>
          )}

          {/* STEP 2 — bank, account and the sample statement. The system reads the sample right away. */}
          {STEPS[step].key === "bank" && (
            <>
              <div className="step-title">Sample statement and bank details</div>
              <p className="step-desc">Add one real, recent statement from this account first. The system reads it and fills in the bank and account number below. Check each one and change anything that is wrong.</p>
              <FileDropZone fileName={form.fileConfig.sampleFileName} onPick={onPickFile} onClear={() => { setFile({ sampleFileName: null, detected: {}, edited: {}, overrides: {} }); setShowPreview(false); }} hint="Drop one real, recent statement from this account. The system reads it before you go on." />
              {errors.sample && <span className="field-error">{errors.sample}</span>}
              {analysing && <div className="analysing" data-testid="analysing"><div className="spinner" /><div><b>Reading the statement…</b><div style={{ fontSize: 12, color: "hsl(var(--muted))" }}>Bank and account, file type, separator, start row and column, date order, balance column</div></div></div>}
              {!analysing && form.fileConfig.sampleFileName && sys && <AiReadPanel sys={sys} detected={detected} filled={(form.readFromFile || []).length > 0} />}
              {!analysing && many.length > 1 && (
                <div className="multi-acct" role="alert" data-testid="multi-account">
                  <AlertTriangle size={18} aria-hidden="true" />
                  <div><b>This file has {many.length} bank accounts</b>
                    <span>{many.map((a) => maskAccount(a)).join(", ")}. Kindly do a separate setup for each of these bank accounts, with a statement for that account alone.</span></div>
                </div>
              )}
              {!analysing && detectFor(form.fileConfig.sampleFileName)?.mismatch && <div style={{ marginTop: 12 }}><Note kind="warn">The file's name and its content disagree about what kind of file it is. Check you picked the right file.</Note></div>}
              <div className="section-title">Bank details{(form.readFromFile || []).length > 0 && <span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>· read from the file, you can edit them</span>}</div>
              <div className="form-grid">
                <div className="field">
                  <label className="field-label">Bank Name {fromFile("bankName")}</label>
                  <select className={"select" + (errors.bankName ? " invalid" : "")} value={form.bankName} disabled={isView || form.copiedFrom?.how === "channel"} data-testid="field-bank-name"
                    onChange={(e) => { edited("bankName"); edited("accountNumber"); const b = BANKS.find((x) => x.name === e.target.value); set({ bankName: e.target.value, bankCode: b?.code || "", accountNumber: "", schemeCode: "", assetClass: "", schemeName: "", ownValues: [] }); }}>
                    <option value="">Select bank…</option>
                    {bankChoices.map((b) => <option key={b.code} value={b.name}>{b.name}</option>)}
                    {form.bankName && !bankChoices.some((b) => b.name === form.bankName) && <option value={form.bankName}>{form.bankName} (no default)</option>}
                  </select>
                  {errors.bankName && <span className="field-error">{errors.bankName}</span>}
                  {acctChecks.filter((c) => c.key === "bankName").map((c) => <CheckBadge key={c.key} c={c} />)}
                  <span className="muted" style={{ fontSize: 12 }}>Only banks the super admin has set up appear here. {BANKS.length - bankChoices.length} bank{BANKS.length - bankChoices.length === 1 ? " has" : "s have"} no default yet.</span>
                </div>
                <div className="field">
                  <label className="field-label">Account Number {fromFile("accountNumber")}{form.processing.bulkUpload && <span style={{ color: "hsl(var(--muted))" }}>(optional)</span>}</label>
                  <select className={"select tnum" + (errors.accountNumber ? " invalid" : "")} value={form.accountNumber} disabled={isView || !form.bankName || form.copiedFrom?.how === "channel"} data-testid="field-account"
                    onChange={(e) => { edited("accountNumber"); const a = accountMeta(form.bankName, e.target.value); set({ accountNumber: e.target.value, schemeCode: a?.schemeCode || "", assetClass: a?.assetClass || "", schemeName: a?.schemeName || "", fallbackAsked: false }); }}>
                    <option value="">{form.processing.bulkUpload ? "Derived from file" : form.bankName ? "Select account…" : "Select a bank first"}</option>
                    {accounts.map((a) => <option key={a.accountNumber} value={a.accountNumber}>{maskAccount(a.accountNumber)} — {subFundOf(a.schemeName)}</option>)}
                  </select>
                  {errors.accountNumber && <span className="field-error">{errors.accountNumber}</span>}
                  {acctChecks.filter((c) => c.key === "accountNumber").map((c) => <CheckBadge key={c.key} c={c} />)}
                  {form.copiedFrom?.how === "channel" && <span className="muted" style={{ fontSize: 12 }}>Kept from the setup you added a channel to.</span>}
                </div>
                {sameAccount.length > 0 && (
                  <div className="field full">
                    <div className="formats-note" data-testid="formats-note">
                      <b>This account already has {sameAccount.length} setup{sameAccount.length > 1 ? "s" : ""}</b>
                      <ul>{sameAccount.map((c) => <li key={c.id}>{BANK_MODES[c.downloadMode]?.label || c.downloadMode} · {c.fileConfig?.fileType || "—"} · {c.status === "active" ? "Active" : c.status === "pending" ? "Waiting for approval" : c.status === "draft" ? "Draft" : c.status}</li>)}</ul>
                      <span>For information only. A bank usually sends at most two formats for an account: a morning file from its temporary table and an end-of-day file from its permanent table, each with different columns. Each format gets its own setup. More are allowed.</span>
                    </div>
                  </div>
                )}
                <div className="field full">
                  <label className="field-label">Account Type</label>
                  <div style={{ display: "flex", gap: 18 }}>
                    {["Scheme", "Collection"].map((t) => (
                      <label key={t} style={{ display: "flex", gap: 7, alignItems: "center", fontSize: 13 }}>
                        <input type="radio" disabled={isView || locked("schemeOrCollection")} checked={form.schemeOrCollection === t} onChange={() => set({ schemeOrCollection: t })} data-testid={"radio-" + t.toLowerCase()} /> {t}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <label className="field-label">Sub-fund</label>
                  <input className="input" readOnly value={subFundOf(form.schemeName)} placeholder="From the scheme-bank master" data-testid="field-sub-fund" />
                  <span className="muted" style={{ fontSize: 12 }}>From the scheme-bank master. Direct, growth and dividend plans share this deployment.</span>
                </div>
                <div className="field"><label className="field-label">Asset Class</label><input className="input" readOnly value={form.assetClass} placeholder="From the scheme-bank master" data-testid="field-asset-class" /></div>
                <div className="field full">
                  <label className="field-label">Masked Account Number <span className="muted">(optional)</span> {fromFile("maskedPattern")}</label>
                  <input className={"input tnum" + (errors.maskedPattern ? " invalid" : "")} value={form.maskedPattern} disabled={isView || locked("maskedPattern")} placeholder="Type it exactly as the bank prints it, e.g. XXXXXX4512" data-testid="field-masked"
                    onChange={(e) => { edited("maskedPattern"); set({ maskedPattern: e.target.value.toUpperCase() }); }} />
                  <MaskedCheck pattern={form.maskedPattern} account={form.accountNumber} />
                  {errors.maskedPattern && <span className="field-error">{errors.maskedPattern}</span>}
                  {acctChecks.filter((c) => c.key === "maskedPattern").map((c) => <CheckBadge key={c.key} c={c} />)}
                </div>
              </div>
              {form.processing.bulkUpload && <div style={{ marginTop: 16 }}><Note kind="info">Bulk Upload is ON — Account Number is optional and will be <b>derived from file</b>.</Note></div>}

            </>
          )}

          {/* STEP 3 */}
          {STEPS[step].key === "conn" && (
            <>
              <div className="step-title">Connection Details</div>
              <p className="step-desc">{BANK_MODES[form.downloadMode]?.label} — {form.downloadMode === "email" ? "which emails to pick up and what to do with the rest." : "how to reach the bank, and when to pull."}</p>
              {form.downloadMode === "email" ? (
                <EmailRules form={form} setConn={setConn} errors={errors} isView={isView} A={A} />
              ) : (
                <>
                  <div className="form-grid">
                    <div className="field"><label className="field-label">URL</label><input className={"input" + (errors.url ? " invalid" : "")} value={form.connection.url} disabled={isView} onChange={(e) => setConn({ url: e.target.value })} placeholder="https://portal.bank.com/…" data-testid="field-url" {...A("url", form.connection.url, (v) => setConn({ url: v }))} />{errors.url && <span className="field-error">{errors.url}</span>}</div>
                    <div className="field"><label className="field-label">File Download Path</label><input className="input" value={form.connection.path} disabled={isView} onChange={(e) => setConn({ path: e.target.value })} data-testid="field-path" {...A("path", form.connection.path, (v) => setConn({ path: v }))} /></div>
                    <div className="field"><label className="field-label">Corporate ID</label><input className={"input tnum" + (errors.corporateId ? " invalid" : "")} value={form.connection.corporateId} disabled={isView} onChange={(e) => setConn({ corporateId: e.target.value })} data-testid="field-corp-id" {...A("corporateId", form.connection.corporateId, (v) => setConn({ corporateId: v }))} />{errors.corporateId && <span className="field-error">{errors.corporateId}</span>}</div>
                    <div className="field"><label className="field-label">Login ID</label><input className={"input" + (errors.loginId ? " invalid" : "")} value={form.connection.loginId} disabled={isView} onChange={(e) => setConn({ loginId: e.target.value })} data-testid="field-login" {...A("loginId", form.connection.loginId, (v) => setConn({ loginId: v }))} />{errors.loginId && <span className="field-error">{errors.loginId}</span>}</div>
                    {form.connection.passwordSet && !replacingCred ? (
                      <div className="field full">
                        <Note kind="vault" icon={ShieldCheck}>
                          Password set ✓ — last updated {formatDate(form.connection.credentialUpdatedAt || Date.now())} by {form.connection.credentialUpdatedBy || "Priya"}.
                          {!isView && <> <button className="link" style={{ marginLeft: 8 }} onClick={() => setReplacingCred(true)} data-testid="btn-replace-cred">Replace</button></>}
                        </Note>
                      </div>
                    ) : (
                      <>
                        <div className="field"><label className="field-label">Password</label><PasswordInput value={form.connection._newPassword} onChange={(v) => setConn({ _newPassword: v })} id="field-password" onFocus={() => { if (!form.connection._newPassword) { const pw = mockValue("password"); setConn({ _newPassword: pw, _confirmPassword: pw }); } }} /></div>
                        <div className="field"><label className="field-label">Re-enter Password</label><PasswordInput value={form.connection._confirmPassword} onChange={(v) => setConn({ _confirmPassword: v })} id="field-password-confirm" />
                          {form.connection._confirmPassword && form.connection._confirmPassword === form.connection._newPassword && <span className="field-ok"><Check size={12} /> Passwords match</span>}</div>
                        {errors.password && <span className="field-error full">{errors.password}</span>}
                        <div className="field full"><VaultNote /></div>
                      </>
                    )}
                    {/* Legacy recon_bank_pwd_expiration_setup: portals force a new password every 30 to 90 days. Alerts 15, 7 and 1 day before. */}
                    <div className="field"><label className="field-label">Portal password valid until <span className="muted">(optional)</span></label>
                      <input type="date" className="input" value={form.connection.passwordValidUntil || ""} disabled={isView} onChange={(e) => setConn({ passwordValidUntil: e.target.value })} data-testid="field-pwd-valid" />
                      <span className="muted" style={{ fontSize: 12 }}>Central Setup is alerted 15, 7 and 1 day before, so the pull does not stop when the bank forces a new password.</span></div>
                    {!isView && <ScheduleField value={form.connection.schedule} onChange={(v) => setConn({ schedule: v })} disabled={locked("schedule")} />}
                    {isView && <div className="field full"><label className="field-label">Pull schedule</label><span>{scheduleText(form.connection.schedule)}</span></div>}
                  </div>
                  {!isView && <TestConnection conn={form.connection} mode={form.downloadMode} onResult={(r) => setConn({ tested: { ok: r.ok, at: new Date().toISOString() } })} />}
                </>
              )}
            </>
          )}

          {/* STEP 4 */}
          {STEPS[step].key === "file" && (
            <FileStep form={form} setFile={setFile} markEdited={markEdited} errors={errors} isView={isView} checks={checks} def={def} editable={editable} locked={locked} ownValue={ownValue} onGoSample={() => gotoStep(I.bank)}
              tEnd={tEnd} analysing={analysing} showPreview={showPreview} />
          )}

          {/* STEP 5 — column mapping, transaction types and narration tags, on one screen */}
          {STEPS[step].key === "map" && (
            <MappingStep form={form} isView={isView} statusMap={collections.status_map} tagRules={collections.narration_tags}
              setMapping={(m) => setForm((f) => ({ ...f, mapping: m }))} errors={Object.keys(errors).length ? mapIssues : []} banks={bankChoices.map((b) => b.name)} />
          )}

          {/* STEP 6 */}
          {STEPS[step].key === "proc" && (
            <>
              <div className="step-title">Processing options</div>
              <p className="step-desc">How this bank's file is read and used. Most accounts need no change here.</p>
              <div className="toggle-list">
                <div className="tl-head">This account</div>
                <div className="toggle-row recon-row">
                  <div className="tr-txt"><b>What this account is for</b><span>Money coming in (subscription) or money going out (liability). This decides where its transactions are matched.</span></div>
                  <div className="sw-wrap segmented" data-testid="recon-type">
                    {RECON_TYPES.map((t) => <button key={t} disabled={isView || locked("reconciliationType")} className={form.processing.reconciliationType === t ? "on" : ""} onClick={() => setProc({ reconciliationType: t, liabilityCategory: t === "Liability" ? form.processing.liabilityCategory : "" })}>{t}</button>)}
                  </div>
                </div>
                {form.processing.reconciliationType === "Liability" && (
                  <div className="toggle-sub" data-testid="liability-subtype">
                    <label className="field-label">Liability type (one)</label>
                    <select className={"select" + (errors.liabilityCategory ? " invalid" : "")} style={{ maxWidth: 240 }} disabled={isView} value={form.processing.liabilityCategory} onChange={(e) => setProc({ liabilityCategory: e.target.value })} data-testid="field-bank-liability"><option value="">Select…</option>{LIABILITY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
                    <span className="muted">Payouts from this account are matched against existing {form.processing.liabilityCategory ? form.processing.liabilityCategory.toLowerCase() : "redemption / dividend / switch"} data in Match payments → Liability.</span>
                    {errors.liabilityCategory && <span className="field-error">{errors.liabilityCategory}</span>}
                  </div>
                )}
                {[
                  ["directMatch", "Direct match", "Turn on only for UPI collection accounts. The direct match job then runs on these accounts alone instead of every account, which keeps it fast."],
                  ["incremental", "Bank sends only new rows", "Turn on when each file from this bank holds only the rows since the last file, not the whole day again (legacy is_incremental). Rows already stored are skipped and the start-of-file check is not applied."],
                  ["paSettlement", "Receives aggregator settlements", "Turn on when a payment aggregator settles into this account, so its bank credits can be tied to the aggregator's Credit MIS rows."],
                ].map(procRow)}
                {form.processing.paSettlement && (
                  <div className="toggle-sub" data-testid="pa-settlement">
                    <label className="field-label">Aggregator</label>
                    <select className={"select" + (errors.paCode ? " invalid" : "")} style={{ maxWidth: 240 }} disabled={isView} value={form.processing.paCode || ""} onChange={(e) => setProc({ paCode: e.target.value })} data-testid="field-pa-code"><option value="">Select…</option>{PA_OPTIONS.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}</select>
                    <label className="field-label" style={{ marginTop: 8 }}>Merchant ID</label>
                    <input className={"input" + (errors.merchantId ? " invalid" : "")} style={{ maxWidth: 240 }} disabled={isView} value={form.processing.merchantId || ""} onChange={(e) => setProc({ merchantId: e.target.value.trim() })} placeholder="As the aggregator shows it" data-testid="field-merchant-id" />
                    {(errors.paCode || errors.merchantId) && <span className="field-error">{errors.paCode || errors.merchantId}</span>}
                  </div>
                )}
                <div className="toggle-row" data-testid="priority-row">
                  <div className="tr-txt"><b>Download priority</b><span>Pick High for the 10–15 accounts that matter most. Within the download window (e.g. every 15 min from 7:00 AM to 9:00 PM) high-priority accounts are fetched first, the rest after. {highCount} account{highCount !== 1 ? "s are" : " is"} High today.</span></div>
                  <div className="sw-wrap segmented">{["high", "low"].map((v) => <button key={v} disabled={isView || locked("priority")} className={form.priority === v ? "on" : ""} onClick={() => set({ priority: v })} data-testid={"priority-" + v}>{v === "high" ? "High" : "Low"}</button>)}</div>
                </div>
                {[
                  ["isActive", "Active", "Use this setup as soon as a teammate approves it. Off keeps it saved but not in use."],
                ].map(procRow)}
              </div>
            </>
          )}

          {/* STEP 7 */}
          {STEPS[step].key === "review" && (
            <ReviewSummary form={form} onEdit={gotoStep} isManual={isManual} val={reviewVal} checks={[...acctChecks, ...checks]} fbState={fbState} manual={manual} def={def} dualCount={dualFields.length} sameAccount={sameAccount} />
          )}
        </div>

        {!isView && (
          <div className="wiz-foot" data-testid="wizard-footer">
            <button className="btn btn-outline" onClick={back} disabled={step === 0} data-testid="btn-back"><ArrowLeft size={15} /> Back</button>
            <div className="spacer" />
            <button className="btn btn-ghost" onClick={() => setConfirmReset(true)} data-testid="btn-reset"><RotateCcw size={15} /> Reset</button>
            <button className="btn btn-outline" onClick={doSaveDraft} data-testid="btn-save-draft"><Save size={15} /> Save as Draft</button>
            {STEPS[step].key !== "review"
              ? <button className="btn btn-primary" onClick={next} data-testid="btn-next">Next <ArrowRight size={15} /></button>
              : <button className="btn btn-success" onClick={askSubmit} disabled={hasIssues} data-testid="btn-submit-approval"><Send size={15} /> Send for approval</button>}
          </div>
        )}
        {isView && (
          <div className="wiz-foot"><button className="btn btn-outline" onClick={() => nav("/bank-setup")}><ArrowLeft size={15} /> Back to list</button></div>
        )}
      </div>

      {confirmReset && (
        <ConfirmModal id="reset-modal" title="Reset configuration?" danger confirmLabel="Reset"
          message="Are you sure you want to reset? All unsaved changes will be discarded and the last saved state restored."
          onConfirm={doReset} onClose={() => setConfirmReset(false)} />
      )}
      {submitShow && <SubmitDialog onCancel={() => setSubmitShow(false)} onConfirm={() => doSubmitConfirmed([])} />}
      {dualOpen && <DualEntryModal fields={dualFields} onCancel={() => setDualOpen(false)} onConfirm={(keys) => doSubmitConfirmed(keys)} />}
      {fallbackPop && <FallbackPopup modeLabel={BANK_MODES[form.downloadMode]?.label} account={`${form.bankName} ${maskAccount(form.accountNumber)}`}
        onPlan={() => { set({ fallbackAsked: true, fallbackPlanned: true }); setFallbackPop(false); setTimeout(() => next(true), 0); }}
        onLater={() => { set({ fallbackAsked: true, fallbackPlanned: false }); setFallbackPop(false); setTimeout(() => next(true), 0); }}
        onClose={() => setFallbackPop(false)} />}
    </div>
  );
}

function SubmitDialog({ onCancel, onConfirm }) {
  return (
    <Modal id="submit-modal" title="Send for approval?" onClose={onCancel}
      footer={<>
        <button className="btn btn-ghost" onClick={onCancel} data-testid="submit-modal-cancel">Cancel</button>
        <button className="btn btn-primary" onClick={onConfirm} data-testid="submit-modal-ok"><Send size={15} /> Send</button>
      </>}>
      <p>A teammate checks this setup. Once approved it is used from the next file received. Files already loaded are not read again.</p>
    </Modal>
  );
}

function Section({ title, editStep, onEdit, invalid, warnMsgs, children }) {
  return (
    <div className={"rev-section" + (invalid ? " invalid" : "")} data-testid={"rev-section-" + editStep}>
      <div className="rs-head">
        {invalid && <AlertTriangle size={14} style={{ color: "hsl(38 92% 45%)" }} />}
        <h4>{title}</h4>
        <button className="link" onClick={() => onEdit(editStep)} data-testid={"edit-step-" + editStep}><Pencil size={12} style={{ verticalAlign: -1 }} /> Edit</button>
      </div>
      <div className="rs-body">
        <div className="kv-grid">{children}</div>
        {invalid && (warnMsgs || []).map((m, i) => <div className="rev-inline-warn" key={i}><AlertTriangle size={13} /> {m}</div>)}
      </div>
    </div>
  );
}

/**
 * Review colour rule (1 Dec), the same on every setup review:
 * - ink (black): a value as entered;  - accent bar + "Critical": a field that decides how the file or the money is read;
 * - green: a check that passed;  - amber: something to fix or decide before sending;  - red: blocked, cannot be sent.
 * No other colour carries meaning. Switches that are off and optional fields left empty are not shown.
 */
const CRITICAL = ["Mode", "Account Number", "File Type", "Separator", "Start Row", "Start Column", "Columns mapped", "Transaction types", "Reconciliation Type", "Direct Match"];
function KV({ k, v, testid, optional }) {
  if (optional && !v && v !== 0) return null;
  const crit = CRITICAL.includes(k);
  return (
    <div className={"kv" + (crit ? " critical" : "")} data-testid={testid || ("kv-" + k.toLowerCase().replace(/\s+/g, "-"))}>
      <span className="kv-k">{k}{crit && <em className="kv-crit">Critical</em>}</span>
      <span className="kv-v">{v || v === 0 ? v : "—"}</span>
    </div>
  );
}

function Stat({ on }) {
  return <span className={"chip-stat " + (on ? "on" : "off")}>{on ? <><Check size={11} /> On</> : "Off"}</span>;
}

function ReviewSummary({ form, onEdit, isManual, val, checks, fbState, manual, def, dualCount, sameAccount }) {
  const fc = form.fileConfig;
  const p = form.processing;
  const c = form.connection;
  const B = I.bank, C = I.conn, F = I.file;
  const fieldStep = { schedule: C, downloadMode: I.mode, sample: B, multi: B, mm_bankName: B, mm_accountNumber: B, mm_maskedPattern: B, mm_fileType: F, mm_separator: F, mm_startRow: F, mm_startColumn: F, bankName: B, accountNumber: B, maskedPattern: B, subjectPattern: C, sender: C, receiver: C, zipPassword: C, url: C, corporateId: C, loginId: C, password: C, fileType: F, separator: F, startRow: F, startColumn: F, uploadPath: F, fileNamePattern: F, liabilityCategory: I.proc };
  const issues = Object.entries(val.e).map(([field, msg]) => ({ field, msg, step: field.startsWith("map_") ? I.map : fieldStep[field] ?? I.mode }));
  const hasIssues = issues.length > 0;
  const msgsFor = (step) => issues.filter((i) => i.step === step).map((i) => i.msg);
  const acct = form.accountNumber ? maskAccount(form.accountNumber) : "—";
  const std = isStandard(fc.fileType);
  return (
    <div data-testid="review-summary">
      <div className="step-title">Review &amp; Submit</div>
      <p className="step-desc">Setup summary. Use Edit to jump back to a step.</p>
      <div className="review-single">
        <div className="rev-strip" data-testid="review-strip">
          <div className="rs-item"><span className="rs-k">Bank</span><span className="rs-v">{form.bankName || "—"}</span></div>
          <div className="rs-item"><span className="rs-k">Account</span><span className="rs-v tnum">{form.processing.bulkUpload && !form.accountNumber ? "From file (bulk)" : acct}</span></div>
          <div className="rs-item"><span className="rs-k">File type</span><span className="rs-v">{fc.fileType || "—"}</span></div>
          <span className={"chip-stat rs-badge " + (hasIssues ? "missing" : "ready")} data-testid="review-status-badge">
            {hasIssues ? <><AlertTriangle size={12} /> Missing fields</> : <><ShieldCheck size={12} /> Ready to Submit</>}
          </span>
        </div>

        {hasIssues && (
          <div className="rev-issues" data-testid="review-issues">
            <div className="ri-title"><AlertTriangle size={15} /> Resolve {issues.length} issue{issues.length > 1 ? "s" : ""} before submitting</div>
            <ul>
              {issues.map((i) => (
                <li key={i.field}><AlertTriangle size={12} /> {i.msg} <button className="link" onClick={() => onEdit(i.step)} data-testid={"issue-edit-" + i.field}>Edit step</button></li>
              ))}
            </ul>
          </div>
        )}

        <CopiedNote from={form.copiedFrom} />
        <ChangesCard base={form.baseline} cur={form} />
        <div className="sc-review" data-testid="review-checks">
          <h4>Checked against the sample{form.fileConfig.sampleFileName ? ` (${form.fileConfig.sampleFileName})` : ""}</h4>
          {checks.length === 0 && <p className="muted">No sample yet.</p>}
          {checks.map((c) => <CheckBadge key={c.key} c={c} compact bankName={form.bankName} />)}
          {def && <div className="sc-badge match"><span className="sc-line"><Check size={13} /><b>{form.bankName} default</b> Version {def.version}, set by {def.updatedBy}. File type, separator, start row and start column come from it.</span></div>}
          {dualCount > 0 && <div className="sc-badge unverified"><span className="sc-line"><Pencil size={13} />{dualCount} field{dualCount > 1 ? "s" : ""} showed a warning earlier. You will type {dualCount > 1 ? "them" : "it"} again when you send.</span></div>}
        </div>
        {/* The manual-fallback notice lives here (3 Dec): by now the account is known, so it can say whether the Manual (SFTP) setup exists. */}
        <FallbackPanel compact state={fbState} manual={manual} modeLabel={BANK_MODES[form.downloadMode]?.label} />
        {sameAccount.length > 0 && <p className="muted" style={{ fontSize: 12.5, margin: "8px 0 0" }} data-testid="review-formats">This account has {sameAccount.length} other setup{sameAccount.length > 1 ? "s" : ""}. Each incoming file is read with the setup whose layout it matches. For information only.</p>}
        {(form.remarks || []).length > 0 && <div className="rev-issues" style={{ borderColor: "rgba(57,208,255,.35)" }}><div className="ri-title">Authoriser remarks</div><ul>{form.remarks.map((r, i) => <li key={i}><b>{r.by}</b>: {r.text}</li>)}</ul></div>}

        <div className="rev-legend" data-testid="review-legend"><span><i className="crit" />Critical: decides how the file or money is read</span><span><i className="ok" />Checked and agrees</span><span><i className="warn" />Fix or decide before sending</span><span><i className="bad" />Blocked</span><span className="muted">Switches that are off are not listed.</span></div>
        <Section title="Processing mode & connection" editStep={isManual ? I.mode : C} onEdit={onEdit} invalid={!!val.es[C] || !!val.es[I.mode]} warnMsgs={[...msgsFor(I.mode), ...msgsFor(C)]}>
          <KV k="Mode" v={BANK_MODES[form.downloadMode]?.label} />
          {form.downloadMode === "email" && (<><KV k="Sender" v={c.sender} /><KV k="Receiver" v={c.receiver} /><KV k="Subject pattern" v={c.subjectPattern} /><KV k="Attachment name" v={c.attachmentPattern || "Any name"} /><KV k="Accepted attachments" v={attachmentTypesFor(fc.fileType, c.zipOption).join(" ") || "—"} /><KV k="Not matching" v="Rejected and logged for review" /></>)}
          {["auto", "api"].includes(form.downloadMode) && (<><KV k="URL" v={c.url} /><KV k="Corporate ID" v={c.corporateId} optional /><KV k="Login ID" v={c.loginId} /><KV k="Credential" v={c.passwordSet || c._newPassword ? "Set ✓ (vault)" : "Not set"} /><KV k="Schedule" v={scheduleText(c.schedule)} /><KV k="Connection test" v={c.tested ? (c.tested.ok ? "Passed ✓" : "Failed") : "Not run"} /></>)}
        </Section>

        <Section title="Bank Information" editStep={B} onEdit={onEdit} invalid={!!val.es[B]} warnMsgs={msgsFor(B)}>
          <KV k="Bank Name" v={form.bankName} />
          <KV k="Account Number" v={form.accountNumber ? acct : null} />
          <KV k="Scheme / Collection" v={form.schemeOrCollection} />
          <KV k="Sub-fund" v={subFundOf(form.schemeName)} />
          <KV k="Asset Class" v={form.assetClass} />
          <KV k="Masked pattern" v={form.maskedPattern} optional />
        </Section>

        <Section title="File Configuration" editStep={F} onEdit={onEdit} invalid={!!val.es[F]} warnMsgs={msgsFor(F)}>
          <KV k="Sample File" v={<><FileText size={14} style={{ color: "hsl(var(--muted))" }} /> {fc.sampleFileName || "—"}</>} />
          <KV k="File Type" v={fc.fileType} />
          {!std && <KV k="Separator" v={isDelimited(fc.fileType) ? sepLabel(fc.separator) : "n/a"} />}
          {!std && <KV k="Start Row" v={fc.startRow} />}
          {!std && <KV k="Start Column" v={fc.startColumn} />}
          <KV k="File Upload Path" v={fc.uploadPath} optional />
          <KV k="File name pattern" v={fc.fileNamePattern} optional />
          <KV k="End of transactions" v="Found by the system; the note after them is skipped" />
        </Section>

        <Section title="Mapping" editStep={I.map} onEdit={onEdit} invalid={!!val.es[I.map]} warnMsgs={msgsFor(I.map)}>
          {std ? <KV k="Columns mapped" v="Standard format, nothing to map" /> : <>
            <KV k="Columns mapped" v={(form.mapping?.fields || []).filter((f) => f.status === "mapped").map((f) => `${f.systemField} ← ${f.mappedColumn}`).join(", ") || null} />
            <KV k="Incremental flags" v={(form.mapping?.fields || []).filter((f) => f.incremental && f.status === "mapped").map((f) => f.systemField).join(" + ") || null} />
            <KV k="Transaction types" v={Object.keys(form.mapping?.types || {}).length ? Object.entries(form.mapping.types).map(([k, v]) => `${k} → ${v || "?"}`).join(", ") : "Separate credit and debit columns"} />
          </>}
          <KV k="New transaction type values" v={(form.mapping?.newTypes || []).map((r) => `${r.source} → ${r.system}`).join(", ")} optional />
          <KV k="New or changed narration tags" v={(form.mapping?.tags || []).map((r) => `“${r.pattern}” → ${r.tag}${r.editOf ? " (changed)" : ""}`).join(", ")} optional />
        </Section>

        <Section title="Processing Options" editStep={I.proc} onEdit={onEdit} invalid={!!val.es[I.proc]} warnMsgs={msgsFor(I.proc)}>
          {/* Only switches that are on are listed; a switch that is off is not shown (1 Dec). */}
          <KV k="Reconciliation Type" v={`${p.reconciliationType}${p.liabilityCategory ? ` · ${p.liabilityCategory}` : ""}`} />
          {p.directMatch && <KV k="Direct Match" v={<Stat on />} />}
          <KV k="Download priority" v={form.priority === "high" ? "High" : "Normal"} />
          <KV k="Active" v={p.isActive ? "Yes, once approved" : "No, saved but not used"} />
        </Section>
      </div>
    </div>
  );
}

const testRegex = (pat) => { try { new RegExp(pat); return true; } catch (e) { return false; } };

/** PRD — masked account number pattern; shows whether it lines up with the selected account. */
function MaskedCheck({ pattern, account }) {
  if (!pattern) return <span className="muted" style={{ fontSize: 12 }}>Use when the statement prints the account partly hidden. Files carrying this value are linked to this account.</span>;
  const digits = (pattern.match(/\d+$/) || [""])[0];
  if (!account || !digits) return null;
  const ok = account.endsWith(digits) && pattern.length === account.length;
  return <span className={ok ? "field-ok" : "field-warn"} data-testid="masked-check">{ok ? <><Check size={12} /> Matches account ending {digits}</> : <><AlertTriangle size={12} /> Does not line up with the selected account ({maskAccount(account)}, {account.length} digits)</>}</span>;
}

/** R6 — email as a governed backup channel: which mails are picked up, what is accepted, what happens to the rest. */
function EmailRules({ form, setConn, errors, isView, A }) {
  const c = form.connection;
  const types = attachmentTypesFor(form.fileConfig.fileType, c.zipOption);
  return (
    <>
      <Note kind="info" icon={Mail}>Email is a backup channel. The file a bank emails is often laid out differently from its portal/API file, so the same account can have a separate email setup with its own file settings.</Note>
      <div className="form-grid" style={{ marginTop: 14 }}>
        <div className="field"><label className="field-label">Sender Email</label><input className={"input" + (errors.sender ? " invalid" : "")} value={c.sender} disabled={isView} onChange={(e) => setConn({ sender: e.target.value })} placeholder="statements@bank.com" data-testid="field-sender" {...A("sender", c.sender, (v) => setConn({ sender: v }))} />{errors.sender && <span className="field-error">{errors.sender}</span>}</div>
        <div className="field"><label className="field-label">Receiver Email <span className="muted">(CAMS mailbox)</span></label><input className={"input" + (errors.receiver ? " invalid" : "")} value={c.receiver} disabled={isView} onChange={(e) => setConn({ receiver: e.target.value })} placeholder={"recon.ops" + CAMS_DOMAIN} data-testid="field-receiver" {...A("receiver", c.receiver, (v) => setConn({ receiver: v }))} />{errors.receiver && <span className="field-error">{errors.receiver}</span>}</div>
        <div className="field full">
          <label className="field-label">Email Subject Pattern <span className="muted">— use % for the part that changes daily (date, serial no.)</span></label>
          <input className={"input" + (errors.subjectPattern ? " invalid" : "")} value={c.subjectPattern} disabled={isView} onChange={(e) => setConn({ subjectPattern: e.target.value })} placeholder="HDFC Bank Account Statement 4512%" data-testid="field-subject" {...A("subjectPattern", c.subjectPattern, (v) => setConn({ subjectPattern: v }))} />
          {errors.subjectPattern && <span className="field-error">{errors.subjectPattern}</span>}
          <PatternTester pattern={c.subjectPattern} kind="like" names={exampleSubjects(form.bankName || "Bank", form.accountNumber || "0000")} label="Recent subjects from this sender" />
        </div>
        <div className="field"><label className="field-label">Attachment file name pattern <span className="muted">(optional)</span></label><input className="input tnum" value={c.attachmentPattern} disabled={isView} onChange={(e) => setConn({ attachmentPattern: e.target.value })} placeholder="Leave blank to accept any name" data-testid="field-attach-pattern" /></div>
        <div className="field"><label className="field-label">Attachment is ZIP?</label><select className="select" value={c.zipOption} disabled={isView} onChange={(e) => setConn({ zipOption: e.target.value })} data-testid="field-bank-zip"><option value="none">No ZIP</option><option value="zip">ZIP without password</option><option value="zippw">ZIP with password</option></select></div>
        {c.zipOption === "zippw" && <div className="field"><label className="field-label">ZIP Password</label>{c.zipPasswordSet && !c._zipPassword ? <span className="field-ok"><ShieldCheck size={12} /> Set in vault</span> : <PasswordInput value={c._zipPassword} onChange={(v) => setConn({ _zipPassword: v })} id="field-bank-zip-password" onFocus={() => { if (!c._zipPassword) setConn({ _zipPassword: mockValue("password") }); }} />}{errors.zipPassword && <span className="field-error">{errors.zipPassword}</span>}</div>}
        <div className="field full">
          <label className="field-label">Accepted attachment types <span className="muted">— from the File Type in the next step</span></label>
          <div className="chip-row">{types.length ? types.map((t) => <span key={t} className="chip chip-previous tnum">{t}</span>) : <span className="muted">Pick a File Type in File Configuration</span>}</div>
        </div>
      </div>
      <div className="email-rules" data-testid="email-rules">
        <b>What happens to each email</b>
        <div><Check size={13} /> Sender, receiver and subject match, attachment type allowed → file is validated and loaded.</div>
        <div><X size={13} /> Anything else → <b>rejected and logged</b> with the reason in Bank files → Email intake, where it can be assigned or reprocessed.</div>
      </div>
      {!isView && <div style={{ marginTop: 12 }}><VaultNote /></div>}
    </>
  );
}

/** File layout: the bank's default values (read-only unless opened for this person), each checked against the sample. */
function FileStep({ form, setFile, markEdited, errors, isView, analysing, showPreview, tEnd, checks, def, editable, locked, ownValue, onGoSample }) {
  const fc = form.fileConfig;
  const std = isStandard(fc.fileType);
  const sample = detectFor(fc.sampleFileName);
  const preview = buildPreview(fc.sampleFileName);
  const bank = BANKS.find((b) => b.name === form.bankName);
  const check = (k) => { const c = (checks || []).find((x) => x.key === k); return c && fc.sampleFileName && !analysing ? <CheckBadge c={c} locked={!editable(k)} bankName={form.bankName} /> : null; };
  const edit = (k, v) => { setFile({ [k]: v }); markEdited(k); ownValue(k); };
  return (
    <>
      <div className="step-title">File Configuration</div>
      <p className="step-desc">{def ? <>These come from the <b>{form.bankName}</b> default set up by the super admin, so you don't enter them. Each is checked against your sample. {(def.editableFields || []).some(editable) ? "The super admin has opened some of them for you to change." : ""}</> : "Enter the file settings. Each is checked against your sample."}</p>
      {!fc.sampleFileName && <Note kind="warn">No sample statement yet. <button className="link" onClick={onGoSample}>Add it in Sample &amp; Bank</button> so these can be checked.</Note>}
      {sample?.mismatch && showPreview && <div style={{ marginTop: 14 }}><Note kind="warn">The file's name and its content disagree about what kind of file it is. Open it and check before you go on.</Note></div>}

      {!analysing && (
        <div className="form-grid" style={{ marginTop: 18 }}>
          <div className="field-wrap">
            <DefaultValue label="File Type" value={fc.fileType} def={def} editable={editable("fileType")}>
              <div className="field">
                <label className="field-label">File Type</label>
                <select className={"select" + (errors.fileType ? " invalid" : "")} value={fc.fileType} disabled={isView} data-testid="field-file-type" onChange={(e) => edit("fileType", e.target.value)}>
                  <option value="">Select format…</option>
                  <optgroup label="Bank standard formats — no column mapping needed">{Object.entries(STANDARD_FORMATS).map(([k, d]) => <option key={k} value={k}>{k} — {d.split(" — ")[1]}</option>)}</optgroup>
                  <optgroup label="Custom file — needs column mapping">{FILE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>
                </select>
                {errors.fileType && <span className="field-error">{errors.fileType}</span>}
              </div>
            </DefaultValue>
            {check("fileType")}
          </div>
          {!std && isDelimited(fc.fileType) && (
            <div className="field-wrap">
              <DefaultValue label="File Separator" value={sepLabel(fc.separator)} def={def} editable={editable("separator")}>
                <div className="field">
                  <label className="field-label">File Separator</label>
                  <select className={"select" + (errors.separator ? " invalid" : "")} value={fc.separator} disabled={isView} data-testid="field-separator" onChange={(e) => edit("separator", e.target.value)}>
                    <option value="">Select…</option>{SEPARATORS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}
                  </select>
                  {errors.separator && <span className="field-error">{errors.separator}</span>}
                </div>
              </DefaultValue>
              {check("separator")}
            </div>
          )}
          {!std && <>
            <div className="field-wrap">
              <DefaultValue label="File Start Row" value={fc.startRow} def={def} editable={editable("startRow")}>
                <div className="field"><label className="field-label">File Start Row</label><input className={"input tnum" + (errors.startRow ? " invalid" : "")} value={fc.startRow} disabled={isView} data-testid="field-startrow" onChange={(e) => edit("startRow", e.target.value)} />{errors.startRow && <span className="field-error">{errors.startRow}</span>}</div>
              </DefaultValue>
              {check("startRow")}
            </div>
            <div className="field-wrap">
              <DefaultValue label="File Start Column" value={fc.startColumn} def={def} editable={editable("startColumn")}>
                <div className="field"><label className="field-label">File Start Column</label><input className={"input tnum" + (errors.startColumn ? " invalid" : "")} value={fc.startColumn} disabled={isView} data-testid="field-startcol" onChange={(e) => edit("startColumn", e.target.value)} />{errors.startColumn && <span className="field-error">{errors.startColumn}</span>}</div>
              </DefaultValue>
              {check("startColumn")}
            </div>
            <div className="field full">
              <div className="t-end" data-testid="transactions-end"><Wand2 size={14} aria-hidden="true" />
                <span><b>End of the transactions: found by the system</b>{tEnd ? <>The last transaction in your sample is on row <span className="tnum">{tEnd.lastRow}</span>. {tEnd.note ? <>The note after it (“{tEnd.note}”) is skipped.</> : "Nothing follows it."} Every file is read this way, so there is no footer row to set.</> : "Every file is read up to the last transaction; the note after it is skipped."}</span>
              </div>
            </div>
          </>}
        </div>
      )}

      {std && !analysing && (
        <div className="std-box" data-testid="standard-format">
          <Note kind="info" icon={ShieldCheck}><b>{fc.fileType}</b> is a bank standard format. A pre-built parser reads the transaction tags (date, credit/debit mark, amount, reference, narration), so start row, start column and column mapping are not needed.</Note>
          {sample?.parsed && <table className="tc-rows" style={{ marginTop: 10 }}><thead><tr>{sample.parsed[0].map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{sample.parsed.slice(1).map((r, i) => <tr key={i}>{r.map((x, j) => <td key={j} className="tnum">{x}</td>)}</tr>)}</tbody></table>}
        </div>
      )}
      {!std && showPreview && !analysing && preview && (
        <PreviewTable {...preview} maxRows={40} caption={fc.startRow ? "Your sample. The highlighted row is the start row" : "Your sample"} startColumn={parseInt(fc.startColumn, 10) || 1} headerIdx={(parseInt(fc.startRow, 10) || 0) - 1}
          onPickRow={isView || !editable("startRow") ? undefined : (i) => edit("startRow", String(i + 1))} />
      )}

      <div className="section-title">Where the file is saved (SFTP)</div>
      <CopiedNote from={form.sftpFrom} />
      <div className="form-grid">
        <div className="field full"><Note kind="info">SFTP is set up once per AMC, so path, user name and password are parked here (display only) and will move to a central table once the client's SFTP / GCS approach is known.</Note></div>
        <div className="field"><label className="field-label">File Upload Path <span className="muted">(per AMC)</span></label><input className="input" value={fc.uploadPath || "/sftp/<amc>/inbound/"} readOnly disabled data-testid="field-upload-path" /></div>
        <div className="field"><label className="field-label">File Upload Username</label><input className="input" value={fc.uploadUser || "held centrally"} readOnly disabled data-testid="field-upload-user" /></div>
        <div className="field"><label className="field-label">File Upload Password</label><input className="input" value="••••••••" readOnly disabled /></div>
        <div className="field">
          <label className="field-label">File name pattern <span className="muted">(which files in this folder belong to this setup)</span></label>
          <input className={"input tnum" + (errors.fileNamePattern ? " invalid" : "")} value={fc.fileNamePattern} disabled={isView || locked("fileNamePattern")} placeholder={`${bank?.code || "SBIN"}_${(form.accountNumber || "3313").slice(-4)}_\\d{8}\\.${extFor(fc.fileType)}`} onChange={(e) => setFile({ fileNamePattern: e.target.value })} data-testid="field-file-name-pattern" />
          {errors.fileNamePattern && <span className="field-error">{errors.fileNamePattern}</span>}
        </div>
        <div className="field full">
          <PatternTester pattern={fc.fileNamePattern} names={exampleFileNames(bank?.code || "BANK", form.accountNumber || "0000", extFor(fc.fileType))} label="Files seen in this folder" />
          <span className="muted" style={{ fontSize: 12 }}>\d{8} = the 8-digit date. Files that match no setup are not loaded; they are logged for review.</span>
        </div>
      </div>
    </>
  );
}

