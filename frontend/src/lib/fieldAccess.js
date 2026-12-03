// Field-level access (RBAC, 2 Dec). The super admin can make any setup field editable or read-only for a chosen role,
// straight away, with no change request. A field with no rule follows the screen's own permission (edit or view).
// Bank-default fields (file type, start row...) are governed on the Bank defaults screen instead.

export const FIELD_SCREENS = {
  bank_setup: {
    label: "Bank statement setup",
    fields: [
      ["downloadMode", "Download mode"], ["maskedPattern", "Masked account number"], ["schemeOrCollection", "Account type"],
      ["schedule", "Pull schedule"], ["fileNamePattern", "File name pattern"],
      ["reconciliationType", "Subscription or liability"], ["directMatch", "Direct match"], ["priority", "Download priority"], ["isActive", "Active"],
    ],
  },
  credit_mis: {
    label: "Credit MIS setup",
    fields: [["feedMode", "Feed mode"], ["payMechanism", "Payment mechanism"], ["accountCategory", "Account category"], ["feedOption", "Feed option"], ["reconciliationType", "Subscription or liability"], ["isActive", "Active"]],
  },
};

/** Roles a field can be opened to or closed for. */
export const FIELD_ROLES = ["role_platform_admin", "role_cst_recon_setup", "role_super_admin"];

export const ruleFor = (list, screen, field) => (list || []).find((r) => r.screen === screen && r.field === field) || null;

/** Is this field read-only for this person? Only when a rule exists and none of their roles is on it. */
export function fieldLocked(list, screen, field, roles = []) {
  const r = ruleFor(list, screen, field);
  return !!r && !(r.roles || []).some((x) => roles.includes(x));
}
