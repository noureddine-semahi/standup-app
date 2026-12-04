import { describe, it, expect } from "vitest";
import { asksToComplete, reviewAction, statedDates } from "@/lib/assistant/actionDetails";
import type { GuardInput, ToolInput } from "@/lib/assistant/intentGuard";

// STAN-SAFETY-15: every detail the model fills in is held against the user's own words.
const TODAY = "2026-12-04"; // a Friday
const MONDAY = "2026-12-07";
const goals = [
  { id: "shop", title: "Groceries", checklist: [{ text: "Milk" }, { text: "Eggs" }, { text: "Cottage cheese" }] },
  { id: "gym", title: "Gym" },
  { id: "call", title: "Call Goodwin" },
];
const review = (message: string, tool: string, input: ToolInput, more: Partial<GuardInput> = {}) => reviewAction({ tool, input, message, goals, todayISO: TODAY, ...more });
const list = (message: string, extra: ToolInput = {}, more: Partial<GuardInput> = {}) =>
  review(message, "edit_checklist", { goal_id: "shop", action: "check", items: ["milk"], complete_goal: true, ...extra }, more);

describe("a checklist command never finishes the task by itself", () => {
  it.each([
    "check off milk",
    "Check off the milk.",
    "I got the milk",
    "mark the milk done",
    "got the milk, mark it done",
    "check off milk on groceries",
    "mark milk on groceries done",
    "finish the milk on the groceries list",
    "check off milk, I'm done",
    "marca la leche como hecha, milk",
  ])("%j", (message) => {
    const r = list(message);
    expect(r.input.complete_goal).toBeUndefined();
    expect(r.leftOpen).toBe(true);
  });

  it("still checks off the item", () => {
    expect(list("check off milk")).toMatchObject({ verdict: "run", input: { items: ["milk"], action: "check" } });
  });

  it.each(["check off milk but don't complete the task", "check off milk, do not mark groceries completed", "check off milk without finishing the task"])("obeys a limit: %j", (message) => {
    const r = list(message);
    expect(r.verdict).toBe("run");
    expect(r.input.complete_goal).toBeUndefined();
  });
});

describe("finishing the task when that is asked for", () => {
  it.each([
    "check off milk and complete the task",
    "check off milk and mark groceries completed",
    "check off milk and mark the whole task done",
    "got the milk, groceries is done",
    "check off the milk and finish groceries",
    "marca milk y completa la tarea",
  ])("%j", (message) => {
    expect(list(message)).toMatchObject({ verdict: "run", leftOpen: false, input: { complete_goal: true } });
  });

  it("with the whole list", () => {
    expect(list("check everything off groceries and mark it done", { items: [], all: true })).toMatchObject({ verdict: "run", input: { complete_goal: true, all: true } });
  });

  it("asks which list when none is named", () => {
    expect(list("check everything off and mark it done", { items: [], all: true }).verdict).toBe("confirm");
  });

  it("is judged by words alone", () => {
    expect(asksToComplete("mark groceries completed", "Groceries")).toBe(true);
    expect(asksToComplete("complete all the items on groceries", "Groceries")).toBe(false);
    expect(asksToComplete("finish the groceries list", "Groceries")).toBe(false);
    expect(asksToComplete("don't mark groceries completed", "Groceries")).toBe(false);
  });
});

describe("speech that asks for nothing", () => {
  it.each(["biding", "bystand", "milk", "um okay"])("changes nothing for %j", (message) => {
    expect(list(message).verdict).toBe("refuse");
    expect(review(message, "update_goal_status", { goal_id: "shop", status: "completed" }).verdict).toBe("refuse");
  });
});

describe("mixed commands and wrong details wait for a tap", () => {
  it.each([
    ["two different list actions", () => list("check off milk and remove eggs")],
    ["an item that was not said", () => list("check off milk", { items: ["milk", "eggs"] })],
    ["the whole list when one item was said", () => list("check off milk", { items: [], all: true })],
    ["the opposite action", () => list("uncheck the milk")],
    ["removing instead of marking missing", () => list("I couldn't find the milk", { action: "remove" })],
  ])("%s", (_n, run) => expect(run().verdict).toBe("confirm"));

  it("completing the task that holds a named item", () => {
    for (const message of ["mark the milk done", "got the milk, mark it done"]) {
      expect(review(message, "update_goal_status", { goal_id: "shop", status: "completed" }, { recentGoalId: "shop" }).verdict, message).toBe("confirm");
    }
  });

  it.each([
    ["start the gym", "completed", "confirm"],
    ["start the gym", "in_progress", "run"],
    ["I didn't finish the gym", "completed", "confirm"],
    ["I didn't make it to the gym", "missed", "run"],
    ["cancel the gym", "missed", "confirm"],
    ["cancel the gym", "canceled", "run"],
    ["put gym back to pending", "not_started", "run"],
    ["mark gym completed", "completed", "run"],
  ])("%j as %s: %s", (message, status, verdict) => {
    expect(review(message, "update_goal_status", { goal_id: "gym", status }).verdict).toBe(verdict);
  });
});

describe("dates", () => {
  const move = (message: string, to_date_iso: string) => review(message, "reschedule_goal", { goal_id: "call", to_date_iso }).verdict;
  it.each([
    "move call goodwin to Monday",
    "Reschedule Call Goodwin from tomorrow to Monday, December 7",
    "move call goodwin to December 7th",
    "move call goodwin to the 7th",
    "push call goodwin to next monday",
    "move call goodwin to 2026-12-07",
    "pasa call goodwin para el lunes",
    "move call goodwin in 3 days",
  ])("runs when the day matches: %j", (message) => expect(move(message, MONDAY)).toBe("run"));
  it.each([
    ["move call goodwin to Monday", "2026-12-08"],
    ["move call goodwin from tomorrow to Monday", "2026-12-05"],
    ["postpone call goodwin", MONDAY],
    ["push call goodwin to next week", MONDAY],
  ])("waits for a tap: %j -> %s", (message, date) => expect(move(message, date)).toBe("confirm"));
  it("does not unschedule a task that was given a day", () => expect(review("postpone call goodwin to monday", "move_goal_to_backlog", { goal_id: "call" }).verdict).toBe("confirm"));
  it("reads tomorrow", () => expect(statedDates("move it to tomorrow", TODAY)).toEqual(["2026-12-05"]));
});

describe("edits and new tasks", () => {
  const edit = (message: string, input: ToolInput) => review(message, "edit_goal", { goal_id: "gym", ...input }).verdict;
  it("runs what was asked", () => {
    expect(edit("rename gym to swimming", { title: "Swimming" })).toBe("run");
    expect(edit("make gym priority 1", { priority: 1 })).toBe("run");
    expect(edit("set the gym time to 6 pm", { time_of_day: "18:00" })).toBe("run");
    expect(edit("set gym to all day", { all_day: true })).toBe("run");
  });
  it("waits for a tap over anything else", () => {
    expect(edit("rename gym to swimming", { title: "Swimming", priority: 1 })).toBe("confirm");
    expect(edit("rename gym to swimming", { title: "Running" })).toBe("confirm");
    expect(edit("make gym priority 2", { priority: 1 })).toBe("confirm");
    expect(edit("set the gym time to 6 pm", { time_of_day: "06:00" })).toBe("confirm");
    expect(edit("update the gym", { link_url: "" })).toBe("confirm");
  });
  it("drops a priority nobody asked for, which would demote another task", () => {
    expect(review("add a task to buy stamps", "add_goal", { title: "Buy stamps", priority: 1 })).toMatchObject({ verdict: "run", input: { title: "Buy stamps" } });
    expect(review("add a task to buy stamps", "add_goal", { title: "Buy stamps", priority: 1 }).input.priority).toBeUndefined();
    expect(review("add an urgent task to buy stamps", "add_goal", { title: "Buy stamps", priority: 1 }).input.priority).toBe(1);
  });
  it("does not add a task on a different day from the one said", () => {
    expect(review("add a task to buy stamps on Monday", "add_goal", { title: "Buy stamps", date_iso: "2026-12-09" }).verdict).toBe("confirm");
  });
});
