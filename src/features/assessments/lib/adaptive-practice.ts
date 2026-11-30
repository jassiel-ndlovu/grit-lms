/**
 * Adaptive practice (contracts/practice.md, Draft 2): how strong a student
 * is on each topic, and a session that works on the weakest ones. Pure.
 *
 * Evidence comes from two places: their practice answers, and their test
 * marks the tutor has released (never marks they can't see yet). Each
 * question counts once. A topic needs some evidence before it's called
 * weak, so one slip doesn't steer a whole session.
 */

import { KNOWN_BOX, SESSION_SIZE } from "./practice";

/** One piece of evidence: a question's topics and the share of its marks the student got. */
export type TopicEvidence = { topics: readonly string[]; share: number; weight?: number };

export type TopicStrength = {
  topic: string;
  /** 0 to 1, pulled towards PRIOR while there's little evidence. */
  strength: number;
  /** How many questions it rests on. */
  evidence: number;
};

/** Where a topic starts before any evidence, and how much that guess weighs. */
const PRIOR = 0.6;
const PRIOR_WEIGHT = 1;
/** Below this a topic is weak, once it rests on MIN_EVIDENCE questions. */
export const WEAK_BELOW = 0.7;
export const MIN_EVIDENCE = 2;
/** At most this many questions on one topic in a focused session. */
export const PER_TOPIC = 8;
/** Topics a focused session works on. */
export const FOCUS_TOPICS = 3;

const clamp = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** Strength per topic, from all the evidence. */
export function topicStrengths(evidence: readonly TopicEvidence[]): Map<string, TopicStrength> {
  const sums = new Map<string, { got: number; weight: number }>();
  for (const e of evidence) {
    const w = e.weight ?? 1;
    if (!(w > 0)) continue;
    for (const topic of new Set(e.topics)) {
      const s = sums.get(topic) ?? { got: 0, weight: 0 };
      s.got += clamp(e.share) * w;
      s.weight += w;
      sums.set(topic, s);
    }
  }
  return new Map(
    [...sums].map(([topic, s]) => [topic, { topic, strength: (s.got + PRIOR * PRIOR_WEIGHT) / (s.weight + PRIOR_WEIGHT), evidence: s.weight }]),
  );
}

/** Practice answers as evidence: the share of answers fully right, with the latest answer counting as much. */
export function practiceEvidence(
  items: ReadonlyArray<{ id: string; topics: readonly string[] }>,
  reviews: ReadonlyArray<{ itemId: string; answered: number; correct: number; lastShare: number }>,
): TopicEvidence[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  return reviews.flatMap((r) => {
    const item = byId.get(r.itemId);
    if (!item || !item.topics.length || r.answered < 1) return [];
    return [{ topics: item.topics, share: (r.correct / r.answered + clamp(r.lastShare)) / 2 }];
  });
}

/** Released test marks as evidence. A sub-question without topics takes its parent's. */
export function testEvidence(
  grades: ReadonlyArray<{ score: number; outOf: number; topics: readonly string[]; parentTopics?: readonly string[] }>,
): TopicEvidence[] {
  return grades.flatMap((g) => {
    const topics = g.topics.length ? g.topics : (g.parentTopics ?? []);
    if (!topics.length || !(g.outOf > 0)) return [];
    return [{ topics, share: g.score / g.outOf }];
  });
}

/** The weakest topics with enough evidence, weakest first. */
export function weakTopics(strengths: Map<string, TopicStrength>, limit = FOCUS_TOPICS): TopicStrength[] {
  return [...strengths.values()]
    .filter((s) => s.evidence >= MIN_EVIDENCE && s.strength < WEAK_BELOW)
    .sort((a, b) => a.strength - b.strength || b.evidence - a.evidence || a.topic.localeCompare(b.topic))
    .slice(0, limit);
}

type FocusItem = { id: string; order: number; topics: readonly string[]; setOrder?: number; key?: string | null };

/**
 * A session on the weak topics, from every set: questions on the weakest
 * topic first, due ones before new ones, and questions already known
 * (and not due) left out. The same bank question in two sets comes once.
 */
export function buildFocusQueue<T extends FocusItem>(
  items: readonly T[],
  reviews: ReadonlyArray<{ itemId: string; box: number; dueAt: Date }>,
  weak: readonly TopicStrength[],
  now: Date,
): T[] {
  if (!weak.length) return [];
  const rank = new Map(weak.map((w, i) => [w.topic, i]));
  const review = new Map(reviews.map((r) => [r.itemId, r]));
  const candidates = items.flatMap((item) => {
    const ranks = item.topics.map((t) => rank.get(t)).filter((r): r is number => r !== undefined);
    if (!ranks.length) return [];
    const r = review.get(item.id);
    const due = r ? r.dueAt.getTime() <= now.getTime() : false;
    if (r && !due && r.box >= KNOWN_BOX) return [];
    // Due first, then ones never tried, then ones on their way up but not due.
    const stage = due ? 0 : r ? 2 : 1;
    return [{ item, topic: Math.min(...ranks), stage, dueAt: r?.dueAt.getTime() ?? 0 }];
  });
  candidates.sort(
    (a, b) => a.topic - b.topic || a.stage - b.stage || a.dueAt - b.dueAt || (a.item.setOrder ?? 0) - (b.item.setOrder ?? 0) || a.item.order - b.item.order,
  );
  const perTopic = new Map<number, number>();
  const seen = new Set<string>();
  const out: T[] = [];
  for (const c of candidates) {
    if (out.length === SESSION_SIZE) break;
    const key = c.item.key ?? c.item.id;
    if (seen.has(key) || (perTopic.get(c.topic) ?? 0) >= PER_TOPIC) continue;
    seen.add(key);
    perTopic.set(c.topic, (perTopic.get(c.topic) ?? 0) + 1);
    out.push(c.item);
  }
  // Mix the topics, so a session isn't eight of one then eight of the next.
  return interleave(out, (i) => Math.min(...i.topics.map((t) => rank.get(t) ?? Infinity)));
}

/** Round-robin over groups, keeping each group's order. */
function interleave<T>(list: readonly T[], group: (t: T) => number): T[] {
  const groups = new Map<number, T[]>();
  for (const t of list) {
    const g = group(t);
    groups.set(g, [...(groups.get(g) ?? []), t]);
  }
  const queues = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([, q]) => q);
  const out: T[] = [];
  while (out.length < list.length) for (const q of queues) if (q.length) out.push(q.shift()!);
  return out;
}

/** "Needs work" or "Getting there", for a weak topic. Words, because a strength isn't a mark. */
export function strengthWord(s: Pick<TopicStrength, "strength">): string {
  return s.strength < 0.45 ? "Needs work" : "Getting there";
}
