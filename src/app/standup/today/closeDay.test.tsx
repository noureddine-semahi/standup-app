import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, waitFor } from "@testing-library/react";

// Closing the day from the real Today page (data layer replaced): a rescheduled Task is an actioned Task, even with no reviewed_at.
const api = vi.hoisted(() => ({
  getPlanWithGoals: vi.fn(),
  getMyGoalAssignmentsWithLiveTasks: vi.fn(),
  getAssigneeChecklists: vi.fn(),
  getChecklistItemsForGoals: vi.fn(),
}));
const writes = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/today",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
// Any table query resolves to "no rows"; any rpc to "no data". Every insert/update/delete/upsert is recorded in `writes`.
vi.mock("@/lib/supabase/client", () => {
  const tableProxy = (table: string): unknown => {
    const chain: Record<string, unknown> = {};
    const proxy: unknown = new Proxy(chain, {
      get(_t, prop) {
        if (prop === "then") return (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(res);
        if (prop === "single" || prop === "maybeSingle") return () => Promise.resolve({ data: null, error: null });
        return () => {
          if (prop === "insert" || prop === "update" || prop === "delete" || prop === "upsert") writes.list.push(`${String(prop)}:${table}`);
          return proxy;
        };
      },
    });
    return proxy;
  };
  return {
    supabase: {
      from: (table: string) => tableProxy(table),
      rpc: () => Promise.resolve({ data: [], error: null }),
      channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
      removeChannel: () => {},
      auth: {
        getSession: () => Promise.resolve({ data: { session: { user: { id: "dean" } } }, error: null }),
        getUser: () => Promise.resolve({ data: { user: { id: "dean" } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
    },
  };
});
vi.mock("@/lib/supabase/db", async () => {
  const actual = await vi.importActual<typeof import("@/lib/supabase/db")>("@/lib/supabase/db");
  return { ...actual, ...api, getStreakPassCoveredDates: vi.fn().mockResolvedValue(new Set()) };
});
vi.mock("@/lib/supabase/entitlements", () => ({ getMyEntitlement: vi.fn().mockResolvedValue({ tier: "free" }) }));
vi.mock("@/lib/useFeatureFlags", () => ({ useLimitReachedText: () => () => "", useFeatureFlag: () => false, useFeatureFlags: () => ({}) }));

import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import TodayPage from "./page";

const TODAY = "2026-11-18";
const goal = (id: string, over: Record<string, unknown>) => ({
  id, plan_id: "plan1", user_id: "dean", title: "Task " + id, details: null, status: "not_started", sort_order: 0, priority: 3,
  reviewed_at: null, outcome_goal_id: null, rescheduled_to: null, link_url: null, created_at: "2026-11-18T08:00:00Z", ...over,
});

function mount(goals: unknown[]) {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() });
  api.getPlanWithGoals.mockResolvedValue({ plan: { id: "plan1", user_id: "dean", plan_date: TODAY, status: "draft" }, goals });
  api.getMyGoalAssignmentsWithLiveTasks.mockResolvedValue([]);
  api.getChecklistItemsForGoals.mockResolvedValue({});
  api.getAssigneeChecklists.mockResolvedValue({});
  return render(
    <LanguageProvider>
      <TodayPage />
    </LanguageProvider>
  );
}

const ready = () => waitFor(() => expect(document.querySelector(".today-day-slider")).not.toBeNull());

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(TODAY + "T12:00:00"));
  for (const fn of Object.values(api)) fn.mockReset();
  writes.list = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Today: closing the day with rescheduled Tasks", () => {
  const done = goal("a", { status: "completed", reviewed_at: "2026-11-18T09:00:00Z" });
  const button = () => document.querySelector(".today-day-slider") as HTMLButtonElement;
  it("unlocks the slider when the only unstamped Task was rescheduled", async () => {
    mount([done, goal("b", { status: "postponed" })]);
    await ready();
    await waitFor(() => expect(button().disabled).toBe(false));
  });
  it("stays locked while a Task still has no status", async () => {
    mount([done, goal("b", { status: "postponed" }), goal("c", {})]);
    await ready();
    expect(button().disabled).toBe(true);
  });
  it("stays locked while a Task is in progress", async () => {
    mount([done, goal("c", { status: "in_progress", reviewed_at: "2026-11-18T09:00:00Z" })]);
    await ready();
    expect(button().disabled).toBe(true);
  });
});
