/**
 * The Nexa admin console's routes and its five sections (Accounts,
 * Workspaces, Money, Operations, Audit). Pure data, so nav, palette, search
 * hits and checks share one source (scripts/check-admin-ui.ts).
 */

const BASE = "/dashboard/admin";

export const adminRoutes = {
  home: "/dashboard",
  search: (q?: string) => (q ? `${BASE}/search?q=${encodeURIComponent(q)}` : `${BASE}/search`),

  accounts: `${BASE}/accounts`,
  account: (userId: string, tab?: AccountTab) => `${BASE}/accounts/${encodeURIComponent(userId)}${tab && tab !== "profile" ? `?tab=${tab}` : ""}`,

  workspaces: `${BASE}/workspaces`,
  workspace: (id: string, tab?: WorkspaceTab) => `${BASE}/workspaces/${encodeURIComponent(id)}${tab && tab !== "overview" ? `?tab=${tab}` : ""}`,

  // Money (contracts/admin.md 4). Workspace billing, platform invoice
  // detail, discount codes, recoveries and retention stay on the billing
  // admin pages, which carry their actions.
  money: `${BASE}/money`,
  platformInvoices: `${BASE}/money/invoices`,
  dunning: `${BASE}/money/dunning`,
  fees: `${BASE}/money/fees`,
  fee: (id: string) => `${BASE}/money/fees/${encodeURIComponent(id)}`,
  payments: `${BASE}/money/payments`,
  payment: (id: string) => `${BASE}/money/payments/${encodeURIComponent(id)}`,
  refunds: `${BASE}/money/refunds`,
  payouts: `${BASE}/money/payouts`,
  redemptions: `${BASE}/money/redemptions`,
  tiers: `${BASE}/money/tiers`,
  reconcile: `${BASE}/money/reconcile`,
  settlement: `${BASE}/money/settlement`,
  aging: `${BASE}/money/aging`,
  periods: `${BASE}/money/periods`,
  tax: `${BASE}/money/tax`,
  events: `${BASE}/money/events`,
  billing: `${BASE}/billing`,
  invoice: (id: string) => `${BASE}/money/invoices/${encodeURIComponent(id)}`,
  codes: `${BASE}/billing/discount-codes`,
  recoveries: `${BASE}/billing/recoveries`,
  retention: `${BASE}/billing/retention`,

  // Operations (admin.md 5).
  ops: `${BASE}/ops`,
  emails: `${BASE}/ops/emails`,
  jobs: `${BASE}/ops/jobs`,
  webhooks: `${BASE}/ops/webhooks`,
  rateLimits: `${BASE}/ops/rate-limits`,
  flags: `${BASE}/ops/flags`,
  flag: (key: string) => `${BASE}/ops/flags/${encodeURIComponent(key)}`,
  aiUsage: `${BASE}/ops/ai`,
  safety: `${BASE}/safety`,
  blockedIps: `${BASE}/safety/blocked`,
  flaggedChats: `${BASE}/safety/chats`,
  announcements: `${BASE}/safety/announcements`,
  dataRequests: `${BASE}/privacy`,
  legalHolds: `${BASE}/privacy/holds`,
  dataRetention: `${BASE}/privacy/retention`,
  supportQueue: `${BASE}/support/queue`,
  supportTimes: `${BASE}/support/times`,
  cannedReplies: `${BASE}/support/replies`,
  support: `${BASE}/support`,
  onboarding: `${BASE}/onboarding`,
  enquiries: `${BASE}/enquiries`,

  // Admin team (admin.md 8.2a).
  approvals: `${BASE}/approvals`,
  staff: `${BASE}/staff`,

  audit: (filters?: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters ?? {})) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `${BASE}/audit?${s}` : `${BASE}/audit`;
  },
} as const;

export const ACCOUNT_TABS = ["profile", "memberships", "family", "learning", "money", "security", "audit"] as const;
export type AccountTab = (typeof ACCOUNT_TABS)[number];
export const ACCOUNT_TAB_LABEL: Record<AccountTab, string> = {
  profile: "Profile",
  memberships: "Memberships and roles",
  family: "Family links",
  learning: "Learning",
  money: "Money",
  security: "Security",
  audit: "Audit",
};

export const WORKSPACE_TABS = ["overview", "members", "courses", "billing", "payouts", "usage", "credits", "audit"] as const;
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];
export const WORKSPACE_TAB_LABEL: Record<WorkspaceTab, string> = {
  overview: "Overview",
  members: "Members",
  courses: "Courses",
  billing: "Billing",
  payouts: "Payouts",
  usage: "Usage and caps",
  credits: "AI credits",
  audit: "Audit",
};

/** A `?tab=` value, or the first tab when it is missing or unknown. */
export function pickTab<T extends string>(tabs: readonly T[], raw: unknown): T {
  return typeof raw === "string" && (tabs as readonly string[]).includes(raw) ? (raw as T) : tabs[0];
}

export type AdminSectionKey = "accounts" | "workspaces" | "money" | "ops" | "safety" | "privacy" | "audit" | "team";

export interface AdminSection {
  key: AdminSectionKey;
  label: string;
  /** The ribbon's views inside this section. */
  links: { label: string; href: string }[];
}

export const ADMIN_SECTIONS: AdminSection[] = [
  { key: "accounts", label: "Accounts", links: [{ label: "All accounts", href: adminRoutes.accounts }] },
  { key: "workspaces", label: "Workspaces", links: [{ label: "All workspaces", href: adminRoutes.workspaces }] },
  {
    key: "money",
    label: "Money",
    links: [
      { label: "Revenue", href: adminRoutes.money },
      { label: "Platform invoices", href: adminRoutes.platformInvoices },
      { label: "Dunning", href: adminRoutes.dunning },
      { label: "Fee invoices", href: adminRoutes.fees },
      { label: "Payments", href: adminRoutes.payments },
      { label: "Refunds", href: adminRoutes.refunds },
      { label: "Payouts", href: adminRoutes.payouts },
      { label: "Recoveries", href: adminRoutes.recoveries },
      { label: "Discount codes", href: adminRoutes.codes },
      { label: "Redemptions", href: adminRoutes.redemptions },
      { label: "Plans and prices", href: adminRoutes.tiers },
      { label: "Reconciliation", href: adminRoutes.reconcile },
      { label: "Settlement checks", href: adminRoutes.settlement },
      { label: "Aging", href: adminRoutes.aging },
      { label: "Closed months", href: adminRoutes.periods },
      { label: "VAT and numbering", href: adminRoutes.tax },
      { label: "Payment events", href: adminRoutes.events },
      { label: "Workspace billing", href: adminRoutes.billing },
      { label: "Retention", href: adminRoutes.retention },
    ],
  },
  {
    key: "ops",
    label: "Operations",
    links: [
      { label: "Platform health", href: adminRoutes.ops },
      { label: "Email queue", href: adminRoutes.emails },
      { label: "Job runs", href: adminRoutes.jobs },
      { label: "Webhooks", href: adminRoutes.webhooks },
      { label: "Rate limits", href: adminRoutes.rateLimits },
      { label: "Feature flags", href: adminRoutes.flags },
      { label: "AI usage", href: adminRoutes.aiUsage },
      { label: "Support", href: adminRoutes.support },
      { label: "Support queue", href: adminRoutes.supportQueue },
      { label: "Support times", href: adminRoutes.supportTimes },
      { label: "Saved replies", href: adminRoutes.cannedReplies },
      { label: "Onboarding", href: adminRoutes.onboarding },
      { label: "Enquiries", href: adminRoutes.enquiries },
    ],
  },
  {
    key: "safety",
    label: "Trust and safety",
    links: [
      { label: "Sign-ins", href: adminRoutes.safety },
      { label: "Blocked addresses", href: adminRoutes.blockedIps },
      { label: "Flagged study chats", href: adminRoutes.flaggedChats },
      { label: "Announcements", href: adminRoutes.announcements },
    ],
  },
  {
    key: "privacy",
    label: "Privacy",
    links: [
      { label: "Data requests", href: adminRoutes.dataRequests },
      { label: "Legal holds", href: adminRoutes.legalHolds },
      { label: "Data retention", href: adminRoutes.dataRetention },
    ],
  },
  { key: "audit", label: "Audit", links: [{ label: "Audit log", href: adminRoutes.audit() }] },
  {
    key: "team",
    label: "Admin team",
    links: [
      { label: "Approvals", href: adminRoutes.approvals },
      { label: "Staff and sign-in rules", href: adminRoutes.staff },
    ],
  },
];

/** The section a path belongs to, or null outside the console. */
export function adminSectionFor(pathname: string): AdminSection | null {
  const path = pathname.split("?")[0];
  for (const s of ADMIN_SECTIONS) {
    for (const l of s.links) {
      const href = l.href.split("?")[0];
      if (path === href || path.startsWith(`${href}/`)) return s;
    }
  }
  return null;
}

/**
 * The console's views for the Ctrl+K palette that the sidebar doesn't list
 * (each Money and Operations view, search), labelled with their section.
 * Empty unless the sidebar already has an admin console link, so only
 * Nexa admins get them.
 */
export function adminPaletteLinks(navHrefs: readonly string[]): { label: string; href: string; keywords: string[] }[] {
  if (!navHrefs.some((h) => h.startsWith("/dashboard/admin/"))) return [];
  const have = new Set(navHrefs);
  const out = [{ label: "Search the console", href: adminRoutes.search(), keywords: ["find", "id", "email", "lookup"] }];
  for (const s of ADMIN_SECTIONS) for (const l of s.links) if (!have.has(l.href)) out.push({ label: `${s.label}: ${l.label}`, href: l.href, keywords: [s.label.toLowerCase(), "admin"] });
  return out.filter((l, i, all) => all.findIndex((x) => x.href === l.href) === i);
}
