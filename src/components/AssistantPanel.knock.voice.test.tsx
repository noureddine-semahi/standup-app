import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));
const getSession = vi.fn(async () => ({ data: { session: { access_token: "tok" } } }));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: () => getSession() } } }));

class FakeRec {
  static all: FakeRec[] = [];
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  started = false;
  aborted = false;
  onresult: ((e: any) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  onend: (() => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onspeechend: (() => void) | null = null;
  constructor() {
    FakeRec.all.push(this);
  }
  start() {
    this.started = true;
  }
  stop() {
    this.started = false;
  }
  abort() {
    this.started = false;
    this.aborted = true;
  }
  say(text: string) {
    act(() => {
      this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    });
  }
}
const live = () => FakeRec.all.filter((r) => r.started && !r.aborted).pop()!;

class FakeUtterance {
  text: string;
  lang = "";
  voice: any = null;
  rate = 1;
  pitch = 1;
  volume = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}
let spoken: FakeUtterance[] = [];
const synth = { speak: vi.fn((u: FakeUtterance) => spoken.push(u)), cancel: vi.fn(), getVoices: () => [{ name: "Microsoft David", lang: "en-US", voiceURI: "us-m", localService: true }] };
const fetchSpy = vi.fn();

function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
const advance = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
/** Stan finishes his line; the mic reopens a beat later. */
async function stanFinishes() {
  const u = spoken[spoken.length - 1];
  act(() => u.onstart?.());
  act(() => u.onend?.());
  await advance(1500);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  FakeRec.all = [];
  spoken = [];
  vi.clearAllMocks();
  window.localStorage.clear();
  (window as any).webkitSpeechRecognition = FakeRec;
  (window as any).speechSynthesis = synth;
  (window as any).SpeechSynthesisUtterance = FakeUtterance;
  (globalThis as any).SpeechSynthesisUtterance = FakeUtterance;
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as any).webkitSpeechRecognition;
  delete (window as any).speechSynthesis;
  delete (window as any).SpeechSynthesisUtterance;
  vi.unstubAllGlobals();
});

async function start() {
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  render(<LanguageProvider><AssistantProvider><Launcher /></AssistantProvider></LanguageProvider>);
  fireEvent.click(screen.getByText("launch"));
  fireEvent.click(await screen.findByTestId("stan-tap"));
}
const turns = () => [...screen.getByTestId("voice-transcript").querySelectorAll(".vt-msg:not(.vt-msg--interim)")].map((m) => `${m.getAttribute("data-role")}: ${m.textContent}`);

describe("Knock clock by voice", () => {
  it("plays the whole joke through spoken replies, speaking each of Stan's lines, with no AI request", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    await start();
    live().say("Stan, tell me the knock-knock joke");
    await advance(1800);
    expect(spoken[spoken.length - 1].text).toMatch(/Knock, knock/);
    await stanFinishes();
    live().say("Who's there?");
    await advance(1800);
    expect(spoken[spoken.length - 1].text).toMatch(/Stan Ding/);
    await stanFinishes();
    live().say("Ding who?");
    await advance(1800);
    expect(spoken[spoken.length - 1].text).toMatch(/Ding bavak/);
    expect(turns()).toEqual(["user: Stan, tell me the knock-knock joke", "stan: Knock, knock!!", "user: Who's there?", "stan: Stan Ding.", "user: Ding who?", "stan: Ding bavak!!"]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a spoken 'stop' ends the joke; normal conversation then goes to the Assistant again", async () => {
    await start();
    live().say("tell me your knock clock joke");
    await advance(1800);
    await stanFinishes();
    live().say("never mind");
    await advance(1800);
    expect(turns()).toHaveLength(4);
    expect(turns().at(-1)).toMatch(/^stan: No problem\./);
    await stanFinishes();
    fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ message: "Added.", actionTaken: "add_goal", remaining: 900 }) });
    live().say("add a goal to call Sam");
    await advance(1800);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("Knock, knock by voice (EGG-01B)", () => {
  it("hears 'knock knock who' and 'king who', and pausing in between does not lose the joke", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    await start();
    live().say("Stan, tell me the knock-knock joke");
    await advance(1800);
    expect(spoken[spoken.length - 1].text).toMatch(/Knock, knock/);
    await stanFinishes();
    // pause and resume the conversation: the joke waits where it was
    fireEvent.click(screen.getByTestId("stan-tap"));
    await advance(300);
    fireEvent.click(screen.getByTestId("stan-tap"));
    await advance(1000);
    live().say("knock knock who");
    await advance(1800);
    expect(spoken[spoken.length - 1].text).toMatch(/Stan Ding/);
    await stanFinishes();
    live().say("King who");
    await advance(1800);
    expect(spoken[spoken.length - 1].text).toMatch(/Ding Guemmak/);
    expect(turns()).toEqual(["user: Stan, tell me the knock-knock joke", "stan: Knock, knock!!", "user: knock knock who", "stan: Stan Ding.", "user: King who", "stan: Ding Guemmak!!"]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("an unclear spoken reply gets a spoken clarification, not an AI answer", async () => {
    await start();
    live().say("tell me the knock knock joke");
    await advance(1800);
    await stanFinishes();
    live().say("uh banana");
    await advance(1800);
    expect(spoken[spoken.length - 1].text).toMatch(/Who's there/);
    expect(turns()).toHaveLength(4);
    expect(turns().at(-1)).toMatch(/^stan: .*Who's there/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
