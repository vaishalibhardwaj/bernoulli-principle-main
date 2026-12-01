import { useStore } from "@/state/store";
import { hasCap } from "@/lib/access";
import { inScope, amcOfAccount } from "@/lib/org";
import { PLAIN_EXCEPTION } from "@/lib/plain";
import { inr, inrShort } from "@/features/ops/ui";
import { maskAccount } from "@/lib/format";
import { delayedInterest } from "@/mock/opsSeed";
import { BANK_HEAD, BANK_ROWS } from "@/features/setup/StartPreview";
import { useMatchActions } from "@/features/match/matchActions";
import { AREAS, templatesFrom, tasksFor } from "@/features/today/todayTasks";
import { defaultDiff, withDefaults, showValue } from "@/lib/bankDefaults";

/**
 * Everything waiting for a checker, from every screen, in one list.
 * Simple items can be approved inline; ones that need a diff/impact review link to their screen.
 */
export function useApprovals() {
  const { collections: c, perms, act, approve, reject, currentUser, personaUser, amcUser, upsert, addAudit } = useStore();
  const { setStatus } = useMatchActions();
  const items = [];
  const mine = (owner) => owner && (owner === currentUser || owner.split(" ")[0] === currentUser);
  // Checkers see only the AMC they work on; bank and Credit MIS setups belong to their account's AMC.
  // Items without an AMC (column mappings, status mappings, access, day close) are shared by every AMC.
  // Each item goes to every other eligible member of the team, never to the person who created it (checked on login ID, then name).
  const own = (it) => (it.ownerId ? it.ownerId === personaUser.id : mine(it.owner));
  const add = (screen, it) => { if (hasCap(perms, screen, "approve") && inScope(amcUser, it.amc) && !own(it)) items.push({ screen, own: false, ...it }); };

  // Fund release first (it gates unit allotment); day close last (it signs off everything else)
  (c.dayclose || []).filter((d) => d.status === "pending").forEach((d) => add("ingestion", {
    id: d.id, kind: "Day close", sample: { facts: [["Items carried to tomorrow", String(d.carried ?? 0)], ["Note from the maker", d.note || "None"]] }, title: "Sign off today's reconciliation", detail: `${d.carried} item${d.carried !== 1 ? "s" : ""} carried forward · notes: ${d.note || "—"}`, owner: d.submittedBy, priority: 9,
    approve: () => act({ screen: "ingestion", cap: "approve", kind: "dayclose", id: d.id, target: { owner: d.submittedBy }, patch: { status: "closed", closedBy: currentUser, closedAt: new Date().toISOString() }, audit: { entityLabel: "Day close", action: "Sign off day", from: "Pending", to: "Closed" } }),
    reject: () => act({ screen: "ingestion", cap: "approve", kind: "dayclose", id: d.id, target: { owner: d.submittedBy }, patch: { status: "open" }, audit: { entityLabel: "Day close", action: "Return day close", from: "Pending", to: "Open" } }),
  }));
  (c.releases || []).filter((r) => r.status === "pending").forEach((r) => add("release", {
    id: r.id, kind: "Fund release", title: `Release ${inrShort(r.amount)} to Transaction Posting`, detail: `${r.count.toLocaleString("en-IN")} realised payments · ${r.ref} · cut-off 3:00 PM`, owner: r.preparedBy, priority: 1, urgent: true,
    approve: () => act({ screen: "release", cap: "approve", kind: "releases", id: r.id, target: { owner: r.preparedBy }, patch: { status: "released", approvedBy: currentUser, releasedAt: new Date().toISOString() }, audit: { entityLabel: r.ref, action: "Release funds to Posting", from: "Pending", to: "Released", comment: inr(r.amount) } }),
    reject: () => act({ screen: "release", cap: "approve", kind: "releases", id: r.id, target: { owner: r.preparedBy }, patch: { status: "not_started" }, audit: { entityLabel: r.ref, action: "Return release batch", from: "Pending", to: "Not prepared" } }),
  }));
  (c.refunds || []).filter((r) => r.status === "pending").forEach((r) => {
    const int = delayedInterest(r.amount, r.ageDays);
    add("refunds", {
      id: r.id, amc: r.amc, kind: "Refund", title: `Refund ${inr(r.amount + int)} to ${r.investor}`, detail: `${r.reason} · ${r.bankAcct} · ${r.verified ? "account verified ✓" : "account NOT verified"}${int ? ` · incl. ${inr(int)} delayed interest` : ""}`, owner: r.owner, priority: 2, urgent: r.ageDays >= 4,
      approve: () => act({ screen: "refunds", cap: "approve", kind: "refunds", id: r.id, target: r, patch: { status: "approved", approvedBy: currentUser }, audit: { entityLabel: `${r.ref} · ${r.investor}`, action: "Approve refund", from: "Pending", to: "Approved", comment: inr(r.amount + int) } }),
      reject: () => act({ screen: "refunds", cap: "approve", kind: "refunds", id: r.id, target: r, patch: { status: "draft" }, audit: { entityLabel: `${r.ref} · ${r.investor}`, action: "Return refund", from: "Pending", to: "Draft" } }),
    });
  });
  (c.matches || []).filter((m) => m.status === "pending").forEach((m) => add("match", {
    id: m.id, amc: (c.credits || []).find((x) => x.id === m.credits[0])?.amc, kind: "Manual match", title: `Confirm ${m.type} match of ${inr(m.amount)}`, detail: `${m.source === "ai" ? `Suggested by the system (${Math.round(m.confidence * 100)}%), accepted` : "Matched by hand"} by ${m.owner}`, owner: m.owner, priority: 3,
    approve: () => { const r = act({ screen: "match", cap: "approve", kind: "matches", id: m.id, target: m, patch: { status: "confirmed", decidedBy: currentUser }, audit: { entityLabel: `${m.type} match ${inr(m.amount)}`, action: "Approve match", from: "Pending checker", to: "Matched" } }); if (r.ok) { setStatus(m.credits, "credits", "matched"); setStatus(m.purchases, "purchases", "matched"); } return r; },
    reject: () => { const r = act({ screen: "match", cap: "approve", kind: "matches", id: m.id, target: m, patch: { status: "rejected", decidedBy: currentUser }, audit: { entityLabel: `${m.type} match ${inr(m.amount)}`, action: "Reject match", from: "Pending checker", to: "Rejected" } }); if (r.ok) { setStatus(m.credits, "credits", "open"); setStatus(m.purchases, "purchases", "open"); } return r; },
  }));
  (c.exceptions || []).filter((e) => e.status === "pending_approval").forEach((e) => {
    const owner = e.closedBy || e.owner;
    add("exceptions", {
      id: e.id, amc: e.amc, kind: "Case closure", title: `Close ${e.ref}: ${PLAIN_EXCEPTION[e.type] || e.type}`, detail: `${e.investor} · ${e.amount ? inr(e.amount) : e.bankName} · reason: ${e.rootCause || "—"}`, owner, priority: 4,
      approve: () => act({ screen: "exceptions", cap: "approve", kind: "exceptions", id: e.id, target: { ...e, owner }, patch: { status: "closed" }, audit: { entityLabel: `${e.ref} · ${e.type}`, action: "Approve closure", from: "Closure pending checker", to: "Closed" } }),
      reject: () => act({ screen: "exceptions", cap: "approve", kind: "exceptions", id: e.id, target: { ...e, owner }, patch: { status: "in_progress" }, audit: { entityLabel: `${e.ref} · ${e.type}`, action: "Reopen case", from: "Closure pending checker", to: "In progress" } }),
    });
  });
  (c.documents || []).filter((d) => d.status === "pending_checker").forEach((d) => add("extraction", {
    id: d.id, kind: "Document", title: `Approve values read from ${d.name}`, detail: `${d.docType} · high value (≥ ₹1 Cr) · checked by ${d.owner}`, owner: d.owner, priority: 5,
    approve: () => act({ screen: "extraction", cap: "approve", kind: "documents", id: d.id, patch: { status: "approved" }, audit: { entityLabel: d.name, action: "Approve extraction", from: "Awaiting checker", to: "Loaded" } }),
    reject: () => act({ screen: "extraction", cap: "approve", kind: "documents", id: d.id, patch: { status: "needs_review" }, audit: { entityLabel: d.name, action: "Return extraction", from: "Awaiting checker", to: "Needs review" } }),
  }));
  // Recon Ops maker-checker: a file put in by hand, or an account marked "no transactions today", is checked by a teammate.
  (c.ops_checks || []).filter((o) => o.status === "pending").forEach((o) => {
    const upload = o.type === "hand_upload";
    const label = `${o.bankName} ·${o.acct}`;
    const done = (status, action, to) => act({ screen: "ingestion", cap: "approve", kind: "ops_checks", id: o.id, target: { owner: o.owner }, patch: { status, checkedBy: currentUser, checkedAt: new Date().toISOString() }, audit: { entityLabel: label, action, from: "Waiting for check", to } });
    add("ingestion", {
      id: o.id, amc: o.amc, owner: o.owner, ownerId: o.ownerId, priority: 2, when: o.at,
      kind: upload ? "File uploaded by hand" : "No transactions today",
      title: upload ? `Check the ${label} statement uploaded by hand` : `Confirm ${label} had no transactions today`,
      detail: upload ? "This file did not come in the usual way. A teammate uploaded it by hand. Check it is the right file for this account and date." : "No statement will be loaded for this account today. Its closing balance stays the same as yesterday.",
      sample: upload ? { facts: [["Bank account", label], ["File", o.fileName], ["Why by hand", o.reason], ["Rows in the file", (o.rows || 0).toLocaleString("en-IN")], ["Credits", `${(o.credits || 0).toLocaleString("en-IN")} · ${inrShort(o.creditAmount || 0)}`]], head: BANK_HEAD, rows: BANK_ROWS, note: "First 5 rows of the file, as uploaded." }
        : { facts: [["Bank account", label], ["Marked as", "No transactions today"], ["Why", o.reason], ["What changes", "No file is expected today. The account stops showing as late."]] },
      approve: () => done("approved", upload ? "Approve hand upload" : "Approve no transactions", "Approved"),
      reject: () => done("returned", upload ? "Return hand upload" : "Return no transactions", "Sent back"),
    });
  });
  (c.files || []).filter((f) => f.status === "drift_pending").forEach((f) => add("ingestion", {
    id: f.id, kind: "Bank file layout", sample: f.drift ? { facts: [["Bank account", `${f.bankName} ·${f.accountNumber.slice(-4)}`], ["What changed", f.drift.summary], ["Rows waiting", (f.drift.rowsHeld || 0).toLocaleString("en-IN")]], cols: { was: f.drift.oldColumns, now: f.drift.newColumns }, head: ["System field", "Column before", "Column now"], rows: f.drift.changes.map((x) => [x.field, x.old || "not used", x.proposed]), note: "The rows are held, not lost. They load when this is approved." } : null, title: `Accept ${f.bankName}'s new file layout`, detail: `${f.drift?.summary} · ${(f.drift?.rowsHeld || 0).toLocaleString("en-IN")} rows held until approved`, owner: f.owner, priority: 1, urgent: true,
    approve: () => act({ screen: "ingestion", cap: "approve", kind: "files", id: f.id, patch: { status: "loaded", fingerprint: f.fingerprint + "·v2", checks: f.checks.map((x) => ({ ...x, ok: true })) }, audit: { entityLabel: `${f.bankName} ·${f.accountNumber.slice(-4)}`, action: "Approve mapping change", from: "Mapping change pending", to: "Loaded" } }),
    reject: () => act({ screen: "ingestion", cap: "approve", kind: "files", id: f.id, patch: { status: "drift" }, audit: { entityLabel: `${f.bankName} ·${f.accountNumber.slice(-4)}`, action: "Return mapping change", from: "Mapping change pending", to: "Format drift" } }),
  }));
  // Bank defaults (1 Dec): a super admin's change is approved by a teammate, then cascades to every account at the bank.
  (c.bank_defaults || []).filter((d) => d.pending).forEach((d) => {
    const p = d.pending;
    const changes = defaultDiff(p.isNew ? {} : d, p.values);
    const accounts = (c.bank_config || []).filter((x) => x.bankName === d.bankName && x.status !== "rejected");
    add("bank_defaults", {
      id: d.id, when: p.at, kind: "Bank default", owner: p.by, ownerId: p.byId, priority: 6,
      title: p.isNew ? `New default setup for ${d.bankName}` : `Change the ${d.bankName} default`,
      detail: `${changes.length} value${changes.length === 1 ? "" : "s"} · applies to ${accounts.length} account setup${accounts.length === 1 ? "" : "s"} · sent by ${p.by}`,
      sample: { facts: [["Bank", d.bankName], ["Accounts it applies to", String(accounts.length)], ["Fields others may change", (p.editableFields || []).length ? `${p.editableFields.length}, for ${(p.editorRoles || []).length} role(s) and ${(p.editors || []).length} people` : "None"]],
        head: ["Value", "Now", "After approval"], rows: changes.map((x) => [x.label, showValue(x.key, x.from), showValue(x.key, x.to)]), note: "Fields someone was allowed to change on an account, and did, keep that account's value." },
      approve: () => {
        const next = { ...d, ...p.values, editableFields: p.editableFields || [], editors: p.editors || [], editorRoles: p.editorRoles || [], sampleFileName: p.sampleFileName || d.sampleFileName, version: (d.version || 0) + 1, status: "active", pending: null, updatedBy: p.by, updatedAt: new Date().toISOString(), approvedBy: currentUser };
        upsert("bank_defaults", next);
        accounts.forEach((x) => upsert("bank_config", withDefaults(x, next)));
        addAudit({ entityType: "bank_defaults", entityId: d.id, entityLabel: `${d.bankName} default`, action: p.isNew ? "Approve new bank default" : "Approve bank default change", from: p.isNew ? "None" : `Version ${d.version}`, to: `Version ${next.version}`, comment: `Applied to ${accounts.length} account setup(s). ${changes.map((x) => `${x.label}: ${showValue(x.key, x.from)} → ${showValue(x.key, x.to)}`).join("; ")}` });
        return { ok: true };
      },
      reject: (comment) => {
        upsert("bank_defaults", { ...d, pending: null });
        addAudit({ entityType: "bank_defaults", entityId: d.id, entityLabel: `${d.bankName} default`, action: "Send back bank default change", from: "Pending Approval", to: p.isNew ? "Not set up" : `Version ${d.version} kept`, comment });
        return { ok: true };
      },
    });
  });
  // Need a side-by-side review → open their own screen
  ["bank_config", "credit_config", "bank_mapping"].forEach((k) => (c[k] || []).filter((x) => x.status === "pending").forEach((x) => add(k === "bank_config" ? "bank_setup" : k === "credit_config" ? "credit_mis" : "mapping", {
    id: x.id, amc: k === "bank_mapping" ? undefined : amcOfAccount(x.accountNumber) || x.amc, kind: { bank_config: "Bank setup", credit_config: "Credit MIS setup", bank_mapping: "Column mapping" }[k], title: `${x.bankName || x.paCode || "Setup"} · ${maskAccount(x.accountNumber)}`, detail: `Submitted by ${x.owner || "—"}`, ownerId: x.ownerId, owner: x.owner, priority: 7, when: x.submittedAt || x.lastUpdated, record: { ...x, _kind: k }, needsComment: true,
    // No field-by-field eyeball step for Bank and Credit MIS setups (1 Dec): the maker resolved every warning against the
    // sample and typed those fields twice; the checker reviews the summary.
    verify: false,
    config: { kind: k, approve: (extra) => { try { approve(k, x.id, `${x.bankName} · ${maskAccount(x.accountNumber)}`, extra); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; } } },
    reject: (comment, extra) => { if (!comment || comment.trim().length < 10) return { ok: false, error: "A comment of at least 10 characters is required to send a setup back" }; try { reject(k, x.id, comment.trim(), `${x.bankName} · ${maskAccount(x.accountNumber)}`, extra); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; } },
  })));
  (c.status_map || []).filter((r) => r.status === "pending").forEach((r) => add("status_std", {
    id: r.id, when: r.createdAt, kind: "Transaction type", title: r.previous ? `Change “${r.previous.source}” → ${r.previous.system} to “${r.source}” → ${r.system}` : `Treat “${r.source}” as ${r.system}`, detail: `${r.kind === "credit" ? "Credit MIS · " : "Bank statement · "}${r.seenAt || (r.kind === "credit" ? "every aggregator" : "every bank")}${r.requestedBy ? ` · asked for by ${r.requestedBy}` : ""}`, owner: r.owner, priority: 8,
    approve: () => act({ screen: "status_std", cap: "approve", kind: "status_map", id: r.id, target: r, patch: { status: "active", approvedBy: currentUser, previous: null }, audit: { entityLabel: `Transaction type “${r.source}” → ${r.system}`, action: "Approve transaction type mapping", from: r.previous ? `${r.previous.source} → ${r.previous.system}` : "Pending", to: "Active", comment: "Applies to files loaded from now on" } }),
    reject: () => act({ screen: "status_std", cap: "approve", kind: "status_map", id: r.id, target: r, patch: r.previous ? { ...r.previous, status: "active", previous: null } : { status: r.requestedBy ? "requested" : "rejected", owner: r.requestedBy || r.owner }, audit: { entityLabel: `Transaction type “${r.source}”`, action: "Reject transaction type mapping", from: "Pending", to: r.previous ? "Kept as before" : "Rejected" } }),
  }));
  (c.narration_tags || []).filter((r) => r.status === "pending").forEach((r) => add("narration_tags", {
    id: r.id, when: r.createdAt, kind: "Narration tag", title: `${r.previous ? "Change tag: " : "Tag "}narrations that ${r.match === "starts" ? "start with" : r.match === "regex" ? "match" : "contain"} “${r.pattern}” as ${r.tag}`, detail: `${r.bank || "All banks"} · added by ${r.owner}`, owner: r.owner, priority: 8,
    approve: () => act({ screen: "narration_tags", cap: "approve", kind: "narration_tags", id: r.id, target: r, patch: { status: "active", approvedBy: currentUser, previous: null }, audit: { entityLabel: `Narration tag “${r.pattern}”`, action: "Approve narration tag", from: "Pending for approval", to: "Active" } }),
    reject: () => act({ screen: "narration_tags", cap: "approve", kind: "narration_tags", id: r.id, target: r, patch: r.previous ? { ...r.previous, status: "active", previous: null } : { status: "rejected", approvedBy: currentUser }, audit: { entityLabel: `Narration tag “${r.pattern}”`, action: "Reject narration tag", from: "Pending for approval", to: r.previous ? "Kept as before" : "Rejected" } }),
  }));
  (c.cutoffs || []).filter((r) => r.status === "pending").forEach((r) => add("cutoffs", {
    id: r.id, kind: "Cutoff time", title: `Change ${r.label} cutoff to ${r.proposed}`, detail: `Now ${r.time} · proposed by ${r.owner}`, owner: r.owner, priority: 8,
    approve: () => act({ screen: "cutoffs", cap: "approve", kind: "cutoffs", id: r.id, target: r, patch: { time: r.proposed, proposed: null, status: "active", approvedBy: currentUser, updatedAt: new Date().toISOString() }, audit: { entityLabel: `Cutoff · ${r.label}`, action: "Approve cutoff change", from: r.time, to: r.proposed } }),
    reject: () => act({ screen: "cutoffs", cap: "approve", kind: "cutoffs", id: r.id, target: r, patch: { proposed: null, status: "active" }, audit: { entityLabel: `Cutoff · ${r.label}`, action: "Reject cutoff change", from: r.time, to: r.time } }),
  }));
  // Finished tasks: an Ops person ticks a task done on Today; the functional manager (the team leader) reviews it.
  // Teammates do not review each other's tasks, so this uses the create-and-manage right on Team tasks, which only the functional manager holds.
  const todayStr = new Date().toDateString();
  const tpls = templatesFrom(c.task_templates);
  (c.task_done || []).filter((o) => o.status === "pending" && o.date === todayStr).forEach((o) => {
    const t = tasksFor(tpls, o.ownerId).find((x) => x.id === o.taskId);
    if (!t) return;
    const time = (iso) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    const done = (status, action, to, note) => act({ screen: "task_templates", cap: "approve", kind: "task_done", id: o.id, target: { owner: o.owner }, patch: { status, note: note || undefined, reviewedBy: currentUser, reviewedAt: new Date().toISOString() }, audit: { entityLabel: `${t.title} · ${o.owner}`, action, from: "Waiting for review", to, comment: note } });
    add("task_templates", {
      id: o.id, owner: o.owner, ownerId: o.ownerId, priority: 9, when: o.doneAt, kind: "Finished task",
      title: `${o.owner} finished: ${t.title}`,
      detail: t.detail || "",
      sample: { facts: [["Done by", o.owner], ["Task", t.title], ["Area", AREAS.find((a) => a.key === t.area)?.label || "—"], ["KRA", t.kra || "—"], ["Was due", t.due ? time(t.due) : t.when || "No fixed time"], ["Marked done at", time(o.doneAt)], ["Assigned to", t.assignee ? o.owner : "Whole team"]],
        note: "The person ticked this task as done. Approve it if the work is complete, or send it back with a reason and it returns to their list." },
      needsComment: true,
      approve: () => done("approved", "Task reviewed", "Reviewed"),
      reject: (note) => ((note || "").trim().length < 10 ? { ok: false, error: "Say why you are sending it back (at least 10 characters)." } : done("returned", "Task sent back", "Sent back", note.trim())),
    });
  });
  (c.access_requests || []).filter((r) => r.status === "pending").forEach((r) => add("roles", {
    id: r.id, kind: "Access", title: r.kind === "assign" ? "Grant a privileged role" : `Role change: ${r.draft?.name}`, detail: r.note || "", owner: r.requestedBy, ownerId: r.requestedById, priority: 8, review: "/admin/roles",
  }));

  items.sort((a, b) => a.priority - b.priority);
  return items;
}
