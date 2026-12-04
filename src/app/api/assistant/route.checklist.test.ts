// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// STAN-SAFETY-15: at the route, a checklist request writes to the list and leaves the Task alone. Nothing real is called.
const goals = [{ id: "shop", title: "Groceries", status: "not_started" }];
const items = [{ goal_id: "shop", text: "Milk", status: "pending", is_checked: false, position: 0 }];
const from = (table: string) => {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "update"]) chain[m] = () => chain;
  const one = () => (table === "profiles" ? { assistant_uses_this_period: 1, assistant_period_reset_at: "2999-01-01T00:00:00Z" } : { id: "p" });
  chain.single = async () => ({ data: one(), error: null });
  chain.maybeSingle = async () => ({ data: one(), error: null });
  chain.then = (r: (v: unknown) => unknown) => r({ data: table === "goals" ? goals : table === "goal_checklist_items" ? items : [], error: null });
  return chain;
};
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) }, from }) }));
const callProvider = vi.fn();
vi.mock("@/lib/assistant/providers", () => ({ getActiveProvider: () => "gemini", getProviderApiKeyEnvVar: () => "GEMINI_API_KEY", callProvider: () => callProvider() }));
const editChecklistAction = vi.fn();
const updateGoalStatusAction = vi.fn();
vi.mock("@/lib/assistant/serverActions", () => ({ editChecklistAction: (...a: unknown[]) => editChecklistAction(...a), updateGoalStatusAction: (...a: unknown[]) => updateGoalStatusAction(...a) }));

import { POST } from "./route";

const ask = async (message: string) =>
  (await POST(new NextRequest("http://x/api/assistant", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ message, todayISO: "2026-12-04", tomorrowISO: "2026-12-05" }) }))).json();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("GEMINI_API_KEY", "test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://x");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  callProvider.mockResolvedValue({ toolCall: { name: "edit_checklist", input: { goal_id: "shop", action: "check", items: ["milk"], complete_goal: true } }, text: "" });
  editChecklistAction.mockResolvedValue({ title: "Groceries", goalStatus: "not_started", allDone: false, action: "check", changed: ["Milk"], unmatched: [], ambiguous: [] });
});
afterEach(() => vi.unstubAllEnvs());

describe("the route and a checklist request", () => {
  it("checks off the item and leaves the task open, saying so", async () => {
    const body = await ask("check off milk");
    expect(editChecklistAction).toHaveBeenCalledTimes(1);
    expect(updateGoalStatusAction).not.toHaveBeenCalled();
    expect(body.message).toBe('Checked off "Milk" on "Groceries". The task itself is still open: say "mark the task completed" if you want that too.');
  });

  it("completes the task when asked", async () => {
    const body = await ask("check off milk and complete the task");
    expect(updateGoalStatusAction).toHaveBeenCalledTimes(1);
    expect(body.message).toMatch(/Marked "Groceries" as completed/);
  });

  it("offers a mixed command without the unasked completion, and writes nothing yet", async () => {
    const body = await ask("check off milk and remove eggs");
    expect(body.requiresConfirmation).toBe(true);
    expect(body.confirmAction.input.complete_goal).toBeUndefined();
    expect(body.message).not.toMatch(/complete the task/);
    expect(editChecklistAction).not.toHaveBeenCalled();
  });

  it("writes nothing for mis-heard speech", async () => {
    expect((await ask("biding")).message).toMatch(/haven't changed anything/);
    expect(editChecklistAction).not.toHaveBeenCalled();
    expect(updateGoalStatusAction).not.toHaveBeenCalled();
  });
});
