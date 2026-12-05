/**
 * AuditTimeline: who did what to a record, newest first. Each entry shows
 * the time, the actor (and the admin behind them when impersonating), the
 * action key, the reason, and the data as JSON on demand. Server-safe; the
 * JSON pane and id chips are client islands.
 *
 * `AuditEntry` is the row B asked A's adminListAudit for; pages map A's
 * rows into it.
 */

import Link from "next/link";
import { UserRound } from "lucide-react";

import { EmptyState } from "@/components/ui/empty-state";
import { formatDateTime, type DateContext } from "@/lib/datetime";

import { CopyId, JsonPane } from "./raw";
import { adminRoutes } from "./routes";

export interface AuditEntry {
  id: string;
  at: string;
  action: string;
  targetType: string;
  targetId: string | null;
  workspace: { id: string; name: string } | null;
  actor: { id: string; name: string };
  impersonator: { id: string; name: string } | null;
  reason: string | null;
  data: unknown;
}

/** A's AuditRow (contracts/admin.md 2, Draft 1.1) → AuditEntry. */
export function toAuditEntry(r: {
  id: string; at: string; action: string; targetType: string; targetId: string | null;
  workspaceId: string | null; workspaceName?: string | null; reason?: string | null;
  actor: { id: string; name: string }; impersonator: { id: string; name: string } | null; data: unknown;
}): AuditEntry {
  const fromData = r.data && typeof r.data === "object" && "reason" in r.data ? (r.data as { reason?: unknown }).reason : null;
  return {
    id: r.id,
    at: r.at,
    action: r.action,
    targetType: r.targetType,
    targetId: r.targetId,
    workspace: r.workspaceId ? { id: r.workspaceId, name: r.workspaceName ?? r.workspaceId } : null,
    actor: r.actor,
    impersonator: r.impersonator,
    reason: r.reason ?? (typeof fromData === "string" ? fromData : null),
    data: r.data,
  };
}

export function AuditTimeline({
  entries,
  ctx,
  moreHref,
  showTarget = false,
}: {
  entries: AuditEntry[];
  ctx: DateContext;
  /** "All of this record's history" in the global log. */
  moreHref?: string | null;
  /** Show the target on each row (the global log); a record's own tab doesn't need it. */
  showTarget?: boolean;
}) {
  if (entries.length === 0) {
    return <EmptyState compact title="Nothing recorded yet" description="Changes made by people and by Nexa staff show up here, with who made them and why." />;
  }
  return (
    <div className="space-y-3">
      <ol className="border-border relative space-y-4 border-l pl-5">
        {entries.map((e) => (
          <li key={e.id} className="relative">
            <span aria-hidden className="bg-border ring-background absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full ring-4" />
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
              <time dateTime={e.at} className="text-muted-foreground tabular-nums">
                {formatDateTime(e.at, ctx)}
              </time>
              <code className="bg-muted rounded px-1 text-xs">{e.action}</code>
              <span className="inline-flex items-center gap-1">
                <UserRound aria-hidden className="text-muted-foreground size-3.5" />
                {e.impersonator ? (
                  <>
                    <Link className="hover:underline" href={adminRoutes.account(e.impersonator.id)}>
                      {e.impersonator.name}
                    </Link>
                    <span className="text-muted-foreground">as</span>
                  </>
                ) : null}
                <Link className="hover:underline" href={adminRoutes.account(e.actor.id)}>
                  {e.actor.name}
                </Link>
              </span>
              {e.workspace ? (
                <Link className="text-muted-foreground hover:underline" href={adminRoutes.workspace(e.workspace.id)}>
                  {e.workspace.name}
                </Link>
              ) : null}
            </div>
            {showTarget ? (
              <p className="text-muted-foreground mt-0.5 flex items-center gap-1 text-xs">
                {e.targetType}
                {e.targetId ? <CopyId id={e.targetId} label={`${e.targetType} id`} /> : null}
              </p>
            ) : null}
            {e.reason ? <p className="mt-1 text-sm">&ldquo;{e.reason}&rdquo;</p> : null}
            {e.data != null ? (
              <div className="mt-1.5">
                <JsonPane value={e.data} title="Details" />
              </div>
            ) : null}
            <CopyId id={e.id} label="audit id" className="mt-1" />
          </li>
        ))}
      </ol>
      {moreHref ? (
        <Link href={moreHref} className="text-sm font-medium hover:underline">
          Open in the audit log
        </Link>
      ) : null}
    </div>
  );
}
