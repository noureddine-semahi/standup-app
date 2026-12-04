import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";

// TASK-RESCHEDULE-16: the real Tomorrow page with its data layer replaced. A Task rescheduled off Tomorrow keeps its row
// there (as history) and must not be listed, while a postponed row with no reschedule on record still shows.
const api = vi.hoisted(() => ({ getPlanWithGoals: vi.fn(), deleteGoal: vi.fn(), upsertGoals: vi.fn() }));
const rows = vi.hoisted(() => ({ goal_reschedules: [] as Record<string, unknown>[] }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/tomorrow",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => {
  const tableProxy = (table: string): unknown => {
    const filters: ((r: Record<string, unknown>) => boolean)[] = [];
    const data = () => (table === "goal_reschedules" ? rows.goal_reschedules.filter((r) => filters.every((f) => f(r))) : []);
    const proxy: unknown = new Proxy({} as Record<string, unknown>, {
      get(_t, prop) {
        if (prop === "then") return (res: (v: unknown) => unknown) => Promise.resolve({ data: data(), error: null, count: 0 }).then(res);
        if (prop === "single" || prop === "maybeSingle") return () => Promise.resolve({ data: null, error: null });
        return (col: string, val: unknown) => {
          if (prop === "eq") filters.push((r) => r[col] === val);
          if (prop === "in") filters.push((r) => (val as unknown[]).includes(r[col]));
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
        getSession: () => Promise.resolve({ data: { session: { user: { id: "u1" } } }, error: null }),
        getUser: () => Promise.resolve({ data: { user: { id: "u1" } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
    },
  };
});
vi.mock("@/lib/supabase/db", async () => {
  const actual = await vi.importActual<typeof import("@/lib/supabase/db")>("@/lib/supabase/db");
  return {
    ...actual,
    ...api,
    getStreakPassCoveredDates: vi.fn().mockResolvedValue(new Set()),
    getMyGoalAssignmentsWithLiveTasks: vi.fn().mockResolvedValue([]),
    getChecklistItemsForGoals: vi.fn().mockResolvedValue({}),
  };
});
vi.mock("@/lib/supabase/entitlements", () => ({ getMyEntitlement: vi.fn().mockResolvedValue({ tier: "free" }) }));
vi.mock("@/lib/useFeatureFlags", () => ({ useLimitReachedText: () => () => "", useFeatureFlag: () => false, useFeatureFlags: () => ({}) }));

import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import TomorrowPage from "./page";

const goal = (id: string, title: string, status: string, sort_order: number) => ({
  id, plan_id: "plan1", user_id: "u1", title, details: null, status, sort_order, priority: 3,
  reviewed_at: null, outcome_goal_id: null, link_url: null, created_at: "2026-12-04T08:00:00Z",
});

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T12:00:00"));
  for (const fn of Object.values(api)) fn.mockReset();
  api.getPlanWithGoals.mockResolvedValue({
    plan: { id: "plan1", user_id: "u1", plan_date: "2026-12-05", status: "draft" },
    goals: [goal("gw", "Call Goodwin", "postponed", 0), goal("g2", "Buy stamps", "not_started", 1), goal("g3", "Half-saved move", "postponed", 2)],
  });
  rows.goal_reschedules = [{ from_goal_id: "gw", to_date: "2026-12-07", materialized: false, materialized_goal_id: null }];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Tomorrow after a Task is rescheduled away (TASK-RESCHEDULE-16)", () => {
  it("does not list it, on first load or after a reload, and never deletes it", async () => {
    for (let load = 0; load < 2; load++) {
      render(
        <LanguageProvider>
          <TomorrowPage />
        </LanguageProvider>
      );
      await screen.findByDisplayValue("Buy stamps");
      await waitFor(() => expect(screen.queryByDisplayValue("Call Goodwin")).toBeNull());
      expect(screen.getByDisplayValue("Half-saved move")).toBeTruthy();
      cleanup();
    }
    expect(api.deleteGoal).not.toHaveBeenCalled();
  });
});
