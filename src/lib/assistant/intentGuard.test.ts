import { describe, it, expect } from "vitest";
import { asksForPending, checkAction, describeAction, type GuardInput } from "@/lib/assistant/intentGuard";

// STAN-SAFETY-14: what the user's words allow the model's chosen action to do.
const goals = [
  { id: "work", title: "Go to work" },
  { id: "gym", title: "Gym" },
  { id: "report", title: "Finish report" },
  { id: "shop", title: "Groceries", checklist: [{ text: "Cottage cheese" }, { text: "Milk" }] },
];
const check = (message: string, tool: string, input: Record<string, string> = {}, more: Partial<GuardInput> = {}) =>
  checkAction({ tool, input, message, goals, ...more });
const done = (message: string, goal_id: string, more: Partial<GuardInput> = {}) => check(message, "update_goal_status", { goal_id, status: "completed" }, more);

describe("words that ask for nothing change nothing", () => {
  it.each([
    "biding",
    "bystand",
    "bye",
    "go to work",
    "gym",
    "thanks Stan",
    "hello",
    "the weather is nice at work",
    "did I finish the gym?",
    "have I completed go to work",
    "don't mark gym done",
    "never delete the gym",
  ])("refuses a completion for %j", (message) => {
    expect(done(message, message.includes("work") || message.startsWith("b") ? "work" : "gym")).toBe("refuse");
  });

  it.each(["add_goal", "reschedule_goal", "move_goal_to_backlog", "edit_checklist", "edit_goal", "add_goal_note", "remove_goal", "close_day", "reopen_day", "save_plan", "submit_plan"])(
    "refuses %s for a mis-heard goodbye",
    (tool) => expect(check("biding", tool, { goal_id: "work" })).toBe("refuse")
  );

  it("refuses an unknown tool, or a task that is not in front of the user", () => {
    expect(check("mark gym done", "drop_everything")).toBe("refuse");
    expect(done("mark gym done", "someone-elses")).toBe("refuse");
  });
});

describe("a plain request about a plainly named task runs", () => {
  it.each([
    ["mark go to work completed", "work"],
    ["I finished the gym", "gym"],
    ["Can you mark Gym as done?", "gym"],
    ["I didn't make it to the gym", "gym"],
    ["mark finish report done", "report"],
    ["finish gym", "gym"],
    ["marca gym como completada", "gym"],
  ])("%j", (message, id) => expect(done(message, id)).toBe("run"));

  it.each([
    ["add_goal", "add a goal to call mom tomorrow", {}],
    ["add_goal", "remind me to call mom", {}],
    ["add_goal", "añade una tarea: llamar a mamá", {}],
    ["reschedule_goal", "move the gym to Friday", { goal_id: "gym" }],
    ["move_goal_to_backlog", "put gym in the backlog", { goal_id: "gym" }],
    ["edit_checklist", "check off the milk", { goal_id: "shop" }],
    ["edit_checklist", "I couldn't find the cottage cheese", { goal_id: "shop" }],
    ["edit_goal", "rename gym to swimming", { goal_id: "gym" }],
    ["add_goal_note", "add a note to the gym: bring towel", { goal_id: "gym" }],
    ["remove_goal", "delete the gym", { goal_id: "gym" }],
    ["close_day", "finish today", {}],
    ["reopen_day", "reopen today", {}],
    ["save_plan", "save the plan", {}],
    ["submit_plan", "submit it", {}],
  ])("%s: %j", (tool, message, input) => expect(check(message, tool, input)).toBe("run"));
});

describe("an unclear target waits for a tap", () => {
  it("when no task is named", () => expect(done("mark it done", "work")).toBe("confirm"));
  it("when the named task is not the one chosen", () => expect(done("mark gym done", "work")).toBe("confirm"));
  it("when the chosen task is only a guess at the words", () => expect(done("I finished my workout", "gym")).toBe("confirm"));
  it("when two tasks match equally", () => {
    const twins = [{ id: "a", title: "Call bank" }, { id: "b", title: "Call mom" }];
    expect(checkAction({ tool: "update_goal_status", input: { goal_id: "a" }, message: "mark the call done", goals: twins })).toBe("confirm");
  });
});

describe("'it' means only the task just changed", () => {
  const back = (more: Partial<GuardInput>, message = "put it back to pending") => check(message, "update_goal_status", { goal_id: "work", status: "not_started" }, more);
  it("runs straight after a change to that task", () => expect(back({ recentGoalId: "work" })).toBe("run"));
  it("waits for a tap otherwise", () => {
    expect(back({})).toBe("confirm");
    expect(back({ recentGoalId: "gym" })).toBe("confirm");
  });
  it("does not override a different task that is named", () => expect(back({ recentGoalId: "work" }, "put gym back to pending, it can wait")).toBe("confirm"));
  it("works in Spanish", () => expect(back({ recentGoalId: "work" }, "ponlo como pendiente")).toBe("run"));
});

describe("answering Stan's question", () => {
  const which = { user: "check off the cheese", assistant: 'Do you mean "Cottage cheese"?' };
  const edit = (message: string, history = which) => check(message, "edit_checklist", { goal_id: "shop" }, { history });
  it("runs when the answer names it", () => expect(edit("the cottage one")).toBe("run"));
  it("asks for a tap after a bare yes", () => expect(edit("yes")).toBe("confirm"));
  it("ignores a mis-heard word", () => expect(edit("biding", { user: "check off something", assistant: "Which list?" })).toBe("refuse"));
  it("asks for a tap when a reason is given for a task named earlier", () => {
    const history = { user: "mark gym blocked", assistant: "What's blocking it?" };
    expect(check("the pool is closed", "update_goal_status", { goal_id: "gym", status: "blocked" }, { history })).toBe("confirm");
  });
  it("does not carry over a reply that asked nothing", () => expect(edit("the cottage one", { user: "check off the cheese", assistant: "Sure." })).toBe("refuse"));
  it("does not carry over small talk", () => expect(edit("the cottage one", { user: "hello", assistant: "Hi, what can I do?" })).toBe("refuse"));
});

describe("pending", () => {
  it.each(["put it back to pending", "Set gym to Not Started.", "mark go to work as pending", "gym back to pending please", "ponlo como pendiente", "reset it to not started"])("%j is a destination", (m) =>
    expect(asksForPending(m)).toBe(true)
  );
  it.each(["mark pending invoices done", "what is pending today", "start the gym", "biding"])("%j is not", (m) => expect(asksForPending(m)).toBe(false));
  it("is described to the user as not started", () => expect(describeAction("update_goal_status", { goal_id: "work", status: "not_started" }, goals)).toBe('Mark "Go to work" as not started?'));
});
