// TASK-IMPORT-01B: saving a reviewed list of lines as Tasks or checklist items. No UI here.
// Every rule is checked again at save time, and nothing is written until all of them pass.
import { supabase } from "@/lib/supabase/client";
import { withoutMovedRows } from "@/lib/movedTasks";
import {
  addChecklistItems,
  deleteGoal,
  getCurrentUserId,
  getMyGoalAssignments,
  getOrCreatePlan,
  getStreakPassCoveredDates,
  upsertGoals,
  type GoalStatus,
} from "@/lib/supabase/db";
import { DEFAULT_PRIORITY, MAX_GOALS } from "@/lib/goalLogic";
import { SCAN_MAX_ITEMS, SCAN_MAX_ITEM_LENGTH } from "@/lib/assistant/scanList";

export type ImportRequest =
  /** Each line becomes its own Task on the date. */
  | { mode: "tasks"; dateISO: string; items: string[] }
  /** One new Task on the date, holding the lines as its checklist. */
  | { mode: "checklist"; dateISO: string; title: string; items: string[] }
  /** The lines are added to the checklist of a Task that is already on the date. */
  | { mode: "append"; dateISO: string; goalId: string; items: string[] };

export type ImportResult = { mode: ImportRequest["mode"]; dateISO: string; count: number; goalId?: string };

export type ImportErrorCode =
  | "empty" // no line with text in it
  | "tooMany" // more lines than a scan can produce
  | "title" // checklist mode without a Task title
  | "past"
  | "locked"
  | "closed" // the day has been finished (or covered by a streak pass)
  | "limit" // over the daily Task maximum; `remaining` says how many still fit
  | "missing" // the chosen Task is gone or can't be changed
  | "busy" // another import is still saving
  | "checklist" // the checklist could not be saved; the new Task was removed again
  | "cleanup"; // ...and removing it failed too, so an empty Task is left behind

export class TaskImportError extends Error {
  constructor(
    public code: ImportErrorCode,
    public remaining?: number,
    cause?: unknown
  ) {
    super(`Task import failed: ${code}`, { cause });
    this.name = "TaskImportError";
  }
}

export type ImportDay = {
  /** Why nothing can be added to this date, or null when something can. */
  blocked: "past" | "locked" | "closed" | null;
  /** How many more Tasks fit under the daily maximum. */
  remaining: number;
  /** Tasks whose checklist may be added to. */
  tasks: { id: string; title: string }[];
};

type DayGoal = { id: string; title: string; status: GoalStatus; sort_order: number };

async function readGoals(planId: string): Promise<DayGoal[]> {
  const { data, error } = await supabase.from("goals").select("id,title,status,sort_order").eq("plan_id", planId).order("sort_order", { ascending: true });
  if (error) throw error;
  return (data ?? []) as DayGoal[];
}

/** Read-only: looking at a date never creates its plan. */
export async function loadImportDay(dateISO: string, todayISO: string): Promise<ImportDay> {
  if (dateISO < todayISO) return { blocked: "past", remaining: 0, tasks: [] };
  const userId = await getCurrentUserId();
  const { data: plan, error } = await supabase.from("daily_plans").select("id,status,reviewed_at").eq("user_id", userId).eq("plan_date", dateISO).maybeSingle();
  if (error) throw error;
  // A streak pass closes a day the moment it is today, as on the Today page.
  const covered = dateISO === todayISO && (await getStreakPassCoveredDates(todayISO, todayISO)).has(todayISO);
  const blocked = plan?.status === "locked" ? "locked" : plan?.reviewed_at || covered ? "closed" : null;
  if (blocked) return { blocked, remaining: 0, tasks: [] };
  let goals = plan ? await readGoals(plan.id as string) : [];
  // An upcoming day's list no longer shows what was rescheduled off it, so it doesn't count against the maximum there.
  if (dateISO > todayISO) goals = await withoutMovedRows(supabase, goals, new Set());
  return { blocked: null, remaining: Math.max(0, MAX_GOALS - goals.length), tasks: await editableTasks(goals) };
}

/** Not rescheduled away, and not handed to someone who accepted it: the pages make both read-only. */
async function editableTasks(goals: DayGoal[]) {
  if (goals.length === 0) return [];
  const handedOff = new Set(
    (await getMyGoalAssignments()).filter((a) => a.direction === "assigned" && a.status === "accepted").map((a) => a.assignerGoalId)
  );
  return goals.filter((g) => g.status !== "postponed" && !handedOff.has(g.id)).map((g) => ({ id: g.id, title: g.title }));
}

const cleanLines = (items: string[]) => items.map((x) => x.replace(/\s+/g, " ").trim().slice(0, SCAN_MAX_ITEM_LENGTH)).filter(Boolean);

async function save(request: ImportRequest, todayISO: string): Promise<ImportResult> {
  const { mode, dateISO } = request;
  const lines = cleanLines(request.items);
  if (lines.length === 0) throw new TaskImportError("empty");
  if (lines.length > SCAN_MAX_ITEMS) throw new TaskImportError("tooMany");
  const title = request.mode === "checklist" ? cleanLines([request.title])[0] : undefined;
  if (request.mode === "checklist" && !title) throw new TaskImportError("title");
  const needed = mode === "tasks" ? lines.length : mode === "checklist" ? 1 : 0;

  const assertFits = (day: ImportDay) => {
    if (day.blocked) throw new TaskImportError(day.blocked);
    if (needed > day.remaining) throw new TaskImportError("limit", day.remaining);
  };
  const day = await loadImportDay(dateISO, todayISO);
  assertFits(day);

  if (request.mode === "append") {
    if (!day.tasks.some((t) => t.id === request.goalId)) throw new TaskImportError("missing");
    await addChecklistItems(request.goalId, lines);
    return { mode, dateISO, count: lines.length, goalId: request.goalId };
  }

  // Creating the plan can bring rescheduled Tasks onto the date, so the room is counted again afterwards.
  const plan = await getOrCreatePlan(dateISO);
  assertFits(await loadImportDay(dateISO, todayISO));
  const before = await readGoals(plan.id);
  const first = before.reduce((max, g) => Math.max(max, g.sort_order + 1), 0);
  const titles = request.mode === "tasks" ? lines : [title!];
  // One insert for all of them: either every Task is created or none is.
  const saved = await upsertGoals(
    plan.id,
    titles.map((t, i) => ({ title: t, sort_order: first + i, priority: DEFAULT_PRIORITY, status: "not_started" as GoalStatus }))
  );
  if (request.mode === "tasks") return { mode, dateISO, count: titles.length };

  const known = new Set(before.map((g) => g.id));
  const created = saved.filter((g) => !known.has(g.id) && g.title === title).at(-1);
  if (!created) throw new TaskImportError("checklist");
  try {
    await addChecklistItems(created.id, lines);
  } catch (e) {
    // The user asked for the Task and its list: don't leave half of that behind.
    try {
      await deleteGoal(created.id);
    } catch {
      throw new TaskImportError("cleanup", undefined, e);
    }
    throw new TaskImportError("checklist", undefined, e);
  }
  return { mode, dateISO, count: lines.length, goalId: created.id };
}

let saving: { key: string; promise: Promise<ImportResult> } | null = null;

/** Saves once: asking again while the same import is still saving returns that same save. */
export function importTasks(request: ImportRequest, todayISO: string): Promise<ImportResult> {
  const key = JSON.stringify(request);
  if (saving) return saving.key === key ? saving.promise : Promise.reject(new TaskImportError("busy"));
  const promise = save(request, todayISO).finally(() => {
    saving = null;
  });
  saving = { key, promise };
  return promise;
}
