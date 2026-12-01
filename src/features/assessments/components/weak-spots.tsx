/**
 * A student's weak spots, in words (contracts/practice.md, Draft 3): the
 * same topics the student sees on their Practice page, for a tutor or a
 * parent. Server-safe.
 */

import { strengthWord, type TopicStrength } from "@/features/assessments/lib/adaptive-practice";
import { topicByCode } from "@/features/courses/lib/curriculum";
import { cn } from "@/lib/utils";

export function WeakSpotList({ weak, className }: { weak: ReadonlyArray<Pick<TopicStrength, "topic" | "strength">>; className?: string }) {
  if (!weak.length) return null;
  return (
    <ul className={cn("space-y-0.5 text-sm", className)}>
      {weak.map((w) => (
        <li key={w.topic} className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="text-foreground min-w-0">{topicByCode(w.topic)?.title ?? w.topic}</span>
          <span className="text-muted-foreground text-xs">{strengthWord(w)}</span>
        </li>
      ))}
    </ul>
  );
}
