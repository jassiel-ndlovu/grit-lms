/**
 * /dashboard/settings/payouts — the bank account parents' payments go to
 * (a/ux/04 §7; contracts/billing.md section 3). Behind BILLING=1.
 *
 *   - WORKSPACE mode: one account for the workspace, connected by someone
 *     with `payouts.connect` (owner or admin).
 *   - PER_TUTOR mode (organisations): each tutor connects their own; people
 *     who can see everyone's also get a table of the tutors' accounts.
 *   - Organisations choose the mode here (`workspace.settings`).
 */

import { notFound, redirect } from "next/navigation";

import { PageFrame, PageTitle } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { PropertyList, PropertyRow } from "@/components/ui/property-list";
import { isBillingEnabled } from "@/features/billing/errors";
import { PayoutConnect, PayoutModeSwitch } from "@/features/courses/components/payout-connect";
import { PAYOUT_STATUS, accountLabel, payoutErrorMessage } from "@/features/courses/lib/payouts-ui";
import { formatRand } from "@/features/courses/lib/billing-ui";
import { getPayoutSettings, listBanks, listRecentPayouts } from "@/features/payments/fee-queries";
import { getUserPreferences } from "@/features/users/preferences";
import { DEFAULT_TIME_ZONE, formatDate, resolveLocale } from "@/lib/datetime";
import { can, getViewer } from "@/lib/viewer";

export const metadata = { title: "Payouts" };

export default async function PayoutsPage() {
  if (!isBillingEnabled()) notFound();
  const viewer = await getViewer();
  if (!viewer) redirect("/auth");
  if (!viewer.workspace || !(can(viewer, "payouts.connect") || can(viewer, "fees.manage"))) notFound();

  const body = (children: React.ReactNode) => (
    <PageFrame type="settings" breadcrumb={[{ label: "Settings", href: "/dashboard/settings" }, { label: "Payouts" }]}>
      <PageTitle
        title="Payouts"
        description={
          <>
            Parents&apos; payments through Nexa go straight to this account; Nexa never holds them. Nexa keeps 2%, and the card
            or EFT fee comes off the same payment.
          </>
        }
      />
      {children}
    </PageFrame>
  );

  let settings: Awaited<ReturnType<typeof getPayoutSettings>>;
  let banks: Awaited<ReturnType<typeof listBanks>>;
  let recent: Awaited<ReturnType<typeof listRecentPayouts>>["items"] = [];
  try {
    [settings, banks, recent] = await Promise.all([getPayoutSettings(), listBanks(), listRecentPayouts().then((r) => r.items).catch(() => [])]);
  } catch (e) {
    const code = (e as { code?: string }).code;
    const message = (e as { message?: string }).message;
    return body(
      <p role="alert" className="text-muted-foreground text-sm">
        We couldn&apos;t load your payout settings. {code ? payoutErrorMessage(`${code}: ${message ?? ""}`) : null}
      </p>,
    );
  }

  const prefs = await getUserPreferences(viewer.user.id);
  const ctx = { timeZone: prefs.timeZone ?? DEFAULT_TIME_ZONE, locale: resolveLocale(prefs.preferredLanguage) };
  const perTutor = settings.payoutMode === "PER_TUTOR";
  const membershipId = viewer.membership && !viewer.membership.id.startsWith("legacy_") ? viewer.membership.id : null;
  const mine = perTutor
    ? (settings.accounts.find((a) => a.membershipId != null && a.membershipId === membershipId) ?? null)
    : (settings.accounts.find((a) => a.membershipId == null) ?? null);
  // Who may connect the account this page is about (as connectPayoutAccount checks).
  const canConnect = perTutor ? membershipId != null : can(viewer, "payouts.connect");
  const canSetMode = viewer.workspace.kind === "ORGANISATION" && can(viewer, "workspace.settings");
  const seesEveryone = perTutor && (can(viewer, "payouts.connect") || can(viewer, "workspace.settings"));
  const tutors = settings.accounts.filter((a) => a.membershipId != null && a.membershipId !== membershipId);

  return body(
    <>
      {canSetMode ? <PayoutModeSwitch mode={settings.payoutMode} /> : null}

      <section aria-labelledby="account-heading" className="space-y-4">
        <h2 id="account-heading" className="text-foreground text-sm font-semibold">
          {perTutor ? "Your account" : viewer.workspace.kind === "ORGANISATION" ? "The organisation's account" : "Your account"}
        </h2>
        {mine ? (
          <PropertyList>
            <PropertyRow label="Account">{accountLabel(mine)}</PropertyRow>
            <PropertyRow label="Account holder">{mine.accountName}</PropertyRow>
            <PropertyRow label="Business name">{mine.businessName}</PropertyRow>
            <PropertyRow label="Status">
              <StatusChip tone={PAYOUT_STATUS[mine.status].tone}>{PAYOUT_STATUS[mine.status].label}</StatusChip>
            </PropertyRow>
          </PropertyList>
        ) : (
          <p className="text-muted-foreground text-sm">
            No account connected yet. Fees can be sent to parents once it is, and then paid online or marked paid when you
            collect cash or EFT.
          </p>
        )}
        {mine?.status === "ACTIVE" ? (
          <p className="text-muted-foreground text-xs">The first payment into a new bank account can take a few extra days while the account is checked.</p>
        ) : null}
        {canConnect ? (
          <PayoutConnect banks={banks} current={mine} defaultBusinessName={mine?.businessName ?? viewer.workspace.name} />
        ) : (
          <p className="text-muted-foreground text-sm">
            {perTutor ? "Ask the owner to add you as staff in this organisation." : "The owner or an admin connects this account."}
          </p>
        )}
      </section>

      {seesEveryone ? (
        <section aria-labelledby="tutors-heading" className="space-y-3">
          <h2 id="tutors-heading" className="text-foreground text-sm font-semibold">
            Tutors&apos; accounts
          </h2>
          {tutors.length === 0 ? (
            <p className="text-muted-foreground text-sm">No tutor has connected an account yet. Each tutor does it on this page.</p>
          ) : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[32rem] text-sm">
                <thead className="text-muted-foreground border-border border-b text-left text-xs">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Tutor</th>
                    <th className="py-2 pr-3 font-medium">Business name</th>
                    <th className="py-2 pr-3 font-medium">Account</th>
                    <th className="py-2 pr-3 font-medium">Holder</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {tutors.map((a) => (
                    <tr key={a.id}>
                      <td className="text-foreground py-2 pr-3">{a.holderName ?? "—"}</td>
                      <td className="py-2 pr-3">{a.businessName}</td>
                      <td className="py-2 pr-3 tabular-nums">{accountLabel(a)}</td>
                      <td className="py-2 pr-3">{a.accountName}</td>
                      <td className="py-2">
                        <StatusChip tone={PAYOUT_STATUS[a.status].tone}>{PAYOUT_STATUS[a.status].label}</StatusChip>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-muted-foreground text-xs">A course&apos;s fees go to its lead tutor&apos;s account; its fees can be sent once that account is connected.</p>
        </section>
      ) : null}

      <RecentPayouts items={recent} ctx={ctx} names={perTutor && seesEveryone ? Object.fromEntries(settings.accounts.map((a) => [a.id, a.holderName ?? a.businessName])) : null} />
    </>,
  );
}

const PAYOUT_STATE: Record<string, { label: string; tone: "info" | "success" | "neutral" | "warning" }> = {
  ON_THE_WAY: { label: "On its way", tone: "info" },
  PAID: { label: "Paid in", tone: "success" },
  REFUNDED: { label: "Refunded", tone: "neutral" },
  PARTIALLY_REFUNDED: { label: "Partly refunded", tone: "warning" },
};

/** The last 20 card payments and what reached the bank account from each (listRecentPayouts). */
function RecentPayouts({
  items,
  ctx,
  names,
}: {
  items: Awaited<ReturnType<typeof listRecentPayouts>>["items"];
  ctx: { timeZone: string; locale: string };
  /** Account names, when the table covers more than one account. */
  names: Record<string, string> | null;
}) {
  const day = (iso: string) => formatDate(new Date(iso), ctx, { day: "numeric", month: "short" });
  return (
    <section aria-labelledby="recent-heading" className="space-y-3">
      <h2 id="recent-heading" className="text-foreground text-sm font-semibold">
        Recent payouts
      </h2>
      {items.length === 0 ? (
        <p className="text-muted-foreground text-sm">No card payments yet. When a parent pays online, it shows here with what reaches the bank account.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="text-muted-foreground border-border border-b text-left text-xs">
              <tr>
                <th className="py-2 pr-3 font-medium">Paid</th>
                {names ? <th className="py-2 pr-3 font-medium">Account</th> : null}
                <th className="py-2 pr-3 font-medium">Fees</th>
                <th className="py-2 pr-3 text-right font-medium">Parent paid</th>
                <th className="py-2 pr-3 text-right font-medium">Card fee and Nexa&apos;s 2%</th>
                <th className="py-2 pr-3 text-right font-medium">To the account</th>
                <th className="py-2 font-medium">State</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {items.map((p) => {
                const st = PAYOUT_STATE[p.status] ?? { label: p.status, tone: "neutral" as const };
                return (
                  <tr key={p.paymentId}>
                    <td className="py-2 pr-3 whitespace-nowrap">{day(p.paidAt)}</td>
                    {names ? <td className="py-2 pr-3">{names[p.payoutAccountId] ?? "—"}</td> : null}
                    <td className="text-muted-foreground py-2 pr-3 tabular-nums">{p.invoiceNumbers.join(", ")}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatRand(p.amountCents)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatRand(p.feesCents)}
                      {p.recoveredCents > 0 ? <span className="text-muted-foreground block text-xs">and {formatRand(p.recoveredCents)} for a refund</span> : null}
                    </td>
                    <td className="py-2 pr-3 text-right font-medium tabular-nums">{formatRand(p.payoutCents)}</td>
                    <td className="py-2">
                      <StatusChip tone={st.tone}>{st.label}</StatusChip>
                      {p.status === "ON_THE_WAY" ? <span className="text-muted-foreground block text-xs">Expected {day(p.expectedOn)}</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
