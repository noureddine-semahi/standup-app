import { describe, it, expect } from "vitest";
import { editGoalAction, addGoalNoteAction, closeDayAction, rescheduleGoalAction, reopenDayAction, savePlanAction, submitPlanAction } from "./serverActions";
import { ASSISTANT_TOOLS } from "./tools";

type Row = Record<string, any>;

function createDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = { daily_plans: [], goals: [], goal_notes: [], goal_assignments: [], streak_pass_uses: [], goal_reschedules: [], ...seed };
  const rpcCalls: Array<{ fn: string; args: any }> = [];
  let n = 0;
  function builder(table: string) {
    const filters: Array<(r: Row) => boolean> = [];
    let mode: "select" | "update" | "insert" | "delete" = "select";
    let patch: Row = {};
    let inserted: Row[] = [];
    const exec = () => {
      const rows = tables[table];
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (mode === "update") hit.forEach((r) => Object.assign(r, patch));
      if (mode === "delete") tables[table] = rows.filter((r) => !hit.includes(r));
      return { data: mode === "select" ? hit : null, error: null };
    };
    const api: any = {
      select: () => api,
      order: () => api,
      limit: () => api,
      eq: (c: string, v: any) => (filters.push((r) => r[c] === v), api),
      neq: (c: string, v: any) => (filters.push((r) => r[c] !== v), api),
      gte: (c: string, v: any) => (filters.push((r) => r[c] >= v), api),
      lte: (c: string, v: any) => (filters.push((r) => r[c] <= v), api),
      in: (c: string, vs: any[]) => (filters.push((r) => vs.includes(r[c])), api),
      update: (p: Row) => ((mode = "update"), (patch = p), api),
      insert: (o: Row | Row[]) => {
        mode = "insert";
        inserted = (Array.isArray(o) ? o : [o]).map((x) => ({ id: `n${++n}`, ...x }));
        tables[table].push(...inserted);
        return api;
      },
      single: async () => {
        const r = exec().data?.[0];
        return r ? { data: r, error: null } : { data: null, error: new Error("not found") };
      },
      maybeSingle: async () => ({ data: exec().data?.[0] ?? null, error: null }),
      then: (resolve: (v: any) => void) => resolve(mode === "insert" ? { data: inserted, error: null } : exec()),
    };
    return api;
  }
  const client: any = {
    from: (t: string) => builder(t),
    rpc: async (fn: string, args: any) => {
      rpcCalls.push({ fn, args });
      return { data: [{ success: true, points: args.p_points }], error: null };
    },
  };
  return { tables, client, rpcCalls };
}

const TODAY = "2026-12-03";
const TOMORROW = "2026-12-04";

describe("editGoalAction", () => {
  const seed = () => ({
    goals: [
      { id: "g1", plan_id: "p1", title: "Call dentist", priority: 3 },
      { id: "g2", plan_id: "p1", title: "Gym", priority: 1 },
    ],
  });

  it("renames, sets a time and a link in one call", async () => {
    const { client, tables } = createDb(seed());
    const r = await editGoalAction(client, "u1", { goalId: "g1", title: "  Call the dentist ", timeOfDay: "9:05", linkUrl: "example.com/book" });
    expect(tables.goals[0]).toMatchObject({ title: "Call the dentist", time_of_day: "09:05", is_all_day: false, link_url: "https://example.com/book" });
    expect(r.changes.length).toBe(3);
  });

  it("making a goal P1 demotes the other P1 to P2 and logs the change", async () => {
    const { client, tables } = createDb(seed());
    await editGoalAction(client, "u1", { goalId: "g1", priority: 1 });
    expect(tables.goals.map((g) => g.priority)).toEqual([1, 2]);
    expect(tables.goal_notes.some((x) => x.kind === "priority_change" && x.goal_id === "g1")).toBe(true);
  });

  it("clears a link and all-day wipes the time", async () => {
    const { client, tables } = createDb({ goals: [{ id: "g1", plan_id: "p1", title: "x", link_url: "https://a.b", time_of_day: "10:00" }] });
    await editGoalAction(client, "u1", { goalId: "g1", linkUrl: "", allDay: true });
    expect(tables.goals[0]).toMatchObject({ link_url: null, is_all_day: true, time_of_day: null });
  });

  it("rejects bad input and empty edits", async () => {
    const { client } = createDb(seed());
    await expect(editGoalAction(client, "u1", { goalId: "g1", title: "  " })).rejects.toThrow(/empty/);
    await expect(editGoalAction(client, "u1", { goalId: "g1", priority: 9 })).rejects.toThrow(/1 to 5/);
    await expect(editGoalAction(client, "u1", { goalId: "g1", timeOfDay: "25:99" })).rejects.toThrow(/HH:MM/);
    await expect(editGoalAction(client, "u1", { goalId: "g1" })).rejects.toThrow(/Nothing to change/);
  });
});

describe("addGoalNoteAction", () => {
  it("adds a note row and refuses an empty one", async () => {
    const { client, tables } = createDb({ goals: [{ id: "g1", plan_id: "p1", title: "Heb" }] });
    await addGoalNoteAction(client, "u1", "g1", " bring bags ");
    expect(tables.goal_notes[0]).toMatchObject({ goal_id: "g1", note: "bring bags", kind: "note", user_id: "u1" });
    await expect(addGoalNoteAction(client, "u1", "g1", "  ")).rejects.toThrow(/empty/);
  });
});

describe("closeDayAction / reopenDayAction", () => {
  const plan = { id: "p1", user_id: "u1", plan_date: TODAY, status: "submitted", reviewed_at: null };

  it("closes a fully reviewed day: awards closure points, then sets reviewed_at", async () => {
    const { client, tables, rpcCalls } = createDb({
      daily_plans: [{ ...plan }],
      goals: [
        { id: "g1", plan_id: "p1", title: "A", status: "completed", reviewed_at: "x" },
        { id: "g2", plan_id: "p1", title: "B", status: "canceled", reviewed_at: "x" },
      ],
    });
    const r = await closeDayAction(client, "u1", TODAY);
    expect(rpcCalls[0]).toMatchObject({ fn: "award_closure_points", args: { p_plan_id: "p1", p_points: 6 } }); // 5 base + 1: the app counts today as reviewed once every task has a status
    expect(r.awarded).toBe(true);
    expect(tables.daily_plans[0].reviewed_at).toBeTruthy();
  });

  it("refuses while a task has no status or is still in progress, naming them", async () => {
    const a = createDb({ daily_plans: [{ ...plan }], goals: [{ id: "g1", plan_id: "p1", title: "Gym", status: "pending", reviewed_at: null }] });
    await expect(closeDayAction(a.client, "u1", TODAY)).rejects.toThrow(/"Gym"/);
    expect(a.rpcCalls).toHaveLength(0);
    const b = createDb({ daily_plans: [{ ...plan }], goals: [{ id: "g1", plan_id: "p1", title: "Gym", status: "in_progress", reviewed_at: "x" }] });
    await expect(closeDayAction(b.client, "u1", TODAY)).rejects.toThrow(/in progress/);
  });

  it("lets the day close when every task is completed or rescheduled, even a rescheduled one with no reviewed_at", async () => {
    const { client, tables, rpcCalls } = createDb({
      daily_plans: [{ ...plan }],
      goals: [
        { id: "g1", plan_id: "p1", title: "Follow up with the court", status: "postponed", reviewed_at: null },
        { id: "g2", plan_id: "p1", title: "Follow up with Goodwin & Co", status: "postponed", reviewed_at: null },
        { id: "g3", plan_id: "p1", title: "Done one", status: "completed", reviewed_at: "x" },
      ],
    });
    await expect(closeDayAction(client, "u1", TODAY)).resolves.toMatchObject({ awarded: true });
    expect(rpcCalls[0].fn).toBe("award_closure_points");
    expect(tables.daily_plans[0].reviewed_at).toBeTruthy();
  });

  it("still names a task that has no status while rescheduled ones are fine", async () => {
    const { client } = createDb({
      daily_plans: [{ ...plan }],
      goals: [
        { id: "g1", plan_id: "p1", title: "Court", status: "postponed", reviewed_at: null },
        { id: "g2", plan_id: "p1", title: "Gym", status: "pending", reviewed_at: null },
      ],
    });
    await expect(closeDayAction(client, "u1", TODAY)).rejects.toThrow(/Still needs a status: "Gym"./);
  });

  it("rescheduling through the assistant marks the task reviewed (and awards awareness once)", async () => {
    const { client, tables, rpcCalls } = createDb({
      daily_plans: [{ ...plan, awareness_awarded: false }],
      goals: [{ id: "g1", plan_id: "p1", title: "Court", status: "not_started", reviewed_at: null, priority: 2 }],
    });
    await rescheduleGoalAction(client, "u1", "g1", TOMORROW, TODAY);
    expect(tables.goals[0]).toMatchObject({ status: "postponed" });
    expect(tables.goals[0].reviewed_at).toBeTruthy();
    expect(rpcCalls.map((c) => c.fn)).toEqual(["award_awareness_points"]);
    await expect(closeDayAction(client, "u1", TODAY)).resolves.toMatchObject({ awarded: true });
  });

  it("exempts a task handed off exclusively and accepted", async () => {
    const { client } = createDb({
      daily_plans: [{ ...plan }],
      goals: [{ id: "g1", plan_id: "p1", title: "Delegated", status: "pending", reviewed_at: null }],
      goal_assignments: [{ assigner_goal_id: "g1", assignment_type: "exclusive", status: "accepted" }],
    });
    await expect(closeDayAction(client, "u1", TODAY)).resolves.toMatchObject({ awarded: true });
  });

  it("refuses if already closed, then reopen clears it (and refuses when not closed)", async () => {
    const { client, tables } = createDb({ daily_plans: [{ ...plan, reviewed_at: "x" }], goals: [] });
    await expect(closeDayAction(client, "u1", TODAY)).rejects.toThrow(/already closed/);
    await reopenDayAction(client, "u1", TODAY);
    expect(tables.daily_plans[0].reviewed_at).toBeNull();
    await expect(reopenDayAction(client, "u1", TODAY)).rejects.toThrow(/isn't closed/);
  });

  it("the streak bonus from consecutive closed days raises the points", async () => {
    const { client, rpcCalls } = createDb({
      daily_plans: [
        { ...plan },
        { id: "p0", user_id: "u1", plan_date: "2026-12-02", reviewed_at: "x" },
        { id: "pm1", user_id: "u1", plan_date: "2026-12-01", reviewed_at: "x" },
      ],
      goals: [],
    });
    await closeDayAction(client, "u1", TODAY);
    expect(rpcCalls[0].args.p_points).toBe(7); // base 5 + streak of 2
  });
});

describe("savePlanAction / submitPlanAction", () => {
  const todayClosed = { id: "p0", user_id: "u1", plan_date: TODAY, reviewed_at: "x" };
  const tomorrow = { id: "p1", user_id: "u1", plan_date: TOMORROW, status: "draft", reviewed_at: null };
  const three = ["a", "b", "c"].map((t, i) => ({ id: `g${i}`, plan_id: "p1", title: t }));

  it("submits with 3+ tasks: status submitted, no hash, planning points", async () => {
    const { client, tables, rpcCalls } = createDb({ daily_plans: [todayClosed, { ...tomorrow }], goals: three });
    const r = await submitPlanAction(client, "u1", TOMORROW);
    expect(tables.daily_plans[1]).toMatchObject({ status: "submitted", submitted_hash: null });
    expect(tables.daily_plans[1].submitted_at).toBeTruthy();
    expect(rpcCalls[0]).toMatchObject({ fn: "award_planning_points", args: { p_points: 5 } });
    expect(r).toEqual({ count: 3, awarded: true });
  });

  it("refuses fewer than 3 tasks, and while today is still open", async () => {
    const few = createDb({ daily_plans: [todayClosed, { ...tomorrow }], goals: three.slice(0, 2) });
    await expect(submitPlanAction(few.client, "u1", TOMORROW)).rejects.toThrow(/at least 3/);
    const open = createDb({
      daily_plans: [{ ...todayClosed, reviewed_at: null }, { ...tomorrow }],
      goals: [{ id: "t1", plan_id: "p0", title: "x" }, ...three],
    });
    await expect(submitPlanAction(open.client, "u1", TOMORROW)).rejects.toThrow(/Close today first/);
    expect(open.tables.daily_plans[1].status).toBe("draft");
  });

  it("save_plan validates and reports the count without changing the plan", async () => {
    const { client, tables } = createDb({ daily_plans: [todayClosed, { ...tomorrow }], goals: three });
    await expect(savePlanAction(client, "u1", TOMORROW)).resolves.toEqual({ count: 3 });
    expect(tables.daily_plans[1].status).toBe("draft");
  });
});

describe("new tools", () => {
  it("are all declared with the right required fields", () => {
    const byName = Object.fromEntries(ASSISTANT_TOOLS.map((t) => [t.name, t]));
    expect(byName.edit_goal.input_schema.required).toEqual(["goal_id"]);
    expect(byName.add_goal_note.input_schema.required).toEqual(["goal_id", "note"]);
    for (const n of ["close_day", "reopen_day", "save_plan", "submit_plan"]) expect(byName[n].input_schema.required).toEqual([]);
  });
});
