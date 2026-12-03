import { describe, it, expect } from "vitest";
import { resolveNavigation, parseDatePhrase, NAV_DESTINATIONS } from "./navigation";

const TODAY = "2026-12-03"; // a Thursday

const go = (text: string) => {
  const r = resolveNavigation(text, TODAY);
  return r.kind === "go" ? r.path : r.kind;
};

describe("resolveNavigation: pages", () => {
  it.each([
    ["Take me to my calendar.", "/standup/calendar"],
    ["open tomorrow", "/standup/tomorrow"],
    ["go to the dashboard", "/standup/dashboard"],
    ["Show me my notes", "/standup/tools?tab=notes"],
    ["Go to my backlog", "/standup/tools?tab=backlog"],
    ["open lists", "/standup/tools?tab=lists"],
    ["open routines", "/standup/tools?tab=routines"],
    ["show recurring tasks", "/standup/tools?tab=routines"],
    ["open tools", "/standup/tools"],
    ["assigned tasks", "/standup/assignments"],
    ["go to community", "/standup/social"],
    ["open my connections", "/standup/social?tab=friends"],
    ["progress & insights", "/standup/history"],
    ["open settings", "/standup/settings"],
    ["can you please open my profile", "/standup/profile"],
    ["review today", "/standup/today"],
    ["calendar", "/standup/calendar"],
  ])("%s -> %s", (text, path) => expect(go(text)).toBe(path));

  it("understands Spanish", () => {
    expect(go("llévame al calendario")).toBe("/standup/calendar");
    expect(go("abre mis notas")).toBe("/standup/tools?tab=notes");
    expect(go("ir a configuración")).toBe("/standup/settings");
    expect(go("muéstrame mis listas")).toBe("/standup/tools?tab=lists");
    expect(go("abre mañana")).toBe("/standup/tomorrow");
    expect(go("ir a comunidad")).toBe("/standup/social");
    expect(go("abre rutinas")).toBe("/standup/tools?tab=routines");
  });

  it("tab destinations carry the page + tab so an open page can switch without a reload", () => {
    const r = resolveNavigation("open notes", TODAY);
    expect(r).toMatchObject({ kind: "go", tab: { page: "/standup/tools", tab: "notes" } });
  });

  it("team goals open the Community feed and say so (they have no page of their own)", () => {
    expect(resolveNavigation("show team goals", TODAY)).toMatchObject({ kind: "go", path: "/standup/social?tab=myFeed", note: "teamGoals" });
  });
});

describe("resolveNavigation: dates", () => {
  it.each([
    ["show my tasks for next Monday", "/standup/date/2026-12-07"],
    ["open friday", "/standup/tomorrow"],
    ["go to december 25", "/standup/date/2026-12-25"],
    ["open 2026-12-10", "/standup/date/2026-12-10"],
    ["open today", "/standup/today"],
    ["show yesterday", "/standup/date/2026-12-02"],
    ["abre el lunes", "/standup/date/2026-12-07"],
    ["abre 5 de enero", "/standup/date/2027-01-05"],
    ["open next thursday", "/standup/date/2026-12-10"],
    ["open thursday", "/standup/today"],
  ] as [string, string][])("%s -> %s", (text, path) => expect(go(text)).toBe(path));

  it("parseDatePhrase handles formats and rejects nonsense", () => {
    expect(parseDatePhrase("dec 5", TODAY)).toBe("2026-12-05");
    expect(parseDatePhrase("5 december", TODAY)).toBe("2026-12-05");
    expect(parseDatePhrase("march 3", TODAY)).toBe("2027-03-03"); // next occurrence
    expect(parseDatePhrase("february 30", TODAY)).toBeNull();
    expect(parseDatePhrase("costco run", TODAY)).toBeNull();
  });
});

describe("resolveNavigation: back, ambiguity, and what it leaves alone", () => {
  it("back", () => {
    for (const t of ["go back", "back", "Go back.", "volver", "atrás"]) expect(resolveNavigation(t, TODAY).kind).toBe("back");
  });

  it("'tasks' is ambiguous and offers Today / Tomorrow / Assigned", () => {
    const r = resolveNavigation("show my tasks", TODAY);
    expect(r.kind).toBe("ambiguous");
    expect(r.kind === "ambiguous" && r.options.map((o) => o.path)).toEqual(["/standup/today", "/standup/tomorrow", "/standup/assignments"]);
  });

  it("an unmatched short 'open X' is reported as unknown; longer or non-navigation requests go to the normal Assistant", () => {
    expect(resolveNavigation("open the moon", TODAY).kind).toBe("unknown");
    expect(resolveNavigation("open a new task to buy milk for costco", TODAY).kind).toBe("none");
    expect(resolveNavigation("add a task to call the dentist tomorrow", TODAY).kind).toBe("none");
    expect(resolveNavigation("check off milk and eggs on costco trip", TODAY).kind).toBe("none");
    expect(resolveNavigation("mark my workout done", TODAY).kind).toBe("none");
    expect(resolveNavigation("show me what is blocked", TODAY).kind).toBe("none");
    expect(resolveNavigation("", TODAY).kind).toBe("none");
  });
});

describe("resolveNavigation: Finances", () => {
  it.each([
    ["open finances", "/standup/finances"],
    ["take me to the financial planner", "/standup/finances?tab=planner"],
    ["go to planner", "/standup/finances?tab=planner"],
    ["open payments", "/standup/finances?tab=payments"],
    ["show my bills", "/standup/finances?tab=bills"],
    ["open subscriptions", "/standup/finances?tab=subscriptions"],
    ["finances overview", "/standup/finances?tab=overview"],
    ["open calculators", "/standup/finances?tab=calculators"],
    ["open the salary calculator", "/standup/finances?tab=calculators&calc=salary"],
    ["abre finanzas", "/standup/finances"],
    ["Open the financial planner.", "/standup/finances?tab=planner"],
    ["open the planner in finances", "/standup/finances?tab=planner"],
    ["abre pagos en finanzas", "/standup/finances?tab=payments"],
    ["I want to open the financial planner", "/standup/finances?tab=planner"],
    ["llevame al planificador financiero", "/standup/finances?tab=planner"],
    ["abre pagos", "/standup/finances?tab=payments"],
    ["ver suscripciones", "/standup/finances?tab=subscriptions"],
    ["abre la calculadora de salario", "/standup/finances?tab=calculators&calc=salary"],
  ])("%s -> %s", (text, path) => expect(go(text)).toBe(path));

  it("carries the page, tab and calculator so an already-open Finances page can switch without reloading", () => {
    const r = resolveNavigation("open the salary calculator", TODAY);
    expect(r.kind === "go" && r.tab).toEqual({ page: "/standup/finances", tab: "calculators", calc: "salary" });
  });

  it("leaves task and goal commands to the normal Assistant", () => {
    for (const text of ["Add a goal to open the financial planner", "open a new task for Costco", "mark open the dashboard done", "add a task to pay the bills"])
      expect(resolveNavigation(text, TODAY).kind).toBe("none");
  });

  it("never opens admin pages", () => {
    expect(go("open admin")).toBe("unknown");
    expect(go("go to admin billing")).toBe("unknown");
  });
});

describe("registry safety", () => {
  it("every destination is an in-app /standup path (no external or arbitrary URLs) and never an admin page", () => {
    for (const d of NAV_DESTINATIONS) {
      expect(d.path.startsWith("/standup/")).toBe(true);
      expect(d.path).not.toMatch(/admin|\/\/|:/);
    }
  });
});
