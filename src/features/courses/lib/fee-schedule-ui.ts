/**
 * Fee settings' words (listFeeSchedules). Plain module, so the server page
 * and the client dialog both read the same labels.
 */

export type ScheduleKind = "MONTHLY" | "LESSON_PACK" | "ONCE_OFF";

export const SCHEDULE_KIND: Record<ScheduleKind, string> = { MONTHLY: "Monthly", LESSON_PACK: "Lesson pack", ONCE_OFF: "Once-off" };
