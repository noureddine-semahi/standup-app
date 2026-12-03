import { describe, it, expect } from "vitest";
import { addGoalAction } from "./serverActions";
import { normalizeItemList } from "./scanList";
import { ASSISTANT_TOOLS } from "./tools";

type Row = Record<string, any>;

// A purpose-built fake of just the query-builder calls addGoalAction makes, against in-memory tables.
function createFake(opts: { failChecklistInsert?: boolean } = {}) {
  const tables: Record<string, Row[]> = { daily_plans: [{ id: "plan-1", user_id: "u1", plan_date: "2026-12-03" }], goals: [], goal_checklist_items: [], goal_backlog: [] };
  let n = 0;
  function builder(table: string) {
    const rows = tables[table];
    const filters: Array<(r: Row) => boolean> = [];
    let pendingInsert: Row[] | null = null;
    let deleting = false;
    const run = () => {
      if (deleting) {
        tables[table] = rows.filter((r) => !filters.every((f) => f(r)));
        return { data: null, error: null };
      }
      return { data: rows.filter((r) => filters.every((f) => f(r))), error: null };
    };
    const api: any = {
      select() {
        return api;
      },
      eq(col: string, val: any) {
        filters.push((r) => r[col] === val);
        return api;
      },
      neq(col: string, val: any) {
        filters.push((r) => r[col] !== val);
        return api;
      },
      order() {
        return api;
      },
      limit() {
        return api;
      },
      insert(obj: Row | Row[]) {
        if (table === "goal_checklist_items" && opts.failChecklistInsert) {
          return Promise.resolve({ data: null, error: new Error("insert failed") });
        }
        const list = (Array.isArray(obj) ? obj : [obj]).map((o) => ({ id: `${table}-${++n}`, ...o }));
        rows.push(...list);
        pendingInsert = list;
        return api;
      },
      update() {
        return api;
      },
      delete() {
        deleting = true;
        return api;
      },
      async maybeSingle() {
        return { data: run().data?.[0] ?? null, error: null };
      },
      async single() {
        if (pendingInsert) return { data: pendingInsert[0], error: null };
        const found = run().data?.[0];
        return found ? { data: found, error: null } : { data: null, error: new Error("not found") };
      },
      then(resolve: (v: any) => void) {
        resolve(pendingInsert ? { data: pendingInsert, error: null } : run());
      },
    };
    return api;
  }
  return { tables, client: { from: (t: string) => builder(t) } as any };
}

describe("addGoalAction with a checklist", () => {
  it("creates the goal and its checklist items in order, cleaned", async () => {
    const { client, tables } = createFake();
    const result = await addGoalAction(client, "u1", {
      title: "Go to Costco",
      dateISO: "2026-12-03",
      checklistItems: ["- Meat", "Chicken", "chicken", "☐ Toilet paper", "  ", 7],
    });
    expect(result.kind).toBe("scheduled");
    expect(result.kind === "scheduled" && result.checklistCount).toBe(3);
    expect(tables.goals).toHaveLength(1);
    expect(tables.goal_checklist_items.map((r) => [r.text, r.position, r.goal_id, r.user_id])).toEqual([
      ["Meat", 0, tables.goals[0].id, "u1"],
      ["Chicken", 1, tables.goals[0].id, "u1"],
      ["Toilet paper", 2, tables.goals[0].id, "u1"],
    ]);
  });

  it("still works with no checklist (and creates no checklist rows)", async () => {
    const { client, tables } = createFake();
    const result = await addGoalAction(client, "u1", { title: "Call the dentist", dateISO: "2026-12-03" });
    expect(result.kind === "scheduled" && result.checklistCount).toBe(0);
    expect(tables.goal_checklist_items).toHaveLength(0);
  });

  it("refuses a checklist for a Backlog goal (the Backlog can't hold one) and creates nothing", async () => {
    const { client, tables } = createFake();
    await expect(addGoalAction(client, "u1", { title: "Costco", checklistItems: ["Meat"] })).rejects.toThrow(/needs a day/i);
    expect(tables.goal_backlog).toHaveLength(0);
    expect(tables.goals).toHaveLength(0);
  });

  it("still adds a plain Backlog goal when there is no checklist", async () => {
    const { client, tables } = createFake();
    const result = await addGoalAction(client, "u1", { title: "Someday", checklistItems: [] });
    expect(result.kind).toBe("backlog");
    expect(tables.goal_backlog).toHaveLength(1);
  });

  it("rolls the goal back if its checklist can't be saved, so no half-made task is left behind", async () => {
    const { client, tables } = createFake({ failChecklistInsert: true });
    await expect(
      addGoalAction(client, "u1", { title: "Costco", dateISO: "2026-12-03", checklistItems: ["Meat"] })
    ).rejects.toThrow("insert failed");
    expect(tables.goals).toHaveLength(0);
  });
});

describe("normalizeItemList", () => {
  it("returns [] for anything that isn't an array", () => {
    expect(normalizeItemList(undefined)).toEqual([]);
    expect(normalizeItemList("Meat, Chicken")).toEqual([]);
    expect(normalizeItemList({ 0: "Meat" })).toEqual([]);
  });
});

describe("add_goal tool schema", () => {
  it("offers an optional array-of-strings checklist_items and keeps title as the only required field", () => {
    const tool = ASSISTANT_TOOLS.find((t) => t.name === "add_goal")!;
    const props = tool.input_schema.properties as Record<string, any>;
    expect(props.checklist_items.type).toBe("array");
    expect(props.checklist_items.items).toEqual({ type: "string" });
    expect(tool.input_schema.required).toEqual(["title"]);
  });
});
