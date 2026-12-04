import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";
import AssistantPanel from "@/components/AssistantPanel";
import { isFarewell } from "@/lib/assistant/farewell";

// STAN-UI-10: Stan closes himself after a navigation that landed, or a goodbye, and at no other time.
let lands = true; // whether the fake router actually changes the page
let redirectTo: string | null = null;
const push = vi.fn((path: string) => {
  if (lands) window.history.pushState({}, "", redirectTo ?? path);
});
const replace = vi.fn((path: string) => {
  if (lands) window.history.replaceState({}, "", path);
});
const back = vi.fn(() => {
  if (lands) setTimeout(() => window.history.replaceState({}, "", "/standup/dashboard"), 300); // popstate is not immediate
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back, replace, refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) } } }));
vi.mock("@/lib/assistant/todayTasks", () => ({ loadTodaysTasks: async () => [{ id: "a", title: "Write report", status: "in_progress", timeOfDay: null }] }));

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
const live = () => FakeRec.all.filter((r) => r.started && !r.aborted);
class FakeUtterance {
  lang = ""; voice: unknown = null; rate = 1; pitch = 1; volume = 1;
  onstart: (() => void) | null = null; onend: (() => void) | null = null; onerror: unknown = null;
  constructor(public text: string) {}
}
let spoken: FakeUtterance[] = [];
const synth = { speak: vi.fn((u: FakeUtterance) => spoken.push(u)), cancel: vi.fn(), getVoices: () => [{ name: "Microsoft David", lang: "en-US", voiceURI: "us-m", localService: true }] };
const fetchSpy = vi.fn();
const browser = window as unknown as Record<string, unknown>;

function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
/** In small steps, so React gets to run the effects that one timer leads to before the next is due. */
async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 50) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(50, left))));
}
const dialog = () => screen.queryByRole("dialog");
const fading = () => !!screen.queryByTestId("assistant-backdrop")?.classList.contains("assistant-orb-backdrop--leaving");
const turns = () => [...document.querySelectorAll(".vt-msg:not(.vt-msg--interim)")].map((m) => m.textContent);
async function reopen() {
  fireEvent.click(screen.getByText("launch"));
  await advance(50);
}
async function open({ voice = false } = {}) {
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  if (!voice) window.localStorage.setItem("standup.assistant.voiceEnabled", "0");
  render(<LanguageProvider><AssistantProvider><Launcher /></AssistantProvider></LanguageProvider>);
  await reopen();
}
async function type(text: string) {
  const box = screen.getByRole("textbox");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  await advance(50);
}
async function say(text: string) {
  if (!live().length) {
    fireEvent.click(screen.getByTestId("stan-tap"));
    await advance(100);
  }
  live().at(-1)!.say(text);
  await advance(1800);
}
/** Starts and ends whatever Stan is saying, sentence by sentence. */
async function stanFinishes() {
  for (let i = 0, done = 0; i < 8 && done < spoken.length; i++) {
    const u = spoken[done++];
    act(() => u.onstart?.());
    act(() => u.onend?.());
    await advance(done < spoken.length ? 0 : 230);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  lands = true;
  redirectTo = null;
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
});
afterEach(() => {
  vi.useRealTimers();
  delete browser.webkitSpeechRecognition;
  delete browser.speechSynthesis;
  delete browser.SpeechSynthesisUtterance;
  delete browser.matchMedia;
  vi.unstubAllGlobals();
});

describe("after a successful navigation", () => {
  it.each([
    ["open my calendar", "/standup/calendar"],
    ["Take me to the notes page.", "/standup/tools"],
    ["Show me today's goals.", "/standup/today"],
  ])("shows the confirmation, fades, then closes on the destination: %s", async (command, path) => {
    await open();
    await type(command);
    expect(turns().at(-1)).toMatch(/opened\.$/);
    expect(fading()).toBe(false);
    await advance(400);
    expect(fading()).toBe(false);
    await advance(250);
    expect(fading()).toBe(true);
    expect(dialog()).toBeTruthy();
    await advance(350);
    expect(dialog()).toBeNull();
    expect(window.location.pathname).toBe(path);
    expect(push).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("lets Stan finish saying it, and leaves the microphone closed", async () => {
    await open({ voice: true });
    await say("Hey Stan, show me my calendar.");
    act(() => spoken.at(-1)!.onstart?.());
    await advance(3000);
    expect(fading()).toBe(false);
    await stanFinishes();
    await advance(100);
    expect(fading()).toBe(true);
    await advance(300);
    expect(dialog()).toBeNull();
    await advance(3000);
    expect(live()).toHaveLength(0);
  });

  it("does not stay open for ever if the speech never reports its end", async () => {
    await open({ voice: true });
    await type("open my calendar");
    act(() => spoken.at(-1)!.onstart?.());
    await advance(7000);
    expect(dialog()).toBeTruthy();
    await advance(2000);
    expect(dialog()).toBeNull();
  });

  it("closes after going back, once the page has changed", async () => {
    window.history.pushState({}, "", "/standup/calendar");
    await open();
    await type("go back");
    await advance(1500);
    expect(back).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("closes when the page asked for is the one already showing", async () => {
    window.history.replaceState({}, "", "/standup/calendar");
    await open();
    await type("open my calendar");
    await advance(1000);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("closes after choosing from 'which one?', but not while asking", async () => {
    await open();
    await type("show me my tasks");
    await advance(10000);
    expect(dialog()).toBeTruthy();
    fireEvent.click(document.querySelector(".assistant-orb-option")!);
    await advance(1500);
    expect(dialog()).toBeNull();
  });
});

describe("never closes by itself", () => {
  const stays = async () => {
    await advance(20000);
    expect(dialog()).toBeTruthy();
    expect(fading()).toBe(false);
  };

  it("when the page never changes", async () => {
    lands = false;
    await open();
    await type("open my calendar");
    await stays();
  });

  it("when the app lands somewhere else instead", async () => {
    redirectTo = "/login";
    await open();
    await type("open my calendar");
    await stays();
  });

  it("when going back changes nothing", async () => {
    lands = false;
    window.history.pushState({}, "", "/standup/calendar");
    await open();
    await type("go back");
    await stays();
  });

  it.each(["open the moon", "show me my tasks", "show me today's tasks", "What are my goals today?"])("for: %s", async (command) => {
    await open();
    await type(command);
    await stays();
  });

  it.each([
    ["an ordinary reply", { message: "Sure." }],
    ["a completed action", { message: "Added.", actionTaken: "add_goal" }],
    ["a delete waiting for a tap", { message: "Delete it?", requiresConfirmation: true, confirmAction: { name: "remove_goal", input: {} } }],
  ])("after %s", async (_name, reply) => {
    fetchSpy.mockResolvedValue({ ok: true, json: async () => reply });
    await open();
    await type("say bye to the team");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await stays();
  });

  it("for 'go back' beside the task list, which only returns to the conversation", async () => {
    await open({ voice: true });
    await type("show me today's tasks");
    for (let i = 0; i < 4; i++) {
      await stanFinishes();
      await advance(500);
    }
    await say("go back");
    await stanFinishes();
    expect(screen.queryByTestId("assistant-stage")).toBeNull();
    await stays();
  });

  it.each([
    ["typing again", () => fireEvent.change(screen.getByRole("textbox"), { target: { value: "and" } })],
    ["opening voice settings", () => fireEvent.click(screen.getByTestId("voice-settings-btn"))],
  ])("once the user carries on by %s", async (_name, act_) => {
    await open();
    await type("open my calendar");
    act_();
    await stays();
  });
});

describe("goodbye", () => {
  it.each(["Bye Stan", "Goodbye Stan.", "See you later, Stan.", "Bye", "Goodbye!", "Bye Ding", "biding", "bystand"])("typed: %s", async (command) => {
    await open();
    await type(command);
    expect(turns()).toEqual([command, "Bye for now. See you soon."]);
    await advance(1400);
    expect(fading()).toBe(false);
    await advance(250);
    expect(fading()).toBe(true);
    await advance(350);
    expect(dialog()).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it.each(["bye Stan", "goodbye Stan", "see you later Stan", "bye", "bye Ding", "biding", "bystand"])("spoken: %s", async (command) => {
    await open({ voice: true });
    await say(command);
    expect(spoken.at(-1)!.text).toMatch(/Bye for now|See you soon/);
    expect(dialog()).toBeTruthy();
    await stanFinishes();
    await advance(600);
    expect(dialog()).toBeNull();
    await advance(3000);
    expect(live()).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("recognises a goodbye only when it is the whole message", () => {
    for (const yes of ["bye stan", "BYE, STAN!", "Good bye Stan", "Bye-bye Stan", "Okay, goodbye Stan.", "Stan, goodbye", "see ya later stan", "goodbye Stan Ding", "bye", "Bye.", "bye bye", "Bye-bye!", "goodbye", "see you later", "okay bye", "bye for now", "bye Ding", "Biding.", "Bystand", "by Stan", "buy Stan", "adiós", "Adiós, Stan", "hasta luego"]) expect(isFarewell(yes), yes).toBe(true);
    for (const no of ["stan", "ding", "by", "buy milk", "biding my time", "add bye bye to the list", "bystander", "say goodbye to Stan", "add a goal: bye Stan party", "goodbye Stanley", "bye Stan and open my calendar", "don't say bye Stan"]) expect(isFarewell(no), no).toBe(false);
  });
});

describe("what survives, and closing once", () => {
  it("keeps the conversation and the chosen voice after closing himself", async () => {
    window.localStorage.setItem("standup.assistant.deviceVoice", "us-m");
    await open();
    await type("open my calendar");
    await advance(1000);
    await reopen();
    expect(turns()).toEqual(["open my calendar", "Calendar opened."]);
    await type("bye stan");
    await advance(2000);
    await reopen();
    expect(turns()).toHaveLength(4);
    expect(window.localStorage.getItem("standup.assistant.deviceVoice")).toBe("us-m");
    await advance(20000);
    expect(dialog()).toBeTruthy(); // reopening does not replay the goodbye
  });

  it("dismissing him by hand still starts a fresh conversation next time", async () => {
    await open();
    await type("open the moon");
    fireEvent.click(document.querySelector(".assistant-orb-close")!);
    await reopen();
    expect(turns()).toEqual([]);
  });

  it("closes exactly once, even if Escape is pressed during the fade", async () => {
    window.localStorage.setItem("standup.assistant.introSeen", "1");
    window.localStorage.setItem("standup.assistant.voiceEnabled", "0");
    const onClose = vi.fn();
    render(<LanguageProvider><AssistantPanel onClose={onClose} onActionTaken={() => {}} /></LanguageProvider>);
    await advance(50);
    await type("bye stan");
    await advance(1650);
    expect(fading()).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    await advance(5000);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose.mock.calls[0][0]).toHaveLength(2);
  });

  it("skips the fade when reduced motion is asked for", async () => {
    browser.matchMedia = (q: string) => ({ matches: q.includes("reduce"), addEventListener() {}, removeEventListener() {} });
    await open();
    await type("open my calendar");
    await advance(650); // the 600ms beat, and no 300ms of fading after it
    expect(dialog()).toBeNull();
    const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");
    expect(css).toContain("@media (prefers-reduced-motion: reduce) { .assistant-orb-backdrop--leaving { transition: none; } }");
    expect(css).toContain(".assistant-orb-backdrop--leaving { opacity: 0; pointer-events: none; transition: opacity 300ms ease; }");
  });
});
