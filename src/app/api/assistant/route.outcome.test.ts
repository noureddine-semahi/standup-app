// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// STAN-FEEDBACK-13: the route says when an action failed, and when one ran without changing anything. Nothing real is called.
const usageRow = { assistant_uses_this_period: 1, assistant_period_reset_at: "2999-01-01T00:00:00Z" };
const goals = [{ id: "g", title: "Groceries", status: "not_started" }];
const table = (name: string) => {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "update"]) chain[m] = () => chain;
  chain.single = async () => ({ data: usageRow, error: null });
  chain.maybeSingle = async () => ({ data: name === "daily_plans" ? { id: "p" } : null, error: null });
  chain.then = (r: (v: unknown) => unknown) => r({ data: name === "goals" ? goals : [], error: null });
  return chain;
};
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) }, from: table }) }));
const callProvider = vi.fn();
vi.mock("@/lib/assistant/providers", () => ({ getActiveProvider: () => "gemini", getProviderApiKeyEnvVar: () => "GEMINI_API_KEY", callProvider: () => callProvider() }));
const editChecklistAction = vi.fn();
const updateGoalStatusAction = vi.fn();
vi.mock("@/lib/assistant/serverActions", () => ({ editChecklistAction: () => editChecklistAction(), updateGoalStatusAction: () => updateGoalStatusAction() }));

import { POST } from "./route";

// A request the safety check lets through: it asks for the action and names the task.
const ask = async () => {
  const res = await POST(new NextRequest("http://x/api/assistant", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ message: "check off milk and mark groceries completed", todayISO: "2026-12-04", tomorrowISO: "2026-12-05" }) }));
  return { status: res.status, body: await res.json() };
};
const checklist = (changed: string[]) => ({ title: "Groceries", goalStatus: "not_started", allDone: false, action: "check", changed, unmatched: changed.length ? [] : ["milk"], ambiguous: [] });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("GEMINI_API_KEY", "test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://x");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
});
afterEach(() => vi.unstubAllEnvs());

describe("assistant route outcomes", () => {
  const edit = (extra = {}) => callProvider.mockResolvedValue({ toolCall: { name: "edit_checklist", input: { goal_id: "g", action: "check", items: ["milk"], ...extra } }, text: "" });

  it("marks an edit that wrote nothing", async () => {
    edit();
    editChecklistAction.mockResolvedValue(checklist([]));
    expect((await ask()).body).toMatchObject({ actionTaken: "edit_checklist", unchanged: true });
  });

  it("does not mark one that changed items", async () => {
    edit();
    editChecklistAction.mockResolvedValue(checklist(["Milk"]));
    expect((await ask()).body.unchanged).toBeUndefined();
  });

  it("does not mark one that still completed the task", async () => {
    edit({ complete_goal: true });
    editChecklistAction.mockResolvedValue(checklist([]));
    updateGoalStatusAction.mockResolvedValue({});
    expect((await ask()).body.unchanged).toBeUndefined();
  });

  it("names the action that failed", async () => {
    callProvider.mockResolvedValue({ toolCall: { name: "update_goal_status", input: { goal_id: "g", status: "completed" } }, text: "" });
    updateGoalStatusAction.mockRejectedValue(new Error("nope"));
    const r = await ask();
    expect(r.status).toBe(500);
    expect(r.body).toMatchObject({ message: "nope", actionFailed: "update_goal_status" });
    expect(r.body.actionTaken).toBeUndefined();
  });
});
