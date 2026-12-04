import type { SupabaseClient } from "@supabase/supabase-js";

// TASK-RESCHEDULE-16: rescheduling keeps the original row (as history, marked "postponed") and creates a new row on
// the destination date. These are the rules for treating that original as gone from its day's planning list, and
// for never creating a second live copy from it. Everything here only reads.

type Row = { id?: string | null; status?: string | null };

const STILL_LIVE = ["not_started", "in_progress", "blocked", "postponed"];

/**
 * The rows that have been rescheduled off their day: marked postponed AND with a reschedule on record. A postponed row
 * with no record (a reschedule that failed half way) has nowhere else to show up, so it is not reported as moved.
 */
export async function movedAwayIds(client: SupabaseClient, rows: readonly Row[]): Promise<Set<string>> {
  const ids = rows.filter((g) => g.id && g.status === "postponed").map((g) => g.id as string);
  if (ids.length === 0) return new Set();
  const { data, error } = await client.from("goal_reschedules").select("from_goal_id").in("from_goal_id", ids);
  if (error) throw error;
  return new Set(((data ?? []) as { from_goal_id: string }[]).map((r) => r.from_goal_id));
}

/**
 * The rows a planning list may show after a save: not the ones it was already hiding, and not any rescheduled away
 * since (by Stan or another tab). Never throws -- the save has already happened, so a failed look-up shows the row.
 */
export async function withoutMovedRows<T extends Row>(client: SupabaseClient, rows: readonly T[], hidden: ReadonlySet<string>): Promise<T[]> {
  const kept = rows.filter((g) => !g.id || !hidden.has(g.id));
  const moved = await movedAwayIds(client, kept).catch(() => new Set<string>());
  return kept.filter((g) => !g.id || !moved.has(g.id));
}

export class TaskAlreadyMovedError extends Error {
  constructor(public toDate: string) {
    super(`This task was already moved to ${toDate}. Reschedule it from that day instead.`);
    this.name = "TaskAlreadyMovedError";
  }
}

/**
 * Asked before rescheduling a row. True: it has already been moved to that very date and the copy there is still open,
 * so there is nothing to write (a repeated request). Throws when moving it again would create a second live copy, or
 * would be a move that never materializes. False: go ahead -- including changing a move that hasn't happened yet.
 */
export async function isAlreadyMovedThere(client: SupabaseClient, goalId: string, toDateISO: string): Promise<boolean> {
  const { data, error } = await client
    .from("goal_reschedules")
    .select("to_date, materialized_goal_id")
    .eq("from_goal_id", goalId)
    .eq("materialized", true);
  if (error) throw error;
  const moves = (data ?? []) as { to_date: string; materialized_goal_id: string | null }[];
  if (moves.length === 0) return false;

  const copies = moves.map((m) => m.materialized_goal_id).filter(Boolean) as string[];
  const { data: goals, error: goalsErr } = copies.length
    ? await client.from("goals").select("id, status").in("id", copies)
    : { data: [], error: null };
  if (goalsErr) throw goalsErr;
  const liveIds = new Set(((goals ?? []) as { id: string; status: string }[]).filter((g) => STILL_LIVE.includes(g.status)).map((g) => g.id));
  const live = moves.filter((m) => m.materialized_goal_id && liveIds.has(m.materialized_goal_id));

  if (live.some((m) => m.to_date === toDateISO)) return true;
  const blocking = live[0] ?? moves.find((m) => m.to_date === toDateISO);
  if (blocking) throw new TaskAlreadyMovedError(blocking.to_date);
  return false;
}

/** The date of the plan a Task sits on: where a reschedule comes FROM, which is not necessarily today. */
export async function planDateOf(client: SupabaseClient, planId: string | null | undefined, fallbackISO: string): Promise<string> {
  if (!planId) return fallbackISO;
  const { data, error } = await client.from("daily_plans").select("plan_date").eq("id", planId).maybeSingle();
  if (error) throw error;
  return (data as { plan_date?: string } | null)?.plan_date ?? fallbackISO;
}
