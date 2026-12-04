import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";

// STAN-NAV-09: the same command, typed or spoken, goes to the same place once, and changes nothing.
const push = vi.fn();
const back = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back, replace, refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
// The only thing offered is a session: touching any table or the AI would fail the test.
const getSession = vi.fn(async () => ({ data: { session: null } }));
const from = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: () => getSession() }, from: (...a: unknown[]) => from(...a), rpc: (...a: unknown[]) => from(...a) } }));
const loadTodaysTasks = vi.fn();
vi.mock("@/lib/assistant/todayTasks", () => ({ loadTodaysTasks: () => loadTodaysTasks() }));

class FakeRec {
  static all: FakeRec[] = [];
  lang = ""; continuous = false; interimResults = false; maxAlternatives = 1; started = false; aborted = false;
  onresult: ((e: unknown) => void) | null = null;
  onerror: unknown = null; onend: unknown = null; onspeechstart: unknown = null; onspeechend: unknown = null;
  constructor() { FakeRec.all.push(this); }
  start() { this.started = true; }
  stop() { this.started = false; }
  abort() { this.started = false; this.aborted = true; }
  say(text: string) {
    act(() => { this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal: true })] }); });
  }
}
const mic = () => FakeRec.all.filter((r) => r.started && !r.aborted).pop()!;
class FakeUtterance {
  lang = ""; voice: unknown = null; rate = 1; pitch = 1; volume = 1;
  onstart: (() => void) | null = null; onend: (() => void) | null = null; onerror: unknown = null;
  constructor(public text: string) {}
}
let spoken: FakeUtterance[] = [];
const synth = { speak: vi.fn((u: FakeUtterance) => spoken.push(u)), cancel: vi.fn(), getVoices: () => [{ name: "Microsoft David", lang: "en-US", voiceURI: "us-m", localService: true }] };
const fetchSpy = vi.fn();

function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
/** The browser, for setting up and removing the fake speech and navigation objects. */
const browser = window as unknown as Record<string, unknown>;
const advance = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
async function open() {
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  render(<LanguageProvider><AssistantProvider><Launcher /></AssistantProvider></LanguageProvider>);
  fireEvent.click(screen.getByText("launch"));
  return (await screen.findByRole("textbox")) as HTMLTextAreaElement;
}
async function type(text: string) {
  const box = screen.getByRole("textbox");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  await advance(100);
}
/** Plays whatever Stan is saying (and anything queued after it) to the end, so the mic can open. */
async function stanFinishes() {
  for (let i = 0, done = 0; i < 12 && done < spoken.length; i++) {
    const u = spoken[done++];
    act(() => u.onstart?.());
    act(() => u.onend?.());
    await advance(1500);
  }
}
async function toVoice() {
  fireEvent.click(screen.getByTestId("stan-tap"));
  await advance(100);
}
async function say(text: string) {
  mic().say(text);
  await advance(1800); // the listener waits out a pause before treating the words as finished
}
const turns = () => [...document.querySelectorAll(".vt-msg:not(.vt-msg--interim)")].map((m) => `${m.getAttribute("data-role")}: ${m.textContent}`);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  FakeRec.all = [];
  spoken = [];
  vi.clearAllMocks();
  window.localStorage.clear();
  window.history.replaceState({}, "", "/standup/dashboard");
  browser.webkitSpeechRecognition = FakeRec;
  browser.speechSynthesis = synth;
  browser.SpeechSynthesisUtterance = FakeUtterance;
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  vi.stubGlobal("fetch", fetchSpy);
  loadTodaysTasks.mockResolvedValue([{ id: "a", title: "Write report", status: "in_progress", timeOfDay: null }]);
});
afterEach(() => {
  vi.useRealTimers();
  delete browser.webkitSpeechRecognition;
  delete browser.speechSynthesis;
  delete browser.SpeechSynthesisUtterance;
  delete browser.navigation;
  vi.unstubAllGlobals();
});
const untouched = () => {
  expect(fetchSpy).not.toHaveBeenCalled(); // no AI request, so no credit and no server action
  expect(getSession).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
};

const COMMANDS: [string, string, string][] = [
  ["Stan, could you please take me to tomorrow's page?", "/standup/tomorrow", "Plan Tomorrow opened."],
  ["Hey Stan, show me my calendar.", "/standup/calendar", "Calendar opened."],
  ["Can you open my routines?", "/standup/tools?tab=routines", "Routines opened."],
  ["um, take me to the notes page", "/standup/tools?tab=notes", "Notes opened."],
  ["Show me today's goals.", "/standup/today", "Today opened."],
];

describe("typing and voice parity", () => {
  it.each(COMMANDS)("typed: %s", async (command, path) => {
    await open();
    await type(command);
    expect(push.mock.calls).toEqual([[path]]);
    expect(replace).not.toHaveBeenCalled();
    untouched();
  });

  it.each(COMMANDS)("spoken: %s", async (command, path) => {
    await open();
    await toVoice();
    await say(command);
    expect(push.mock.calls).toEqual([[path]]);
    expect(turns()).toHaveLength(2); // the words and one reply, once each
    expect(turns()[0]).toBe(`user: ${command}`);
    expect(turns()[1]).toMatch(/opened\.$/);
    expect(spoken.at(-1)?.text).toMatch(/opened/);
    untouched();
  });

  it("keeps one ordered history across both modes", async () => {
    await open();
    await type("open my notes");
    await stanFinishes();
    await toVoice();
    await say("Hey Stan, show me my calendar.");
    expect(turns().map((t) => t.split(":")[0])).toEqual(["user", "stan", "user", "stan"]);
    expect(turns()[1]).toContain("Notes");
    expect(turns()[3]).toContain("Calendar");
    expect(push.mock.calls.map((c) => c[0])).toEqual(["/standup/tools?tab=notes", "/standup/calendar"]);
  });

  it("an echoed transcript does not navigate twice", async () => {
    await open();
    await toVoice();
    await say("open my calendar");
    const rec = FakeRec.all.at(-1)!;
    rec.say("open my calendar");
    await advance(100);
    expect(push).toHaveBeenCalledTimes(1);
  });
});

describe("carrying it out", () => {
  it("replaces, not stacks, the history entry for the page already showing", async () => {
    window.history.replaceState({}, "", "/standup/calendar");
    await open();
    await type("open my calendar");
    expect(replace.mock.calls).toEqual([["/standup/calendar"]]);
    expect(push).not.toHaveBeenCalled();
    expect(turns().at(-1)).toContain("Calendar opened.");
  });

  it.each(["Take me back.", "Return to the previous page.", "Okay Stan, go back"])("goes back once through the router: %s", async (command) => {
    window.history.pushState({}, "", "/standup/calendar");
    await open();
    await type(command);
    expect(back).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(turns().at(-1)).toContain("Went back.");
    untouched();
  });

  it("does not claim to go back when the browser says there is no earlier page in the app", async () => {
    window.history.pushState({}, "", "/standup/calendar");
    browser.navigation = { canGoBack: false };
    await open();
    await type("go back");
    expect(back).not.toHaveBeenCalled();
    expect(turns().at(-1)).toContain("There's nothing to go back to.");
  });

  it("'go back' beside today's task list returns to the conversation, not to another page", async () => {
    await open();
    await type("show me today's tasks");
    expect(screen.getByTestId("assistant-stage")).toBeTruthy();
    await sayBesideList("go back");
    expect(screen.queryByTestId("assistant-stage")).toBeNull();
    expect(back).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(turns().at(-1)).toContain("Went back.");
  });

  it("a destination asked for beside the task list leaves the list so the reply is seen", async () => {
    await open();
    await type("show me today's tasks");
    await sayBesideList("open my calendar");
    expect(screen.queryByTestId("assistant-stage")).toBeNull();
    expect(push.mock.calls).toEqual([["/standup/calendar"]]);
    expect(turns().at(-1)).toContain("Calendar opened.");
  });

  it.each(["Move this goal to tomorrow", "Delete tomorrow's goals"])("leaves a task command to the normal Assistant: %s", async (command) => {
    await open();
    await type(command);
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(getSession).toHaveBeenCalled();
  });

  it("uses the local date a minute before the year ends", async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 0));
    await open();
    await type("take me to January 1");
    expect(push.mock.calls).toEqual([["/standup/tomorrow"]]);
    vi.setSystemTime(new Date(2027, 0, 1, 0, 1, 0));
    await type("go to January 1");
    expect(push.mock.calls.at(-1)).toEqual(["/standup/today"]);
  });
});

/** Beside the task list: wait for Stan to finish reading it, then say the command. */
async function sayBesideList(command: string) {
  await stanFinishes();
  if (!FakeRec.all.some((r) => r.started && !r.aborted)) await toVoice();
  await say(command);
}
