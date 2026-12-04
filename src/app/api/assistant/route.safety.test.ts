// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// STAN-SAFETY-14: whatever the model picks, the route writes only what the user's words allow. Nothing real is called.
const writes: { table: string; patch: Record<string, unknown> }[] = [];
const goal = { id: "work", plan_id: "p1", title: "Go to work", status: "completed", reviewed_at: "2026-12-04T08:00:00Z", priority: 3 };
const from = (table: string) => {
  const chain: Record<string, unknown> = {};
  let patch: Record<string, unknown> | null = null;
  for (const m of ["select", "eq", "neq", "in", "is", "not", "order", "limit"]) chain[m] = () => chain;
  chain.update = (p: Record<string, unknown>) => ((patch = p), writes.push({ table, patch: p }), chain);
  chain.insert = (p: Record<string, unknown>) => (writes.push({ table, patch: p }), chain);
  const one = () => (table === "profiles" ? { assistant_uses_this_period: 1, assistant_period_reset_at: "2999-01-01T00:00:00Z" } : table === "goals" ? goal : { id: "p1" });
  chain.single = async () => ({ data: one(), error: null });
  chain.maybeSingle = async () => ({ data: one(), error: null });
  chain.then = (r: (v: unknown) => unknown) => r({ data: table === "goals" && !patch ? [goal] : [], error: null });
  return chain;
};
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) }, from, rpc: async () => ({ data: null, error: null }) }),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));
const callProvider = vi.fn();
vi.mock("@/lib/assistant/providers", () => ({ getActiveProvider: () => "gemini", getProviderApiKeyEnvVar: () => "GEMINI_API_KEY", callProvider: (...a: unknown[]) => callProvider(...a) }));

import { POST } from "./route";
import { ASSISTANT_TOOLS } from "@/lib/assistant/tools";

const ask = async (body: Record<string, unknown>) =>
  (await POST(new NextRequest("http://x/api/assistant", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ todayISO: "2026-12-04", tomorrowISO: "2026-12-05", ...body }) }))).json();
const model = (name: string, input: Record<string, unknown>) => callProvider.mockResolvedValue({ toolCall: { name, input }, text: "" });
const goalWrites = () => writes.filter((w) => w.table === "goals").map((w) => w.patch);

beforeEach(() => {
  vi.clearAllMocks();
  writes.length = 0;
  vi.stubEnv("GEMINI_API_KEY", "test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://x");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
});
afterEach(() => vi.unstubAllEnvs());

describe("assistant route safety", () => {
  it.each(["biding", "bystand", "go to work"])("writes nothing for %j even if the model completes a task", async (message) => {
    model("update_goal_status", { goal_id: "work", status: "completed" });
    const body = await ask({ message });
    expect(body.message).toMatch(/haven't changed anything/);
    expect(body.actionTaken).toBeUndefined();
    expect(body.requiresConfirmation).toBeUndefined();
    expect(writes).toEqual([]); // not even a usage count
  });

  it("offers pending as Not started, not In progress, when 'it' is a guess", async () => {
    model("update_goal_status", { goal_id: "work", status: "in_progress" });
    const body = await ask({ message: "Put it back to pending" });
    expect(body).toMatchObject({ requiresConfirmation: true, confirmAction: { name: "update_goal_status", input: { status: "not_started" } } });
    expect(body.message).toBe('Mark "Go to work" as not started? Nothing has changed yet.');
    expect(writes).toEqual([]);
  });

  it("saves Not started and clears the reviewed mark, straight after a change to that task", async () => {
    model("update_goal_status", { goal_id: "work", status: "in_progress" });
    const body = await ask({ message: "Put it back to pending", recentGoalId: "work" });
    expect(body).toMatchObject({ actionTaken: "update_goal_status", goalId: "work", message: 'Marked "Go to work" as not started.' });
    expect(goalWrites()).toEqual([{ status: "not_started", reviewed_at: null }]);
  });

  it("applies the same once tapped", async () => {
    const body = await ask({ confirmedAction: { name: "update_goal_status", input: { goal_id: "work", status: "not_started" } } });
    expect(body.actionTaken).toBe("update_goal_status");
    expect(goalWrites()).toEqual([{ status: "not_started", reviewed_at: null }]);
    expect(callProvider).not.toHaveBeenCalled();
  });

  it("still runs a plain request", async () => {
    model("update_goal_status", { goal_id: "work", status: "completed" });
    expect((await ask({ message: "mark go to work completed" })).actionTaken).toBe("update_goal_status");
    expect(goalWrites()).toContainEqual({ status: "completed" });
  });

  it("keeps the words of the earlier exchange intact", async () => {
    callProvider.mockResolvedValue({ toolCall: null, text: "ok" });
    await ask({ message: "yes", history: { user: "check this list", assistant: "Which sauces?" } });
    expect(callProvider.mock.calls[0][2]).toContain('"check this list"');
    expect(callProvider.mock.calls[0][2]).toContain('"Which sauces?"');
  });

  it("lets the model choose Not started at all", () => {
    const tool = ASSISTANT_TOOLS.find((t) => t.name === "update_goal_status")!;
    expect((tool.input_schema.properties as { status: { enum: readonly string[] } }).status.enum).toContain("not_started");
  });
});
