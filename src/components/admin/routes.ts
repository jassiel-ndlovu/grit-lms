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

  // Money: the billing admin pages for now. The money screens (invoices,
  // fees, payments, payouts, tiers, reconciliation, dunning) follow once A's
  // money actions land (contracts/admin.md 4).
  money: `${BASE}/billing`,
  invoice: (id: string) => `${BASE}/billing/invoices/${encodeURIComponent(id)}`,
  codes: `${BASE}/billing/discount-codes`,
  recoveries: `${BASE}/billing/recoveries`,
  retention: `${BASE}/billing/retention`,

  // Operations: email, jobs, webhooks and services follow with A's ops calls (admin.md 5).
  support: `${BASE}/support`,
  onboarding: `${BASE}/onboarding`,
  enquiries: `${BASE}/enquiries`,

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

export type AdminSectionKey = "accounts" | "workspaces" | "money" | "ops" | "audit";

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
      { label: "Billing", href: adminRoutes.money },
      { label: "Discount codes", href: adminRoutes.codes },
      { label: "Recoveries", href: adminRoutes.recoveries },
      { label: "Retention", href: adminRoutes.retention },
    ],
  },
  {
    key: "ops",
    label: "Operations",
    links: [
      { label: "Support", href: adminRoutes.support },
      { label: "Onboarding", href: adminRoutes.onboarding },
      { label: "Enquiries", href: adminRoutes.enquiries },
    ],
  },
  { key: "audit", label: "Audit", links: [{ label: "Audit log", href: adminRoutes.audit() }] },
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
