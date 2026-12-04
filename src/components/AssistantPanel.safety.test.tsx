import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";

// STAN-SAFETY-14: what the panel sends and shows around a guarded action.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) } } }));

const fetchSpy = vi.fn();
const answer = (body: Record<string, unknown>) => ({ ok: true, json: async () => body });
const sent = (i: number) => JSON.parse(fetchSpy.mock.calls[i][1].body);
function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 50) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(50, left))));
}
async function open() {
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  window.localStorage.setItem("standup.assistant.voiceEnabled", "0");
  render(<LanguageProvider><AssistantProvider><Launcher /></AssistantProvider></LanguageProvider>);
  fireEvent.click(screen.getByText("launch"));
  await advance(50);
}
async function type(text: string) {
  const box = screen.getByRole("textbox");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  await advance(50);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("which task 'it' may mean", () => {
  it("is sent with the very next request only", async () => {
    fetchSpy.mockResolvedValueOnce(answer({ message: "Done.", actionTaken: "update_goal_status", goalId: "work" })).mockResolvedValue(answer({ message: "Sure." }));
    await open();
    await type("mark go to work done");
    await type("put it back to pending");
    await type("and again");
    expect(sent(0).recentGoalId).toBeUndefined();
    expect(sent(1).recentGoalId).toBe("work");
    expect(sent(2).recentGoalId).toBeUndefined();
  });

  it("is forgotten when something else is asked in between", async () => {
    fetchSpy.mockResolvedValue(answer({ message: "Done.", actionTaken: "update_goal_status", goalId: "work" }));
    await open();
    await type("mark go to work done");
    await type("open the moon");
    await type("put it back to pending");
    expect(sent(1).recentGoalId).toBeUndefined();
  });
});

describe("a change waiting for a tap", () => {
  const ask = answer({ message: 'Mark "Go to work" as not started? Nothing has changed yet.', requiresConfirmation: true, confirmAction: { name: "update_goal_status", input: { goal_id: "work", status: "not_started" } } });
  it("is offered without delete wording, and sent only when tapped", async () => {
    fetchSpy.mockResolvedValueOnce(ask).mockResolvedValue(answer({ message: "Marked.", actionTaken: "update_goal_status", goalId: "work" }));
    await open();
    await type("put it back to pending");
    expect(screen.queryByText("Yes, delete it")).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Yes, do it"));
    await advance(50);
    expect(sent(1).confirmedAction.input.status).toBe("not_started");
  });

  it("is dropped by saying goodbye, which closes Stan", async () => {
    fetchSpy.mockResolvedValue(ask);
    await open();
    await type("put it back to pending");
    await type("bye");
    await advance(2500);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
