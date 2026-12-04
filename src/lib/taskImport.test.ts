import { describe, it, expect, vi, beforeEach } from "vitest";
import { importTasks, loadImportDay, TaskImportError, type ImportRequest } from "@/lib/taskImport";

// TASK-IMPORT-01B: the three ways of saving an imported list, against an in-memory stand-in. No real data.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
let plans: Row[] = [];
let goals: Row[] = [];

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const where: [string, unknown][] = [];
      const rows = () => (table === "daily_plans" ? plans : goals).filter((r) => where.every(([k, v]) => r[k] === v));
      const chain: Row = {
        select: () => chain,
        eq: (k: string, v: unknown) => (where.push([k, v]), chain),
        order: () => Promise.resolve({ data: [...rows()].sort((a, b) => a.sort_order - b.sort_order), error: null }),
        maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
      };
      return chain;
    },
  },
}));

const db = vi.hoisted(() => ({
  addChecklistItems: vi.fn(),
  deleteGoal: vi.fn(),
  getCurrentUserId: vi.fn(),
  getMyGoalAssignments: vi.fn(),
  getOrCreatePlan: vi.fn(),
  getStreakPassCoveredDates: vi.fn(),
  upsertGoals: vi.fn(),
}));
vi.mock("@/lib/supabase/db", () => db);

const TODAY = "2026-12-04";
const NEXT = "2026-12-07";
const goal = (id: string, over: Row = {}) => ({ id, plan_id: "p-today", title: id, status: "not_started", sort_order: 0, ...over });
const fill = (n: number) => Array.from({ length: n }, (_, i) => goal(`g${i}`, { sort_order: i }));
const run = (r: ImportRequest) => importTasks(r, TODAY);
const failsWith = async (r: ImportRequest, code: string, remaining?: number) => {
  const e = await run(r).then(() => null, (x) => x as TaskImportError);
  expect(e?.code).toBe(code);
  if (remaining !== undefined) expect(e?.remaining).toBe(remaining);
};
const wrote = () => db.upsertGoals.mock.calls.length + db.addChecklistItems.mock.calls.length + db.deleteGoal.mock.calls.length;
const tasks = (items = ["Milk", "Eggs"], dateISO = TODAY): ImportRequest => ({ mode: "tasks", dateISO, items });
const asList = (items = ["Milk", "Eggs"], dateISO = TODAY): ImportRequest => ({ mode: "checklist", dateISO, title: "Groceries", items });

beforeEach(() => {
  vi.clearAllMocks();
  plans = [{ id: "p-today", user_id: "u1", plan_date: TODAY, status: "draft", reviewed_at: null }];
  goals = [goal("existing", { sort_order: 4 })];
  db.getCurrentUserId.mockResolvedValue("u1");
  db.getMyGoalAssignments.mockResolvedValue([]);
  db.getStreakPassCoveredDates.mockResolvedValue(new Set());
  db.getOrCreatePlan.mockImplementation(async (d: string) => {
    let p = plans.find((x) => x.plan_date === d);
    if (!p) plans.push((p = { id: `p-${d}`, user_id: "u1", plan_date: d, status: "draft", reviewed_at: null }));
    return p;
  });
  db.upsertGoals.mockImplementation(async (planId: string, added: Row[]) => {
    added.forEach((g, i) => goals.push({ ...g, id: `new${goals.length}-${i}`, plan_id: planId }));
    return goals.filter((g) => g.plan_id === planId);
  });
  db.addChecklistItems.mockResolvedValue([]);
  db.deleteGoal.mockImplementation(async (id: string) => void (goals = goals.filter((g) => g.id !== id)));
});

describe("separate tasks", () => {
  it("creates one task per line, after the existing ones, in one insert", async () => {
    await expect(run(tasks(["  Milk ", "", "Eggs   and bread"]))).resolves.toEqual({ mode: "tasks", dateISO: TODAY, count: 2 });
    expect(db.upsertGoals).toHaveBeenCalledTimes(1);
    expect(db.upsertGoals.mock.calls[0][1]).toEqual([
      { title: "Milk", sort_order: 5, priority: 3, status: "not_started" },
      { title: "Eggs and bread", sort_order: 6, priority: 3, status: "not_started" },
    ]);
    expect(db.addChecklistItems).not.toHaveBeenCalled();
  });

  it("creates the plan of a new date only when saving", async () => {
    await loadImportDay(NEXT, TODAY);
    expect(db.getOrCreatePlan).not.toHaveBeenCalled();
    await run(tasks(["Milk"], NEXT));
    expect(db.getOrCreatePlan).toHaveBeenCalledWith(NEXT);
  });

  it("allows exactly ten and refuses the whole batch beyond that", async () => {
    goals = fill(8);
    await failsWith(tasks(["a", "b", "c"]), "limit", 2);
    expect(wrote()).toBe(0);
    await expect(run(tasks(["a", "b"]))).resolves.toMatchObject({ count: 2 });
    await failsWith(tasks(["z"]), "limit", 0);
  });

  it("counts again once the plan exists, because rescheduled tasks may arrive with it", async () => {
    db.getOrCreatePlan.mockImplementation(async () => {
      plans.push({ id: "p-next", user_id: "u1", plan_date: NEXT, status: "draft", reviewed_at: null });
      goals.push(...fill(9).map((g) => ({ ...g, plan_id: "p-next" })));
      return plans.at(-1);
    });
    await failsWith(tasks(["a", "b"], NEXT), "limit", 1);
    expect(db.upsertGoals).not.toHaveBeenCalled();
  });
});

describe("one task with a checklist", () => {
  it("creates the task, then its items", async () => {
    const result = await run(asList());
    const id = goals.find((g) => g.title === "Groceries")!.id;
    expect(result).toEqual({ mode: "checklist", dateISO: TODAY, count: 2, goalId: id });
    expect(db.addChecklistItems).toHaveBeenCalledWith(id, ["Milk", "Eggs"]);
  });

  it("needs a title, and room for the task", async () => {
    await failsWith({ mode: "checklist", dateISO: TODAY, title: "  ", items: ["a"] }, "title");
    goals = fill(10);
    await failsWith(asList(), "limit", 0);
    expect(wrote()).toBe(0);
  });

  it("removes the new task, and only it, when the items fail", async () => {
    db.addChecklistItems.mockRejectedValue(new Error("offline"));
    await failsWith(asList(), "checklist");
    expect(db.deleteGoal).toHaveBeenCalledTimes(1);
    expect(goals.map((g) => g.id)).toEqual(["existing"]);
  });

  it("says so when the leftover task could not be removed", async () => {
    db.addChecklistItems.mockRejectedValue(new Error("offline"));
    db.deleteGoal.mockRejectedValue(new Error("offline"));
    await failsWith(asList(), "cleanup");
  });
});

describe("adding to an existing task", () => {
  const append = (goalId = "existing", dateISO = TODAY): ImportRequest => ({ mode: "append", dateISO, goalId, items: ["Milk"] });

  it("appends and creates nothing, even on a full day", async () => {
    goals = fill(10);
    await expect(run(append("g3"))).resolves.toMatchObject({ mode: "append", goalId: "g3", count: 1 });
    expect(db.addChecklistItems).toHaveBeenCalledWith("g3", ["Milk"]);
    expect(db.upsertGoals).not.toHaveBeenCalled();
    expect(db.getOrCreatePlan).not.toHaveBeenCalled();
  });

  it("refuses a task that is not on the date, was rescheduled, or was handed off", async () => {
    goals.push(goal("moved", { status: "postponed" }), goal("handed"));
    db.getMyGoalAssignments.mockResolvedValue([{ direction: "assigned", status: "accepted", assignerGoalId: "handed" }]);
    expect((await loadImportDay(TODAY, TODAY)).tasks.map((t) => t.id)).toEqual(["existing"]);
    for (const id of ["moved", "handed", "nope"]) await failsWith(append(id), "missing");
    expect(wrote()).toBe(0);
  });

  it("never deletes the task when appending fails", async () => {
    db.addChecklistItems.mockRejectedValue(new Error("offline"));
    await expect(run(append())).rejects.toThrow("offline");
    expect(db.deleteGoal).not.toHaveBeenCalled();
  });
});

describe("dates that can't be changed", () => {
  it.each(["tasks", "checklist", "append"] as const)("refuses a past date, a locked plan and a finished day (%s)", async (mode) => {
    const request = (dateISO: string) => ({ mode, dateISO, title: "T", goalId: "existing", items: ["a"] }) as ImportRequest;
    await failsWith(request("2026-12-03"), "past");
    plans[0].status = "locked";
    await failsWith(request(TODAY), "locked");
    plans[0] = { ...plans[0], status: "submitted", reviewed_at: "2026-12-04T20:00:00Z" };
    await failsWith(request(TODAY), "closed");
    plans[0].reviewed_at = null;
    db.getStreakPassCoveredDates.mockResolvedValue(new Set([TODAY]));
    await failsWith(request(TODAY), "closed");
    expect(wrote()).toBe(0);
    expect(db.getOrCreatePlan).not.toHaveBeenCalled();
  });
});

describe("what is sent", () => {
  it("refuses nothing to save, and more lines than a scan returns", async () => {
    await failsWith(tasks([" ", ""]), "empty");
    await failsWith({ mode: "append", dateISO: TODAY, goalId: "existing", items: Array(101).fill("a") }, "tooMany");
    expect(wrote()).toBe(0);
  });

  it("saves a double submission once", async () => {
    const [a, b] = [run(tasks()), run(tasks())];
    expect(a).toBe(b);
    await Promise.all([a, b]);
    expect(db.upsertGoals).toHaveBeenCalledTimes(1);
  });

  it("refuses a different import while one is saving, and accepts the next one after", async () => {
    const first = run(tasks());
    await failsWith(tasks(["other"]), "busy");
    await first;
    await expect(run(tasks(["other"]))).resolves.toMatchObject({ count: 1 });
  });

  it("is free again after a failure", async () => {
    db.upsertGoals.mockRejectedValueOnce(new Error("offline"));
    await expect(run(tasks())).rejects.toThrow("offline");
    await expect(run(tasks())).resolves.toMatchObject({ count: 2 });
  });
});
