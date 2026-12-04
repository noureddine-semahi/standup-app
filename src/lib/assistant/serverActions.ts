import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeItemList } from "./scanList";
import { isAlreadyMovedThere, movedAwayIds, planDateOf } from "@/lib/movedTasks";
import {
  walkMaterializedChain,
  filterUnresolvedDescendants,
  findGoalDeleteBlockReason,
  GoalDeleteBlockedError,
  computeStreak,
  findOrphanedContinuationIds,
  computeClosurePoints,
  toISODate,
  addDays,
} from "@/lib/supabase/db";

// Server-side mirrors of a handful of src/lib/supabase/db.ts functions, for
// the assistant's API route (src/app/api/assistant/route.ts) to call against
// a per-request, user-token-scoped Supabase client instead of the browser
// singleton every other function in db.ts is hard-wired to. Deliberately
// NOT a refactor of db.ts itself — that would touch ~80 functions used
// everywhere else in the app for one new caller. Each function here takes
// its client explicitly and reimplements just enough of the matching
// client-side behavior to stay consistent (same tables, same status/event
// logging), skipping the reschedule-materialization side effect that
// getOrCreatePlan normally triggers — that's idempotent and re-runs the
// next time the user actually opens that day's page, so deferring it here
// doesn't lose anything, just delays a call the real page load already makes.
//
// walkMaterializedChain/filterUnresolvedDescendants ARE imported directly
// from db.ts (not reimplemented here) -- they're pure functions with no
// Supabase client reference at all, so unlike every status/table query in
// this file they carry no client-context risk. Reusing them is how the
// reschedule-reconciliation DECISION logic stays in exactly one place
// (db.ts's own cancelOrphanedReschedules) while the I/O around it is still
// done against this file's own per-request client, same as everything else
// here.

type GoalStatus =
  | "not_started"
  | "in_progress"
  | "completed"
  | "attempted"
  | "postponed"
  | "blocked"
  | "canceled"
  | "missed";

const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
  attempted: "Attempted",
  postponed: "Rescheduled",
  blocked: "Blocked",
  canceled: "Canceled",
  missed: "Missed",
};

async function logGoalEvent(
  supabase: SupabaseClient,
  userId: string,
  goalId: string,
  kind: "status_change" | "reviewed" | "rescheduled" | "priority_change",
  label: string
) {
  try {
    await supabase.from("goal_notes").insert({ user_id: userId, goal_id: goalId, note: label, kind });
  } catch {
    // non-fatal, same as the client-side version
  }
}

async function getOrCreatePlanServer(supabase: SupabaseClient, userId: string, planDateISO: string) {
  const { data: existing, error: selErr } = await supabase
    .from("daily_plans")
    .select("*")
    .eq("user_id", userId)
    .eq("plan_date", planDateISO)
    .maybeSingle();
  if (selErr) throw selErr;
  if (existing) return existing;

  const { data: created, error: insErr } = await supabase
    .from("daily_plans")
    .insert({ user_id: userId, plan_date: planDateISO, status: "draft" })
    .select("*")
    .single();
  if (insErr) throw insErr;
  return created;
}

export type AddGoalParams = {
  title: string;
  details?: string | null;
  priority?: number;
  dateISO?: string | null; // omitted -> Backlog
  // Optional checklist created with the goal. Only scheduled goals have checklists
  // (Backlog items don't), so this requires dateISO.
  checklistItems?: unknown;
};

export async function addGoalAction(supabase: SupabaseClient, userId: string, params: AddGoalParams) {
  const title = params.title.trim();
  if (!title) throw new Error("A goal needs a title.");
  const priority = typeof params.priority === "number" && params.priority >= 1 && params.priority <= 5 ? params.priority : 3;
  const checklistItems = normalizeItemList(params.checklistItems);

  if (!params.dateISO) {
    if (checklistItems.length > 0) throw new Error("A checklist needs a day -- the Backlog can't hold one.");
    const { data, error } = await supabase
      .from("goal_backlog")
      .insert({ user_id: userId, title, details: params.details?.trim() || null, priority })
      .select()
      .single();
    if (error) throw error;
    return { kind: "backlog" as const, goal: data };
  }

  const plan = await getOrCreatePlanServer(supabase, userId, params.dateISO);

  const { data: existingGoals, error: existingErr } = await supabase
    .from("goals")
    .select("sort_order")
    .eq("plan_id", plan.id)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (existingErr) throw existingErr;
  const nextSortOrder = existingGoals && existingGoals.length > 0 ? existingGoals[0].sort_order + 1 : 0;

  const { data: created, error: insertErr } = await supabase
    .from("goals")
    .insert({
      user_id: userId,
      plan_id: plan.id,
      title,
      details: params.details?.trim() || null,
      status: "not_started",
      sort_order: nextSortOrder,
      priority,
    })
    .select()
    .single();
  if (insertErr) throw insertErr;

  if (priority === 1) {
    await supabase.from("goals").update({ priority: 2 }).eq("plan_id", plan.id).eq("priority", 1).neq("id", created.id);
  }

  if (checklistItems.length > 0) {
    const { error: checklistErr } = await supabase.from("goal_checklist_items").insert(
      checklistItems.map((text, position) => ({ user_id: userId, goal_id: created.id, text, position }))
    );
    if (checklistErr) {
      // Don't leave a half-made goal behind: the user asked for the task AND its list.
      await supabase.from("goals").delete().eq("id", created.id);
      throw checklistErr;
    }
  }

  return { kind: "scheduled" as const, goal: created, dateISO: params.dateISO, checklistCount: checklistItems.length };
}

/**
 * Server-side mirror of db.ts's cancelOrphanedReschedules() -- same two
 * queries, same decision logic (reused directly via the two pure
 * imports, not reimplemented), just run against this file's own
 * per-request client instead of the browser singleton db.ts is
 * hard-wired to. See updateGoalStatusAction below for why this matters:
 * without it, an Assistant-triggered Completed/Canceled on a previously-
 * rescheduled Task would leave its materialized future continuation(s)
 * active forever, the same bug the canonical db.ts path now closes for
 * every other caller.
 */
async function cancelOrphanedReschedulesAction(supabase: SupabaseClient, userId: string, sourceGoalId: string) {
  const { data: rows, error: lineageErr } = await supabase
    .from("goal_reschedules")
    .select("from_goal_id, materialized_goal_id, materialized_at")
    .eq("materialized", true)
    .not("materialized_goal_id", "is", null)
    .order("materialized_at", { ascending: true });
  if (lineageErr) throw lineageErr;

  const descendantIds = walkMaterializedChain(rows ?? [], sourceGoalId);
  if (descendantIds.length === 0) return;

  const { data: descendantRows, error: statusErr } = await supabase
    .from("goals")
    .select("id, status")
    .in("id", descendantIds);
  if (statusErr) throw statusErr;

  const stillUnresolved = filterUnresolvedDescendants(descendantRows ?? []);

  for (const d of stillUnresolved) {
    const { error: cancelErr } = await supabase.from("goals").update({ status: "canceled" }).eq("id", d.id);
    if (cancelErr) throw cancelErr;
    await logGoalEvent(
      supabase,
      userId,
      d.id,
      "status_change",
      "Automatically canceled — the rescheduled Task it continues was resolved"
    );
  }
}

/**
 * The review side effect shared by every action that settles a task: set reviewed_at, log it, and award the awareness bonus once per plan.
 * Does nothing for a task that is already reviewed.
 */
async function markGoalReviewed(supabase: SupabaseClient, userId: string, goal: { id: string; plan_id: string; reviewed_at: string | null }) {
  if (goal.reviewed_at) return;
  const { error: reviewErr } = await supabase
    .from("goals")
    .update({ reviewed_at: new Date().toISOString() })
    .eq("id", goal.id);
  if (reviewErr) throw reviewErr;
  await logGoalEvent(supabase, userId, goal.id, "reviewed", "Marked as reviewed");

  const { data: plan } = await supabase
    .from("daily_plans")
    .select("id, reviewed_at, awareness_awarded")
    .eq("id", goal.plan_id)
    .maybeSingle();
  if (plan && !plan.reviewed_at && !plan.awareness_awarded) {
    try {
      await supabase.rpc("award_awareness_points", { p_plan_id: plan.id, p_points: 5 });
    } catch {
      // Non-fatal — same as the client-side flow, retried on the next review action.
    }
  }
}

export async function updateGoalStatusAction(
  supabase: SupabaseClient,
  userId: string,
  goalId: string,
  status: GoalStatus,
  blockedReason?: string
) {
  if (status === "blocked" && !(blockedReason ?? "").trim()) {
    throw new Error("Marking a goal Blocked needs a reason.");
  }

  const { data: goal, error: goalErr } = await supabase
    .from("goals")
    .select("id, plan_id, reviewed_at, title, source_payment_account_id")
    .eq("id", goalId)
    .single();
  if (goalErr) throw goalErr;

  // Mirrors selectQuickAction's payment intercept in Today's page: a
  // payment-linked goal needs the actual amount paid confirmed through
  // that dedicated flow (which logs it to the ledger and updates the
  // account balance) before it can complete -- not something the
  // assistant can collect reliably through a chat reply, so it declines
  // rather than silently completing the goal with no amount recorded.
  // The database itself also rejects this as a second line of defense
  // (guard_payment_goal_completion trigger), but failing here first keeps
  // this a clear, specific message instead of a raw SQL error, and skips
  // the reviewed_at/awareness side effects below entirely rather than
  // applying them right before the status update then fails.
  if (status === "completed" && goal.source_payment_account_id) {
    throw new Error(
      `"${goal.title}" is linked to a saved Payment -- please confirm the amount paid from Review Today instead of asking me to complete it.`
    );
  }

  // Mirrors selectQuickAction's review side effect in Today's page: the
  // first status-setting action of the day also marks the goal reviewed
  // and (once, per plan) awards the awareness bonus — skipping this would
  // leave the goal stuck "pending review" and block closing the day even
  // though the assistant just handled it.
  // Pending is "not reviewed yet", so going back to it removes the reviewed mark instead (as Today's page does).
  const pending = status === "not_started";
  if (!pending) await markGoalReviewed(supabase, userId, goal);

  const { error: statusErr } = await supabase.from("goals").update(pending ? { status, reviewed_at: null } : { status }).eq("id", goalId);
  if (statusErr) throw statusErr;
  await logGoalEvent(supabase, userId, goalId, "status_change", `Status changed to ${GOAL_STATUS_LABELS[status] ?? status}`);

  if (status === "blocked") {
    const trimmed = (blockedReason ?? "").trim();
    await supabase.from("goal_notes").insert({ user_id: userId, goal_id: goalId, note: trimmed, kind: "note" });
  }

  // Same canonical reconciliation db.ts's updateGoalStatus() now runs for
  // every other caller -- see cancelOrphanedReschedulesAction above. Wrapped
  // so a reconciliation failure can never change this action's existing
  // success/error behavior or response shape; the primary status update
  // above has already committed by this point regardless.
  if (status === "completed" || status === "canceled") {
    try {
      await cancelOrphanedReschedulesAction(supabase, userId, goalId);
    } catch (e) {
      console.error("Failed to reconcile rescheduled continuations", e);
    }
  }

  return { goalId, title: goal.title as string, status };
}

export async function rescheduleGoalAction(
  supabase: SupabaseClient,
  userId: string,
  goalId: string,
  toDateISO: string,
  fromDateISO: string,
  reason?: string
) {
  const { data: goal, error: goalErr } = await supabase
    .from("goals")
    .select("id, plan_id, reviewed_at, title, details, priority")
    .eq("id", goalId)
    .single();
  if (goalErr) throw goalErr;
  // TASK-RESCHEDULE-16: checked before anything is written.
  if (await isAlreadyMovedThere(supabase, goalId, toDateISO)) return { goalId, title: goal.title as string, toDateISO };
  const planDateISO = await planDateOf(supabase, goal.plan_id, fromDateISO);

  // Rescheduling is a decision about the task, so it counts as reviewing it (on the page a status is always chosen first).
  await markGoalReviewed(supabase, userId, goal);
  const { error: statusErr } = await supabase.from("goals").update({ status: "postponed" }).eq("id", goalId);
  if (statusErr) throw statusErr;

  const trimmedReason = (reason ?? "").trim();

  const { error: logErr } = await supabase.from("goal_reschedules").insert({
    user_id: userId,
    from_goal_id: goalId,
    to_goal_id: goalId, // legacy keep, matches rescheduleGoalToDate
    from_date: planDateISO,
    to_date: toDateISO,
    reason: trimmedReason || null,
    materialized: false,
    materialized_goal_id: null,
    snapshot_title: goal.title,
    snapshot_details: goal.details ?? null,
    snapshot_priority: typeof goal.priority === "number" ? goal.priority : 3,
  });
  if (logErr) throw logErr;

  await logGoalEvent(
    supabase,
    userId,
    goalId,
    "rescheduled",
    `Rescheduled to ${toDateISO}${trimmedReason ? ` — "${trimmedReason}"` : ""}`
  );

  return { goalId, title: goal.title as string, toDateISO };
}

/**
 * Server-side mirror of db.ts's deleteGoal() own pre-delete guard --
 * same findGoalDeleteBlockReason decision function (imported, not
 * reimplemented, same reasoning as walkMaterializedChain/
 * filterUnresolvedDescendants above), just run against this file's own
 * per-request client. Both of this file's hard-delete actions
 * (moveGoalToBacklogAction, removeGoalAction) call this before their
 * `.delete()` -- without it, either would bypass db.ts's protection
 * entirely, since neither goes through deleteGoal() itself.
 */
async function assertGoalDeletable(supabase: SupabaseClient, goalId: string) {
  const [
    { data: rescheduleAsSource, error: rsErr },
    { data: rescheduleAsTarget, error: rtErr },
    { data: assignmentAsSource, error: asErr },
    { data: assignmentAsRecipient, error: arErr },
  ] = await Promise.all([
    supabase.from("goal_reschedules").select("id").eq("from_goal_id", goalId).limit(1),
    supabase.from("goal_reschedules").select("id").eq("materialized_goal_id", goalId).limit(1),
    supabase.from("goal_assignments").select("id").eq("assigner_goal_id", goalId).limit(1),
    supabase.from("goal_assignments").select("id").eq("recipient_goal_id", goalId).limit(1),
  ]);
  if (rsErr) throw rsErr;
  if (rtErr) throw rtErr;
  if (asErr) throw asErr;
  if (arErr) throw arErr;

  const reason = findGoalDeleteBlockReason({
    isRescheduleSource: (rescheduleAsSource ?? []).length > 0,
    isRescheduleTarget: (rescheduleAsTarget ?? []).length > 0,
    isAssignmentSource: (assignmentAsSource ?? []).length > 0,
    isAssignmentRecipient: (assignmentAsRecipient ?? []).length > 0,
  });
  if (reason) throw new GoalDeleteBlockedError(reason);
}

export async function moveGoalToBacklogAction(supabase: SupabaseClient, userId: string, goalId: string) {
  const { data: goal, error: goalErr } = await supabase
    .from("goals")
    .select("id, title, details, priority")
    .eq("id", goalId)
    .single();
  if (goalErr) throw goalErr;

  await assertGoalDeletable(supabase, goalId);

  const { data: created, error: insertErr } = await supabase
    .from("goal_backlog")
    .insert({
      user_id: userId,
      title: goal.title,
      details: goal.details ?? null,
      priority: typeof goal.priority === "number" ? goal.priority : 3,
    })
    .select()
    .single();
  if (insertErr) throw insertErr;

  const { error: deleteErr } = await supabase.from("goals").delete().eq("id", goalId);
  if (deleteErr) throw deleteErr;

  return { title: goal.title as string, backlogGoal: created };
}

/**
 * Mirrors deleteGoal() in db.ts exactly — a plain row delete, now
 * guarded by the same assertGoalDeletable() check above. Tomorrow's own
 * removeGoal() uses this same uniform delete-outright semantics for
 * every position now too (no slot is structurally protected under the
 * locked 3-10 commitment model), so this was never a special case to
 * begin with. If this leaves a plan under 3 goals, the next time that
 * plan's page loads, compactForUI() pads it with blank entry rows (a
 * display/entry convenience only); submission still requires 3+ real
 * Commitments. Notes/checklist/attachment rows cascade-delete with the
 * goal; any attachment's underlying storage file is not cleaned up here,
 * same known limitation as deleteGoal() itself.
 */
export async function removeGoalAction(supabase: SupabaseClient, _userId: string, goalId: string) {
  const { data: goal, error: goalErr } = await supabase.from("goals").select("id, title").eq("id", goalId).single();
  if (goalErr) throw goalErr;

  await assertGoalDeletable(supabase, goalId);

  const { error: deleteErr } = await supabase.from("goals").delete().eq("id", goalId);
  if (deleteErr) throw deleteErr;

  return { title: goal.title as string };
}


type ChecklistRow = { id: string; text: string; is_checked?: boolean; status?: string };

/**
 * Finds which existing checklist rows a spoken item refers to: an exact
 * (case-insensitive) match wins, otherwise a unique row containing the words
 * ("berries" -> "3 bags of frozen berries"). Ambiguous or unknown names go to
 * `unmatched` so the caller can say so instead of guessing.
 */
export function matchChecklistItems(rows: ChecklistRow[], wanted: string[]) {
  const matched = new Map<string, ChecklistRow>();
  const unmatched: string[] = [];
  const ambiguous: { name: string; options: string[] }[] = [];
  for (const w of wanted) {
    const key = w.trim().toLowerCase();
    if (!key) continue;
    const exact = rows.filter((r) => r.text.trim().toLowerCase() === key);
    const contains = rows.filter((r) => r.text.toLowerCase().includes(key));
    const hit = exact.length > 0 ? exact : contains.length === 1 ? contains : [];
    if (hit.length === 0) {
      if (contains.length > 1) ambiguous.push({ name: w, options: contains.map((r) => r.text) });
      else unmatched.push(w);
    }
    for (const r of hit) matched.set(r.id, r);
  }
  return { rows: [...matched.values()], unmatched, ambiguous };
}

export type EditChecklistParams = {
  goalId: string;
  action: "check" | "missing" | "uncheck" | "remove" | "add";
  items?: unknown;
  all?: boolean;
};

/**
 * Checks, unchecks, removes or adds checklist items on an existing goal.
 * Items are named by their text (the model never sees row ids).
 */
export async function editChecklistAction(supabase: SupabaseClient, userId: string, params: EditChecklistParams) {
  const { data: goal, error: goalErr } = await supabase.from("goals").select("id, title, status").eq("id", params.goalId).single();
  if (goalErr) throw goalErr;
  const title = goal.title as string;
  const goalStatus = (goal.status as string) ?? "";
  const named = normalizeItemList(params.items);

  const { data: existing, error: listErr } = await supabase
    .from("goal_checklist_items")
    .select("id, text, is_checked, status, position")
    .eq("goal_id", params.goalId)
    .order("position", { ascending: true });
  if (listErr) throw listErr;
  const rows = (existing ?? []) as (ChecklistRow & { position: number })[];

  if (params.action === "add") {
    const have = new Set(rows.map((r) => r.text.trim().toLowerCase()));
    const fresh = named.filter((t) => !have.has(t.toLowerCase()));
    if (fresh.length === 0) return { title, goalStatus, allDone: false, action: params.action, changed: [] as string[], unmatched: named, ambiguous: [] as { name: string; options: string[] }[] };
    const start = rows.reduce((m, r) => Math.max(m, r.position), -1) + 1;
    const { error } = await supabase
      .from("goal_checklist_items")
      .insert(fresh.map((text, i) => ({ user_id: userId, goal_id: params.goalId, text, position: start + i })));
    if (error) throw error;
    return { title, goalStatus, allDone: false, action: params.action, changed: fresh, unmatched: [] as string[], ambiguous: [] as { name: string; options: string[] }[] };
  }

  let target: ChecklistRow[];
  let unmatched: string[] = [];
  let ambiguous: { name: string; options: string[] }[] = [];
  if (params.all && named.length === 0) {
    target = rows;
  } else {
    const m = matchChecklistItems(rows, named);
    target = m.rows;
    unmatched = m.unmatched;
    ambiguous = m.ambiguous;
  }
  const finished = (changedIds: Set<string>) => {
    // Would every item left on the list now be completed? (A non-empty list only.)
    const left = params.action === "remove" ? rows.filter((r) => !changedIds.has(r.id)) : rows;
    return left.length > 0 && left.every((r) => (params.action === "check" && changedIds.has(r.id)) || (!changedIds.has(r.id) && (r.status === "completed" || (r.status === undefined && r.is_checked))));
  };
  if (target.length === 0) return { title, goalStatus, allDone: false, action: params.action, changed: [] as string[], unmatched, ambiguous };

  const ids = target.map((r) => r.id);
  if (params.action === "remove") {
    const { error } = await supabase.from("goal_checklist_items").delete().in("id", ids);
    if (error) throw error;
  } else {
    // Write status and is_checked together (the DB keeps is_checked = status is 'completed').
    const status = params.action === "check" ? "completed" : params.action === "missing" ? "missing" : "pending";
    const { error } = await supabase
      .from("goal_checklist_items")
      .update({ status, is_checked: status === "completed" })
      .in("id", ids);
    if (error) throw error;
  }
  return { title, goalStatus, allDone: finished(new Set(ids)), action: params.action, changed: target.map((r) => r.text), unmatched, ambiguous };
}


// ── Task editing, notes, and the day actions (close / reopen / save / submit) ──

const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export type EditGoalParams = {
  goalId: string;
  title?: unknown;
  priority?: unknown;
  linkUrl?: unknown; // "" clears
  timeOfDay?: unknown; // "HH:MM", "" clears
  allDay?: unknown;
};

/** Edits a goal's title / priority / link / time in one go, mirroring updateGoalTitle, updateGoalPriority (incl. single-P1 rule) and updateGoalLink. */
export async function editGoalAction(supabase: SupabaseClient, userId: string, params: EditGoalParams) {
  const { data: goal, error: goalErr } = await supabase.from("goals").select("id, plan_id, title").eq("id", params.goalId).single();
  if (goalErr) throw goalErr;

  const patch: Record<string, unknown> = {};
  const changes: string[] = [];

  if (typeof params.title === "string") {
    const title = params.title.trim();
    if (!title) throw new Error("A task title can't be empty.");
    patch.title = title;
    changes.push(`title is now "${title}"`);
  }
  let newPriority: number | null = null;
  if (params.priority !== undefined && params.priority !== null) {
    const p = Number(params.priority);
    if (!Number.isInteger(p) || p < 1 || p > 5) throw new Error("Priority must be a number from 1 to 5.");
    patch.priority = p;
    newPriority = p;
    changes.push(`priority is P${p}`);
  }
  if (typeof params.linkUrl === "string") {
    const raw = params.linkUrl.trim();
    if (!raw) {
      patch.link_url = null;
      changes.push("link removed");
    } else {
      const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
      patch.link_url = url;
      changes.push("link updated");
    }
  }
  if (params.allDay === true) {
    patch.is_all_day = true;
    patch.time_of_day = null;
    changes.push("set to all day");
  } else if (typeof params.timeOfDay === "string") {
    const raw = params.timeOfDay.trim();
    if (!raw) {
      patch.time_of_day = null;
      changes.push("time cleared");
    } else {
      const m = TIME_RE.exec(raw);
      if (!m) throw new Error("A time must look like 14:30 (24-hour HH:MM).");
      patch.time_of_day = `${m[1].padStart(2, "0")}:${m[2]}`;
      patch.is_all_day = false;
      changes.push(`time set to ${patch.time_of_day}`);
    }
  }

  if (Object.keys(patch).length === 0) throw new Error("Nothing to change -- say what to change (title, priority, time or link).");

  const { error } = await supabase.from("goals").update(patch).eq("id", params.goalId);
  if (error) throw error;

  if (newPriority === 1) {
    // At most one P1 per plan: demote any other P1 to P2 (same as enforceSingleP1).
    await supabase.from("goals").update({ priority: 2 }).eq("plan_id", goal.plan_id).eq("priority", 1).neq("id", params.goalId);
  }
  if (newPriority !== null) await logGoalEvent(supabase, userId, params.goalId, "priority_change", `Priority changed to P${newPriority}`);

  return { title: (patch.title as string | undefined) ?? (goal.title as string), changes };
}

/** Adds a note to a goal's Actions & notes (same row the app writes). */
export async function addGoalNoteAction(supabase: SupabaseClient, userId: string, goalId: string, note: unknown) {
  const text = typeof note === "string" ? note.trim() : "";
  if (!text) throw new Error("A note can't be empty.");
  const { data: goal, error: goalErr } = await supabase.from("goals").select("id, title").eq("id", goalId).single();
  if (goalErr) throw goalErr;
  const { error } = await supabase.from("goal_notes").insert({ user_id: userId, goal_id: goalId, note: text, kind: "note" });
  if (error) throw error;
  return { title: goal.title as string };
}

async function planForDate(supabase: SupabaseClient, userId: string, dateISO: string) {
  const { data, error } = await supabase
    .from("daily_plans")
    .select("id, status, reviewed_at, submitted_at")
    .eq("user_id", userId)
    .eq("plan_date", dateISO)
    .maybeSingle();
  if (error) throw error;
  return data as { id: string; status: string | null; reviewed_at: string | null; submitted_at: string | null } | null;
}

async function coveredByPass(supabase: SupabaseClient, userId: string, startISO: string, endISO: string) {
  const { data, error } = await supabase
    .from("streak_pass_uses")
    .select("plan_date")
    .eq("user_id", userId)
    .gte("plan_date", startISO)
    .lte("plan_date", endISO);
  if (error) throw error;
  return new Set((data ?? []).map((r: any) => r.plan_date as string));
}

/** Server mirror of db.ts getStreak() (same reconciliation, same pure helpers), against the request's client. */
async function getStreakServer(supabase: SupabaseClient, userId: string, todayISO: string): Promise<number> {
  const windowStartISO = toISODate(addDays(new Date(`${todayISO}T00:00:00`), -400));
  const [{ data: plans, error: plansErr }, covered] = await Promise.all([
    supabase.from("daily_plans").select("id, plan_date, reviewed_at, cleared_at").eq("user_id", userId).gte("plan_date", windowStartISO).lte("plan_date", todayISO),
    coveredByPass(supabase, userId, windowStartISO, todayISO),
  ]);
  if (plansErr) throw plansErr;

  const reviewedDates = new Set((plans ?? []).filter((p: any) => !!p.reviewed_at).map((p: any) => p.plan_date as string));
  const planIds = (plans ?? []).map((p: any) => p.id);
  if (planIds.length > 0) {
    const { data: goals, error: goalsErr } = await supabase.from("goals").select("id, plan_id, status, reviewed_at").in("plan_id", planIds);
    if (goalsErr) throw goalsErr;
    let goalsData = (goals ?? []) as any[];
    const canceledIds = new Set(goalsData.filter((g) => g.status === "canceled").map((g) => g.id));
    if (canceledIds.size > 0) {
      const { data: edgeRows } = await supabase
        .from("goal_reschedules")
        .select("from_goal_id, materialized_goal_id")
        .eq("materialized", true)
        .in("materialized_goal_id", Array.from(canceledIds));
      const edges = (edgeRows ?? []) as any[];
      if (edges.length > 0) {
        const sourceIds = [...new Set(edges.map((e) => e.from_goal_id))];
        const { data: sourceRows } = await supabase.from("goals").select("id, status").in("id", sourceIds);
        const sourceStatusById = new Map((sourceRows ?? []).map((g: any) => [g.id, g.status as string]));
        const orphanIds = findOrphanedContinuationIds(edges, sourceStatusById);
        if (orphanIds.size > 0) goalsData = goalsData.filter((g) => !orphanIds.has(g.id));
      }
    }
    const byPlan = new Map<string, any[]>();
    for (const g of goalsData) (byPlan.get(g.plan_id) ?? byPlan.set(g.plan_id, []).get(g.plan_id)!).push(g);
    for (const plan of (plans ?? []) as any[]) {
      if (reviewedDates.has(plan.plan_date)) continue;
      if (plan.cleared_at) {
        reviewedDates.add(plan.plan_date);
        continue;
      }
      const planGoals = byPlan.get(plan.id) ?? [];
      if (planGoals.length > 0 && planGoals.every((g) => g.status === "postponed" || !!g.reviewed_at)) reviewedDates.add(plan.plan_date);
    }
  }
  for (const d of covered) reviewedDates.add(d);
  return computeStreak(reviewedDates, todayISO);
}

/**
 * Closes today -- the same rules and points as the Today page's "Slide to Finish": every task must have a
 * status (tasks handed off exclusively and accepted are exempt) and none can still be in progress.
 */
export async function closeDayAction(supabase: SupabaseClient, userId: string, todayISO: string) {
  const plan = await planForDate(supabase, userId, todayISO);
  if (!plan) throw new Error("There's no plan for today to close.");
  if (plan.status === "locked") throw new Error("Today is locked.");
  if (plan.reviewed_at) throw new Error("Today is already closed.");
  const covered = await coveredByPass(supabase, userId, todayISO, todayISO);
  if (covered.has(todayISO)) throw new Error("Today is already covered by a streak pass.");

  const { data: goals, error: goalsErr } = await supabase.from("goals").select("id, title, status, reviewed_at").eq("plan_id", plan.id);
  if (goalsErr) throw goalsErr;
  const list = (goals ?? []) as { id: string; title: string; status: string; reviewed_at: string | null }[];

  let handedOff = new Set<string>();
  if (list.length > 0) {
    const { data: assigns } = await supabase
      .from("goal_assignments")
      .select("assigner_goal_id, assignment_type, status")
      .in("assigner_goal_id", list.map((g) => g.id));
    handedOff = new Set((assigns ?? []).filter((a: any) => a.assignment_type === "exclusive" && a.status === "accepted").map((a: any) => a.assigner_goal_id));
  }
  const reviewable = list.filter((g) => !handedOff.has(g.id));
  // A rescheduled (postponed) task has had its decision made even if an older reschedule never stamped reviewed_at.
  const pending = reviewable.filter((g) => !g.reviewed_at && g.status !== "postponed");
  const inProgress = reviewable.filter((g) => g.status === "in_progress");
  const names = (xs: { title: string }[]) => xs.slice(0, 5).map((g) => `"${g.title}"`).join(", ") + (xs.length > 5 ? ` and ${xs.length - 5} more` : "");
  if (list.length > 0 && pending.length > 0) throw new Error(`Review every task before closing the day. Still needs a status: ${names(pending)}.`);
  if (inProgress.length > 0) throw new Error(`Nothing can still be in progress when you close the day: ${names(inProgress)}.`);

  const streakBeforeToday = await getStreakServer(supabase, userId, todayISO);
  const closurePoints = computeClosurePoints(streakBeforeToday);
  const { data, error: rpcErr } = await supabase.rpc("award_closure_points", { p_plan_id: plan.id, p_points: closurePoints });
  if (rpcErr) throw rpcErr;
  const row = Array.isArray(data) ? data[0] : data;
  // The RPC awards points but doesn't set reviewed_at -- do that explicitly, like the page does.
  const { error: upErr } = await supabase.from("daily_plans").update({ reviewed_at: new Date().toISOString() }).eq("id", plan.id);
  if (upErr) throw upErr;
  return { awarded: !!row?.success, points: closurePoints };
}

/** Reopens a closed day (clears reviewed_at only -- goals keep their reviewed state, as on the page). */
export async function reopenDayAction(supabase: SupabaseClient, userId: string, todayISO: string) {
  const plan = await planForDate(supabase, userId, todayISO);
  if (!plan) throw new Error("There's no plan for today.");
  if (!plan.reviewed_at) throw new Error("Today isn't closed, so there's nothing to reopen.");
  const { error } = await supabase.from("daily_plans").update({ reviewed_at: null }).eq("id", plan.id);
  if (error) throw error;
}

const PLAN_MIN = 3;
const PLAN_MAX = 10;

async function readyToPlan(supabase: SupabaseClient, userId: string, planDateISO: string) {
  const plan = await planForDate(supabase, userId, planDateISO);
  if (!plan) throw new Error("There's no plan for tomorrow yet -- add a task first.");
  if (plan.status === "locked") throw new Error("That plan is locked.");

  // Same gate as the Plan Tomorrow page: the previous day must be closed (or empty / pass-covered).
  const prevISO = toISODate(addDays(new Date(`${planDateISO}T00:00:00`), -1));
  const prev = await planForDate(supabase, userId, prevISO);
  if (prev && !prev.reviewed_at) {
    const covered = await coveredByPass(supabase, userId, prevISO, prevISO);
    if (!covered.has(prevISO)) {
      const { data: prevGoals } = await supabase.from("goals").select("id").eq("plan_id", prev.id).limit(1);
      if ((prevGoals ?? []).length > 0) throw new Error("Close today first -- tomorrow's plan unlocks once today is closed.");
    }
  }

  const { data: goals, error } = await supabase.from("goals").select("id, title, status").eq("plan_id", plan.id);
  if (error) throw error;
  // Counted like the page: rescheduled-away and canceled rows are history, not part of the plan.
  const rows = (goals ?? []) as { id: string; title: string | null; status: string }[];
  const moved = await movedAwayIds(supabase, rows);
  const count = rows.filter((g) => (g.title ?? "").trim().length > 0 && g.status !== "canceled" && !moved.has(g.id)).length;
  if (count < PLAN_MIN) throw new Error(`You need at least ${PLAN_MIN} tasks in tomorrow's plan (you have ${count}).`);
  if (count > PLAN_MAX) throw new Error(`A plan can hold at most ${PLAN_MAX} tasks (you have ${count}).`);
  return { plan, count };
}

/**
 * "Save plan": everything the Assistant adds or edits is written straight to the plan, so there is nothing
 * left to flush. This checks the plan is valid and reports it (it can't set the page's own saved latch,
 * which is a hash of the page's in-memory state).
 */
export async function savePlanAction(supabase: SupabaseClient, userId: string, tomorrowISO: string) {
  const { count } = await readyToPlan(supabase, userId, tomorrowISO);
  return { count };
}

/** Submits tomorrow's plan: >=3 tasks, status submitted, planning points -- same as the page. No hash is recorded, which the page treats as "submitted before tracking" (a plain submitted plan). */
export async function submitPlanAction(supabase: SupabaseClient, userId: string, tomorrowISO: string) {
  const { plan, count } = await readyToPlan(supabase, userId, tomorrowISO);
  const { error } = await supabase
    .from("daily_plans")
    .update({ status: "submitted", submitted_at: new Date().toISOString(), submitted_hash: null })
    .eq("id", plan.id);
  if (error) throw error;
  let awarded = false;
  try {
    const { data } = await supabase.rpc("award_planning_points", { p_plan_id: plan.id, p_points: 5 });
    const row = Array.isArray(data) ? data[0] : data;
    awarded = !!row?.success;
  } catch {
    // the submission itself succeeded; points are a bonus
  }
  return { count, awarded };
}
