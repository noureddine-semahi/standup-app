import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));
const getSession = vi.fn(async () => ({ data: { session: null } }));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: () => getSession() } } }));
const loadTodaysTasks = vi.fn();
vi.mock("@/lib/assistant/todayTasks", () => ({ loadTodaysTasks: () => loadTodaysTasks() }));

class FakeUtterance {
  text: string;
  lang = "";
  voice: any = null;
  rate = 1;
  pitch = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}
let spoken: FakeUtterance[] = [];
const cancel = vi.fn();
const synth = {
  speak: vi.fn((u: FakeUtterance) => spoken.push(u)),
  cancel,
  getVoices: () => [{ name: "Microsoft David", lang: "en-US", localService: true }],
};
const fetchSpy = vi.fn();
const TASKS = [
  { id: "a", title: "Write report", status: "in_progress", timeOfDay: null },
  { id: "b", title: "Call Sam", status: "completed", timeOfDay: "09:30:00" },
  { id: "c", title: "Pay rent", status: "postponed", timeOfDay: null },
];

function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
function mount() {
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  return render(
    <LanguageProvider>
      <AssistantProvider>
        <Launcher />
      </AssistantProvider>
    </LanguageProvider>
  );
}
const last = () => spoken[spoken.length - 1];
async function ask(text: string) {
  fireEvent.click(screen.getByText("launch"));
  const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}
/** Plays the current utterance through to its end, the way the engine would. */
function finishSpeaking() {
  act(() => last().onstart?.());
  act(() => last().onend?.());
}
const activeTitle = () => document.querySelector('.assistant-tasks-item[data-active="true"] .assistant-tasks-name')?.textContent ?? null;

beforeEach(() => {
  spoken = [];
  vi.clearAllMocks();
  window.localStorage.clear();
  (window as any).speechSynthesis = synth;
  (window as any).SpeechSynthesisUtterance = FakeUtterance;
  (globalThis as any).SpeechSynthesisUtterance = FakeUtterance;
  vi.stubGlobal("fetch", fetchSpy);
  loadTodaysTasks.mockResolvedValue(TASKS);
});
afterEach(() => {
  delete (window as any).speechSynthesis;
  delete (window as any).SpeechSynthesisUtterance;
  vi.unstubAllGlobals();
});

describe("Today's tasks presentation", () => {
  it("shows the user's real tasks with their statuses, with no AI request", async () => {
    mount();
    await ask("Stan, show me today's tasks.");
    expect(await screen.findByTestId("task-presentation")).toBeTruthy();
    const items = document.querySelectorAll(".assistant-tasks-item");
    expect(items.length).toBe(3);
    expect(items[0].textContent).toContain("Write report");
    expect(items[0].textContent).toContain("In progress");
    expect(items[2].textContent).toContain("Rescheduled"); // "postponed" keeps its existing display name
    expect(screen.getByTestId("assistant-stage").getAttribute("data-stage")).toBe("presentation");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(loadTodaysTasks).toHaveBeenCalledTimes(1);
  });

  it.each(["What are my goals today?", "Read my tasks for today"])("also answers %s", async (q) => {
    mount();
    await ask(q);
    expect(await screen.findByTestId("tasks-list")).toBeTruthy();
  });

  it("reads one item at a time from the real speech events, highlighting the current one, and never closes the list", async () => {
    mount();
    await ask("show me today's tasks");
    await waitFor(() => expect(spoken.length).toBe(1));
    expect(last().text).toBe("You have 3 tasks today.");
    expect(activeTitle()).toBeNull(); // the summary is not a task
    finishSpeaking();
    await waitFor(() => expect(spoken.length).toBe(2));
    expect(last().text).toMatch(/Write report/);
    expect(activeTitle()).toBe("Write report");
    finishSpeaking();
    await waitFor(() => expect(spoken.length).toBe(3));
    expect(activeTitle()).toContain("Call Sam");
    finishSpeaking();
    await waitFor(() => expect(spoken.length).toBe(4));
    finishSpeaking();
    await waitFor(() => expect(activeTitle()).toBeNull()); // reading finished
    expect(screen.getByTestId("task-presentation")).toBeTruthy(); // still open until dismissed
    expect(spoken.length).toBe(4);
  });

  it("stops reading when speech is interrupted (voice turned off): no further items, no highlight", async () => {
    mount();
    await ask("show me today's tasks");
    await waitFor(() => expect(spoken.length).toBe(1));
    finishSpeaking();
    await waitFor(() => expect(activeTitle()).toBe("Write report"));
    fireEvent.click(screen.getByTestId("stan-voice-toggle"));
    expect(cancel).toHaveBeenCalled();
    expect(activeTitle()).toBeNull();
    await new Promise((r) => setTimeout(r, 600));
    expect(spoken.length).toBe(1); // the next item was never handed to the voice
    expect(screen.getByTestId("tasks-list")).toBeTruthy(); // still reviewable
  });

  it("shows the list without speaking when voice is off", async () => {
    window.localStorage.setItem("standup.assistant.voiceEnabled", "0");
    mount();
    await ask("show me today's tasks");
    expect(await screen.findByTestId("tasks-list")).toBeTruthy();
    expect(spoken.length).toBe(0);
    expect(activeTitle()).toBeNull();
  });

  it("has an empty state and invents nothing", async () => {
    loadTodaysTasks.mockResolvedValue([]);
    mount();
    await ask("show me today's tasks");
    expect((await screen.findByTestId("tasks-empty")).textContent).toMatch(/no tasks planned/);
    expect(document.querySelectorAll(".assistant-tasks-item").length).toBe(0);
  });

  it("reports a failed load honestly (no sample tasks) and retries", async () => {
    loadTodaysTasks.mockRejectedValueOnce(new Error("Not authenticated"));
    mount();
    await ask("show me today's tasks");
    const retry = await screen.findByTestId("tasks-retry");
    expect(document.querySelectorAll(".assistant-tasks-item").length).toBe(0);
    expect(screen.getByRole("alert").textContent).toMatch(/couldn.t load/);
    fireEvent.click(retry);
    expect(await screen.findByTestId("tasks-list")).toBeTruthy();
    expect(document.querySelectorAll(".assistant-tasks-item").length).toBe(3);
  });

  it("returns to the conversation on Back: history kept, unsent input kept, Stan tap still there", async () => {
    mount();
    await ask("show me today's tasks");
    await screen.findByTestId("tasks-list");
    fireEvent.click(screen.getByTestId("tasks-back"));
    expect(screen.queryByTestId("task-presentation")).toBeNull();
    expect(screen.getByTestId("stan-tap")).toBeTruthy();
    expect(screen.getByRole("textbox")).toBeTruthy();
    // The reply stays in the output area; and reading stopped.
    await new Promise((r) => setTimeout(r, 500));
    expect(cancel).toHaveBeenCalled();
  });

  it("Esc leaves the presentation first and only then closes the Assistant", async () => {
    mount();
    await ask("show me today's tasks");
    await screen.findByTestId("task-presentation");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("task-presentation")).toBeNull();
    expect(document.querySelector(".assistant-orb")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(document.querySelector(".assistant-orb")).toBeNull());
  });

  it("does not hijack navigation or other requests", async () => {
    mount();
    await ask("open the financial planner");
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(loadTodaysTasks).not.toHaveBeenCalled();
  });
});
