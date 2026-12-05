/**
 * The admin console permissions an admin holds, as booleans, and the staff
 * roles that grant them (contracts/admin.md 8.2a). Pure, and safe to pass
 * to client components (scripts/check-admin-ui.ts).
 */

export const ADMIN_PERM_KEYS = ["accounts", "security", "impersonate", "money", "refund", "pricing", "ops", "delete", "merge", "staff", "approve", "override"] as const;
export type AdminPermKey = (typeof ADMIN_PERM_KEYS)[number];
export type AdminPerms = Record<AdminPermKey, boolean>;

export function adminPermsOf(permissions: readonly string[]): AdminPerms {
  const has = new Set(permissions);
  return Object.fromEntries(ADMIN_PERM_KEYS.map((k) => [k, has.has(`admin.${k}`)])) as AdminPerms;
}

export const STAFF_ROLES = ["SUPPORT", "FINANCE", "ENGINEERING", "SUPER_ADMIN"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const STAFF_ROLE_LABEL: Record<StaffRole, string> = {
  SUPPORT: "Support",
  FINANCE: "Finance",
  ENGINEERING: "Engineering",
  SUPER_ADMIN: "Super admin",
};

/** What each role may do, in words, for the staff screen. Mirrors NEXA_STAFF_PERMISSIONS. */
export const STAFF_ROLE_CAN: Record<StaffRole, string> = {
  SUPPORT: "Accounts, sign-in and security fixes, viewing as someone, approving requests",
  FINANCE: "Invoices, payments, payouts, discount codes, refunds and prices, approving requests",
  ENGINEERING: "Emails, jobs, webhooks and rate limits, viewing as someone, approving requests",
  SUPER_ADMIN: "Everything, including deleting accounts now, ownership moves, other admins and staff roles",
};

/** The label for a role, where null (no role set) means Super admin. */
export const staffRoleLabel = (r: string | null | undefined) => STAFF_ROLE_LABEL[(r ?? "SUPER_ADMIN") as StaffRole] ?? r ?? "Super admin";
