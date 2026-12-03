import { describe, it, expect } from "vitest";
import { editChecklistAction, matchChecklistItems } from "./serverActions";
import { ASSISTANT_TOOLS } from "./tools";

type Row = Record<string, any>;

function createFake() {
  const tables: Record<string, Row[]> = {
    goals: [{ id: "g1", title: "Costco trip", status: "in_progress" }],
    goal_checklist_items: [
      { id: "i1", goal_id: "g1", text: "milk x2", is_checked: false, position: 0 },
      { id: "i2", goal_id: "g1", text: "eggs", is_checked: false, position: 1 },
      { id: "i3", goal_id: "g1", text: "3 bags of frozen berries", is_checked: false, position: 2 },
    ],
  };
  function builder(table: string) {
    const filters: Array<(r: Row) => boolean> = [];
    let mode: "select" | "update" | "delete" | "insert" = "select";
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
      eq: (c: string, v: any) => (filters.push((r) => r[c] === v), api),
      in: (c: string, vs: any[]) => (filters.push((r) => vs.includes(r[c])), api),
      update: (p: Row) => ((mode = "update"), (patch = p), api),
      delete: () => ((mode = "delete"), api),
      insert: (o: Row | Row[]) => {
        mode = "insert";
        inserted = (Array.isArray(o) ? o : [o]).map((x, i) => ({ id: `n${tables[table].length + i}`, ...x }));
        tables[table].push(...inserted);
        return api;
      },
      single: async () => {
        const r = exec().data?.[0];
        return r ? { data: r, error: null } : { data: null, error: new Error("not found") };
      },
      then: (resolve: (v: any) => void) => resolve(mode === "insert" ? { data: inserted, error: null } : exec()),
    };
    return api;
  }
  return { tables, client: { from: (t: string) => builder(t) } as any };
}

describe("editChecklistAction", () => {
  it("checks off items by name, matching loosely ('berries')", async () => {
    const { client, tables } = createFake();
    const r = await editChecklistAction(client, "u1", { goalId: "g1", action: "check", items: ["milk", "berries"] });
    expect(r.changed).toEqual(["milk x2", "3 bags of frozen berries"]);
    expect(tables.goal_checklist_items.map((x) => x.is_checked)).toEqual([true, false, true]);
  });

  it("marks items missing (status and flag together), and checking a missing item completes it", async () => {
    const { client, tables } = createFake();
    await editChecklistAction(client, "u1", { goalId: "g1", action: "missing", items: ["eggs"] });
    expect(tables.goal_checklist_items[1]).toMatchObject({ status: "missing", is_checked: false });
    await editChecklistAction(client, "u1", { goalId: "g1", action: "check", items: ["eggs"] });
    expect(tables.goal_checklist_items[1]).toMatchObject({ status: "completed", is_checked: true });
  });

  it("unchecks, and reports names it couldn't find without failing", async () => {
    const { client, tables } = createFake();
    tables.goal_checklist_items[1].is_checked = true;
    const r = await editChecklistAction(client, "u1", { goalId: "g1", action: "uncheck", items: ["eggs", "butter"] });
    expect(r.changed).toEqual(["eggs"]);
    expect(r.unmatched).toEqual(["butter"]);
    expect(tables.goal_checklist_items[1].is_checked).toBe(false);
  });

  it("removes named items", async () => {
    const { client, tables } = createFake();
    await editChecklistAction(client, "u1", { goalId: "g1", action: "remove", items: ["frozen berries"] });
    expect(tables.goal_checklist_items.map((x) => x.text)).toEqual(["milk x2", "eggs"]);
  });

  it("all=true with no items checks everything", async () => {
    const { client, tables } = createFake();
    await editChecklistAction(client, "u1", { goalId: "g1", action: "check", all: true });
    expect(tables.goal_checklist_items.every((x) => x.is_checked)).toBe(true);
  });

  it("adds new items after the last one and skips ones already there", async () => {
    const { client, tables } = createFake();
    const r = await editChecklistAction(client, "u1", { goalId: "g1", action: "add", items: ["Butter", "eggs"] });
    expect(r.changed).toEqual(["Butter"]);
    const added = tables.goal_checklist_items[3];
    expect([added.text, added.position, added.user_id, added.goal_id]).toEqual(["Butter", 3, "u1", "g1"]);
  });
});

describe("editChecklistAction: finishing the list", () => {
  it("reports allDone (and the goal status) once the last item is checked, without completing the goal itself", async () => {
    const { client, tables } = createFake();
    const r = await editChecklistAction(client, "u1", { goalId: "g1", action: "check", all: true });
    expect(r.allDone).toBe(true);
    expect(r.goalStatus).toBe("in_progress");
    expect(tables.goals[0].status).toBe("in_progress");
  });

  it("is not allDone while an item is still open", async () => {
    const { client } = createFake();
    const r = await editChecklistAction(client, "u1", { goalId: "g1", action: "check", items: ["milk"] });
    expect(r.allDone).toBe(false);
  });

  it("is allDone when removing the only open item leaves everything completed", async () => {
    const { client, tables } = createFake();
    tables.goal_checklist_items[0].status = "completed";
    tables.goal_checklist_items[0].is_checked = true;
    tables.goal_checklist_items[1].status = "completed";
    tables.goal_checklist_items[1].is_checked = true;
    const r = await editChecklistAction(client, "u1", { goalId: "g1", action: "remove", items: ["berries"] });
    expect(r.allDone).toBe(true);
  });
});

describe("matchChecklistItems", () => {
  const rows = [
    { id: "a", text: "Milk", is_checked: false },
    { id: "b", text: "Almond milk", is_checked: false },
  ];
  it("prefers an exact match over a partial one", () => {
    expect(matchChecklistItems(rows, ["milk"]).rows.map((r) => r.id)).toEqual(["a"]);
  });
  it("reports the candidates when a partial name is ambiguous", () => {
    const m = matchChecklistItems([{ id: "a", text: "Cottage Cheese" }, { id: "b", text: "Fat free Cheese" }], ["cheese"]);
    expect(m.ambiguous).toEqual([{ name: "cheese", options: ["Cottage Cheese", "Fat free Cheese"] }]);
    expect(m.unmatched).toEqual([]);
  });
  it("won't guess when a partial name matches several items", () => {
    const m = matchChecklistItems([{ id: "a", text: "Whole milk", is_checked: false }, { id: "b", text: "Almond milk", is_checked: false }], ["milk"]);
    expect(m.rows).toEqual([]);
    expect(m.unmatched).toEqual([]);
    expect(m.ambiguous[0].name).toBe("milk");
  });
});

describe("edit_checklist tool schema", () => {
  it("requires goal_id and action, with the four actions", () => {
    const tool = ASSISTANT_TOOLS.find((t) => t.name === "edit_checklist")!;
    expect(tool.input_schema.required).toEqual(["goal_id", "action"]);
    expect((tool.input_schema.properties as any).complete_goal.type).toBe("boolean");
    expect((tool.input_schema.properties as any).action.enum).toEqual(["check", "missing", "uncheck", "remove", "add"]);
  });
});
