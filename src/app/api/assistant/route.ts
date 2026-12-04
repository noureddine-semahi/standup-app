import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { computeUsageState, hasUsesRemaining, remainingUses, ASSISTANT_FREE_CAP } from "@/lib/assistant/usage";
import { getActiveProvider, getProviderApiKeyEnvVar, callProvider } from "@/lib/assistant/providers";
import { normalizeItemList } from "@/lib/assistant/scanList";
import {
  addGoalAction,
  updateGoalStatusAction,
  rescheduleGoalAction,
  moveGoalToBacklogAction,
  removeGoalAction,
  editChecklistAction,
  editGoalAction,
  addGoalNoteAction,
  closeDayAction,
  reopenDayAction,
  savePlanAction,
  submitPlanAction,
} from "@/lib/assistant/serverActions";
import { asksForPending, describeAction } from "@/lib/assistant/intentGuard";
import { reviewAction } from "@/lib/assistant/actionDetails";

type GoalContext = { id: string; title: string; status: string; priority?: number; time_of_day?: string | null; checklist?: { text: string; status: string }[] };

// Attaches each goal's checklist (text + checked) so the model can resolve "check off the milk".
async function withChecklists(supabase: SupabaseClient, goals: GoalContext[]): Promise<GoalContext[]> {
  if (goals.length === 0) return goals;
  const { data } = await supabase
    .from("goal_checklist_items")
    .select("goal_id, text, is_checked, status, position")
    .in("goal_id", goals.map((g) => g.id))
    .order("position", { ascending: true });
  const byGoal = new Map<string, { text: string; status: string }[]>();
  for (const r of (data ?? []) as any[]) {
    const list = byGoal.get(r.goal_id) ?? [];
    list.push({ text: r.text, status: r.status ?? (r.is_checked ? "completed" : "pending") });
    byGoal.set(r.goal_id, list);
  }
  return goals.map((g) => (byGoal.has(g.id) ? { ...g, checklist: byGoal.get(g.id) } : g));
}
type ToolCall = { name: string; input: Record<string, any> };

/** Actually applies a tool call and returns its human-readable result. Shared by the normal (LLM-decided) path and the confirmed-delete path, since remove_goal never executes straight off a model decision — see the confirmation flow below. */
async function executeAction(supabase: SupabaseClient, userId: string, todayISO: string, tomorrowISO: string, toolUse: ToolCall, outcome: { unchanged?: true } = {}): Promise<string> {
  if (toolUse.name === "add_goal") {
    const hasChecklist = normalizeItemList(toolUse.input.checklist_items).length > 0;
    // The Backlog can't hold a checklist, so a goal with a list and no day goes on today.
    const dateISO: string | null = toolUse.input.date_iso ?? (hasChecklist ? todayISO : null);
    const result = await addGoalAction(supabase, userId, {
      title: toolUse.input.title,
      details: toolUse.input.details,
      priority: toolUse.input.priority,
      dateISO,
      checklistItems: toolUse.input.checklist_items,
    });
    if (result.kind === "backlog") return `Added "${result.goal.title}" to your Backlog.`;
    const withList = result.checklistCount > 0 ? ` with ${result.checklistCount} checklist item${result.checklistCount === 1 ? "" : "s"}` : "";
    return `Added "${result.goal.title}" to ${result.dateISO}${withList}.`;
  }
  if (toolUse.name === "update_goal_status") {
    const result = await updateGoalStatusAction(
      supabase,
      userId,
      toolUse.input.goal_id,
      toolUse.input.status,
      toolUse.input.blocked_reason
    );
    return `Marked "${result.title}" as ${result.status.replace("_", " ")}.`;
  }
  if (toolUse.name === "reschedule_goal") {
    const result = await rescheduleGoalAction(
      supabase,
      userId,
      toolUse.input.goal_id,
      toolUse.input.to_date_iso,
      todayISO,
      toolUse.input.reason
    );
    return `Rescheduled "${result.title}" to ${result.toDateISO}.`;
  }
  if (toolUse.name === "move_goal_to_backlog") {
    const result = await moveGoalToBacklogAction(supabase, userId, toolUse.input.goal_id);
    return `Moved "${result.title}" to your Backlog.`;
  }
  if (toolUse.name === "edit_goal") {
    const result = await editGoalAction(supabase, userId, {
      goalId: toolUse.input.goal_id,
      title: toolUse.input.title,
      priority: toolUse.input.priority,
      linkUrl: toolUse.input.link_url,
      timeOfDay: toolUse.input.time_of_day,
      allDay: toolUse.input.all_day,
    });
    return `Updated "${result.title}": ${result.changes.join(", ")}.`;
  }
  if (toolUse.name === "add_goal_note") {
    const result = await addGoalNoteAction(supabase, userId, toolUse.input.goal_id, toolUse.input.note);
    return `Added a note to "${result.title}".`;
  }
  if (toolUse.name === "close_day") {
    const result = await closeDayAction(supabase, userId, todayISO);
    return result.awarded ? `Closed today. +${result.points} points.` : "Closed today (the closing points were already earned for this day).";
  }
  if (toolUse.name === "reopen_day") {
    await reopenDayAction(supabase, userId, todayISO);
    return "Reopened today.";
  }
  if (toolUse.name === "save_plan") {
    const result = await savePlanAction(supabase, userId, tomorrowISO);
    return `Tomorrow's plan is saved (${result.count} tasks). Say "submit the plan" when you're ready.`;
  }
  if (toolUse.name === "submit_plan") {
    const result = await submitPlanAction(supabase, userId, tomorrowISO);
    return `Submitted tomorrow's plan (${result.count} tasks).${result.awarded ? " +5 planning points." : ""}`;
  }
  if (toolUse.name === "edit_checklist") {
    const result = await editChecklistAction(supabase, userId, {
      goalId: toolUse.input.goal_id,
      action: toolUse.input.action,
      items: toolUse.input.items,
      all: toolUse.input.all === true,
    });
    // Only an explicit request completes the task itself; otherwise just offer when the list is finished.
    let completedTask = false;
    if (toolUse.input.complete_goal === true && result.goalStatus !== "completed" && result.action !== "add") {
      await updateGoalStatusAction(supabase, userId, toolUse.input.goal_id, "completed");
      completedTask = true;
    }
    const list = (xs: string[]) => xs.map((x) => `"${x}"`).join(", ");
    // An ambiguous name is a question for the user, not a guess: nothing is changed for it.
    const askWhich = result.ambiguous
      .map((a) => `"${a.name}" matches ${a.options.map((o) => `"${o}"`).join(" and ")} -- which one?`)
      .join(" ");
    if (result.changed.length === 0) {
      if (!completedTask) outcome.unchanged = true; // nothing was written, so the app must not announce a change
      const notFound = result.unmatched.length ? `I couldn't find ${list(result.unmatched)} on "${result.title}"'s checklist. ` : "";
      return `${notFound}${askWhich}`.trim() || `Nothing to change on "${result.title}"'s checklist.`;
    }
    const verb = { check: "Checked off", missing: "Marked missing", uncheck: "Unchecked", remove: "Removed", add: "Added" }[result.action as "check" | "missing" | "uncheck" | "remove" | "add"];
    const prep = result.action === "add" ? "to" : result.action === "remove" ? "from" : "on";
    const miss = result.unmatched.length ? ` Couldn't find ${list(result.unmatched)}.` : "";
    const finish = completedTask
      ? ` Marked "${result.title}" as completed.`
      : result.allDone && result.goalStatus !== "completed"
        ? ` Every item is done -- say "mark ${result.title} completed" to finish the task.`
        : "";
    return `${verb} ${list(result.changed)} ${prep} "${result.title}".${miss}${askWhich ? ` ${askWhich}` : ""}${finish}`;
  }
  if (toolUse.name === "remove_goal") {
    const result = await removeGoalAction(supabase, userId, toolUse.input.goal_id);
    return `Deleted "${result.title}".`;
  }
  throw new Error("Unknown action.");
}

export async function POST(req: NextRequest) {
  // ASSISTANT_PROVIDER=gemini (default, free tier, current) or "anthropic"
  // (better tool-use reliability, no free tier — the target once this is
  // profitable enough to justify the cost). See src/lib/assistant/providers.ts.
  const provider = getActiveProvider();
  const apiKeyEnvVar = getProviderApiKeyEnvVar(provider);
  const apiKey = process.env[apiKeyEnvVar];
  if (!apiKey) {
    return NextResponse.json(
      { message: `The assistant isn't configured yet — no ${apiKeyEnvVar} is set on the server.` },
      { status: 503 }
    );
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const accessToken = authHeader.replace(/^Bearer\s+/i, "");
  if (!accessToken) {
    return NextResponse.json({ message: "Not signed in." }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.json({ message: "Server misconfigured (missing Supabase env vars)." }, { status: 500 });
  }

  // Request-scoped client, authenticated as the calling user via their own
  // access token — this project has no service-role key, so this is the
  // only way a server route can act as a specific user while still going
  // through RLS exactly like the browser client does.
  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData.user) {
    return NextResponse.json({ message: "Not signed in." }, { status: 401 });
  }
  const userId = userData.user.id;

  let body: {
    message?: string;
    todayISO?: string;
    tomorrowISO?: string;
    confirmedAction?: ToolCall;
    // The previous exchange, sent only when the assistant's last reply was a question, so a short answer ("the cottage one") has context.
    history?: { user?: unknown; assistant?: unknown };
    // The task the immediately preceding request changed: what "it" may refer to.
    recentGoalId?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: "Invalid request." }, { status: 400 });
  }

  const todayISO = body.todayISO;
  const tomorrowISO = body.tomorrowISO;
  if (!todayISO || !tomorrowISO) {
    return NextResponse.json({ message: "Missing date context." }, { status: 400 });
  }

  const userMessage = (body.message ?? "").trim();
  if (!body.confirmedAction && !userMessage) {
    return NextResponse.json({ message: "Missing message." }, { status: 400 });
  }

  // --- Usage cap: checked and (if needed) reset before any paid API call ---
  const { data: profile, error: profileErr } = await supabase
    .from("profiles")
    .select("assistant_uses_this_period, assistant_period_reset_at")
    .eq("id", userId)
    .single();
  if (profileErr) {
    return NextResponse.json({ message: profileErr.message }, { status: 500 });
  }

  const usage = computeUsageState(profile, new Date());
  if (usage.didReset) {
    await supabase
      .from("profiles")
      .update({ assistant_uses_this_period: usage.uses, assistant_period_reset_at: usage.resetAt })
      .eq("id", userId);
  }

  if (!hasUsesRemaining(usage.uses)) {
    return NextResponse.json(
      {
        message: `You've used all ${ASSISTANT_FREE_CAP} free assistant actions for this period. It resets ${new Date(usage.resetAt).toLocaleDateString()}.`,
        remaining: 0,
      },
      { status: 429 }
    );
  }

  // --- A previously-confirmed delete: skip the model entirely, just apply it ---
  if (body.confirmedAction) {
    try {
      const outcome: { unchanged?: true } = {};
      const resultMessage = await executeAction(supabase, userId, todayISO, tomorrowISO, body.confirmedAction, outcome);
      const newUses = usage.uses + 1;
      await supabase.from("profiles").update({ assistant_uses_this_period: newUses }).eq("id", userId);
      return NextResponse.json({
        message: resultMessage,
        actionTaken: body.confirmedAction.name,
        goalId: body.confirmedAction.input?.goal_id,
        ...outcome,
        remaining: remainingUses(newUses),
      });
    } catch (e: any) {
      return NextResponse.json(
        { message: e?.message ?? "Something went wrong applying that.", actionFailed: body.confirmedAction.name, remaining: remainingUses(usage.uses) },
        { status: 500 }
      );
    }
  }

  // --- Context the model needs to resolve "my workout" etc. to a real goal id ---
  const { data: todayPlan } = await supabase.from("daily_plans").select("id").eq("user_id", userId).eq("plan_date", todayISO).maybeSingle();
  const { data: tomorrowPlan } = await supabase.from("daily_plans").select("id").eq("user_id", userId).eq("plan_date", tomorrowISO).maybeSingle();

  const [todayGoalsRes, tomorrowGoalsRes] = await Promise.all([
    todayPlan
      ? supabase.from("goals").select("id, title, status, priority, time_of_day").eq("plan_id", todayPlan.id)
      : Promise.resolve({ data: [] as GoalContext[] }),
    tomorrowPlan
      ? supabase.from("goals").select("id, title, status, priority, time_of_day").eq("plan_id", tomorrowPlan.id)
      : Promise.resolve({ data: [] as GoalContext[] }),
  ]);

  const [todayGoals, tomorrowGoals] = await Promise.all([
    withChecklists(supabase, (todayGoalsRes.data ?? []) as GoalContext[]),
    withChecklists(supabase, (tomorrowGoalsRes.data ?? []) as GoalContext[]),
  ]);

  const clip = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 600) : "");
  const prevUser = clip(body.history?.user);
  const prevAssistant = clip(body.history?.assistant);

  const systemPrompt = [
    `Today's date is ${todayISO}. Tomorrow is ${tomorrowISO}.`,
    `Today's goals: ${todayGoals.length === 0 ? "(none)" : JSON.stringify(todayGoals)}`,
    `Tomorrow's goals: ${tomorrowGoals.length === 0 ? "(none)" : JSON.stringify(tomorrowGoals)}`,
    `You are Stan Ding (Stan for short), the StandUp AI Assistant -- "Stan Dup" is the playful nickname for StandUp. Be friendly, approachable and concise, with the occasional light witty touch that never gets in the way; stay professional and focused on helping the user get around StandUp, manage their Tasks and reach their goals. If (and only if) asked your name or who you are, answer in character, e.g. "The name's Ding. Stan Ding. Your Stan Dup AI Assistant!". Don't introduce yourself otherwise or repeat yourself. Never say or imply you did something unless a tool call actually did it -- if you didn't call a tool, say you haven't done it yet or ask what's needed.`,
    `You help the user quickly add goals or act on existing ones by calling exactly one tool per request.`,
    `Call a tool only when the new message itself asks for that action. Greetings, goodbyes, thanks, questions, and unclear or garbled words (it may be mis-heard speech) get a short plain reply and no tool.`,
    `"Pending" and "not started" both mean the status not_started.`,
    `A goal with status "postponed" was rescheduled off that day: don't count or list it as one of that day's tasks.`,
    `If the user's request to update/reschedule/move a goal doesn't clearly match exactly one goal from the lists above, don't guess — reply with plain text asking which goal they mean, and don't call a tool.`,
    `If marking a goal "blocked" and the user hasn't given a reason, ask for one in plain text instead of calling the tool.`,
    `Use remove_goal only when the user explicitly asks to remove/delete/get rid of a goal entirely. Use move_goal_to_backlog when they say they're not sure they'll get to it, want to postpone deciding, or want to unschedule it without deleting it.`,
    `When the request includes a list of things (shopping, packing, steps) alongside a task, keep the goal title short and pass the list as checklist_items — never cram the list into the title. A checklist needs a day, so if none is given use today, not the Backlog.`,
    `Goals may include a "checklist". Each checklist item has a status: pending, completed or missing. To check off, mark missing (couldn't find it / out of stock), uncheck, remove or add items on an existing goal, call edit_checklist with that goal's id and the item names; to finish the whole goal use update_goal_status instead -- or, when the user wants both in one request ("check everything and mark it done"), set complete_goal=true on edit_checklist.`,
    `For edit_checklist, pass item names exactly as the user said them and never expand one name into several items on your own -- if "cheese" could be two items, pass "cheese" and let the app ask which one. Only act on several items when the user named each of them (or said "all"). If a request is ambiguous (several goals or checklist items could match), don't guess: ask one short question that names the options, e.g. 'Do you mean "Cottage Cheese" or "Fat free Cheese"?'.`,
    ...(prevUser && prevAssistant
      ? [`Earlier the user asked: "${prevUser}" and you replied: "${prevAssistant}". Their new message is most likely the answer to that question: combine the two and act on the original request.`]
      : []),
    `You can also rename a goal, change its priority or time or link (edit_goal), add a note (add_goal_note), and run the day actions: close_day finishes today, reopen_day reopens it, save_plan and submit_plan handle tomorrow's plan. Use a day action only when the user asks for it; if the app refuses (e.g. tasks still need a status), just relay what it says.`,
    `Keep any plain-text reply short — one or two sentences.`,
  ].join("\n");

  // --- Call the active provider — both return the same normalized shape ---
  let providerResult: { toolCall: { name: string; input: Record<string, any> } | null; text: string };
  try {
    providerResult = await callProvider(provider, apiKey, systemPrompt, userMessage);
  } catch (e: any) {
    return NextResponse.json({ message: e?.message ?? "Couldn't reach the assistant." }, { status: 502 });
  }

  let toolUse = providerResult.toolCall;

  if (!toolUse) {
    // The model asked a clarifying question or just responded in text —
    // no action taken, so no usage counted against the cap.
    return NextResponse.json({
      message: providerResult.text || "I didn't understand that — could you rephrase?",
      remaining: remainingUses(usage.uses),
    });
  }

  // --- STAN-SAFETY-14: the user's own words decide whether the model's choice may run ---
  const goals = [...todayGoals, ...tomorrowGoals];
  if (toolUse.name === "update_goal_status" && asksForPending(userMessage)) {
    toolUse = { ...toolUse, input: { ...toolUse.input, status: "not_started" } };
  }
  const review = reviewAction({
    todayISO,
    tool: toolUse.name,
    input: toolUse.input,
    message: userMessage,
    goals,
    history: prevUser && prevAssistant ? { user: prevUser, assistant: prevAssistant } : undefined,
    recentGoalId: typeof body.recentGoalId === "string" ? body.recentGoalId : undefined,
  });
  // Only what survived the review is shown, offered or run.
  const { verdict } = review;
  toolUse = { ...toolUse, input: review.input };
  if (verdict === "refuse") {
    return NextResponse.json({
      message: "I haven't changed anything. Tell me what to do and which task, for example: mark \"Gym\" completed.",
      remaining: remainingUses(usage.uses),
    });
  }
  if (verdict === "confirm" && toolUse.name !== "remove_goal") {
    return NextResponse.json({
      message: `${describeAction(toolUse.name, toolUse.input, goals)} Nothing has changed yet.`,
      requiresConfirmation: true,
      confirmAction: toolUse,
      remaining: remainingUses(usage.uses),
    });
  }

  // --- remove_goal is permanently destructive and the only one of the 5
  // tools that can't be undone (add/status/reschedule/backlog can all be
  // reversed by another request) — so it never executes straight off a
  // model decision. Ask the client to confirm first; nothing happens, and
  // no usage is counted, until the user explicitly confirms and the client
  // resends this exact tool call as body.confirmedAction above. ---
  if (toolUse.name === "remove_goal") {
    const { data: goal } = await supabase.from("goals").select("title").eq("id", toolUse.input.goal_id).maybeSingle();
    return NextResponse.json({
      message: `Delete "${goal?.title ?? "this goal"}"? This can't be undone.`,
      requiresConfirmation: true,
      confirmAction: toolUse,
      remaining: remainingUses(usage.uses),
    });
  }

  // --- Execute the chosen action, then count it against the cap ---
  try {
    const outcome: { unchanged?: true } = {};
    let resultMessage = await executeAction(supabase, userId, todayISO, tomorrowISO, toolUse, outcome);
    if (review.leftOpen && !resultMessage.includes("to finish the task")) resultMessage += " The task itself is still open: say \"mark the task completed\" if you want that too.";
    const newUses = usage.uses + 1;
    await supabase.from("profiles").update({ assistant_uses_this_period: newUses }).eq("id", userId);
    return NextResponse.json({ message: resultMessage, actionTaken: toolUse.name, goalId: toolUse.input.goal_id, ...outcome, remaining: remainingUses(newUses) });
  } catch (e: any) {
    return NextResponse.json(
      { message: e?.message ?? "Something went wrong applying that.", actionFailed: toolUse.name, remaining: remainingUses(usage.uses) },
      { status: 500 }
    );
  }
}
