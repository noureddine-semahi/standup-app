import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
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

// ---- fake Speech Recognition: tests play the part of the engine ----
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
  say(parts: [string, boolean][]) {
    act(() => {
      this.onresult?.({ results: parts.map(([t, f]) => Object.assign([{ transcript: t }], { isFinal: f })) });
    });
  }
}
const lastRec = () => FakeRec.all[FakeRec.all.length - 1];
const live = () => FakeRec.all.filter((r) => r.started && !r.aborted);

// ---- fake Speech Synthesis ----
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
const synth = {
  speak: vi.fn((u: FakeUtterance) => spoken.push(u)),
  cancel: vi.fn(),
  getVoices: () => [
    { name: "Voice One", lang: "en-US", voiceURI: "one", localService: true },
    { name: "Voz Dos", lang: "es-ES", voiceURI: "dos", localService: true },
  ],
};
const lastSpeech = () => spoken[spoken.length - 1];
const fetchSpy = vi.fn();

function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
const advance = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
async function openAndStartVoice() {
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  render(
    <LanguageProvider>
      <AssistantProvider>
        <Launcher />
      </AssistantProvider>
    </LanguageProvider>
  );
  fireEvent.click(screen.getByText("launch"));
  fireEvent.click(await screen.findByTestId("stan-mic"));
}
const transcript = () => screen.getByTestId("voice-transcript");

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
  fetchSpy.mockImplementation(async (_u: string, init: any) => ({
    ok: true,
    json: async () => ({ message: `Added: ${JSON.parse(init.body).message}`, actionTaken: "add_goal", remaining: 900 }),
  }));
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.useRealTimers();
  delete (window as any).webkitSpeechRecognition;
  delete (window as any).speechSynthesis;
  delete (window as any).SpeechSynthesisUtterance;
  vi.unstubAllGlobals();
});

describe("Voice Conversation Mode", () => {
  it("one tap on the microphone starts hands-free listening and hides the text box and Send", async () => {
    await openAndStartVoice();
    expect(lastRec().started).toBe(true);
    expect(lastRec().continuous).toBe(true);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText("Send")).toBeNull();
    expect(document.querySelector(".stan-voice-mascot")?.getAttribute("data-state")).toBe("listening");
  });

  it("waits through a natural pause, submits once by itself, speaks the reply, then resumes listening after Stan stops", async () => {
    await openAndStartVoice();
    const first = lastRec();
    first.say([["open the financial", false]]);
    await advance(1000); // a pause mid-sentence: not submitted yet
    expect(push).not.toHaveBeenCalled();
    first.say([["open the financial planner", true]]);
    await advance(1700);
    expect(push).toHaveBeenCalledTimes(1); // credit-free navigation, submitted automatically
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(within(transcript()).getByText("open the financial planner")).toBeTruthy();
    expect(within(transcript()).getByText(/planner opened/i)).toBeTruthy();
    expect(first.started).toBe(false);

    // Stan is speaking: nothing listens, no matter how long it takes
    expect(spoken.length).toBe(1);
    act(() => lastSpeech().onstart?.());
    const before = FakeRec.all.length;
    await advance(5000);
    expect(FakeRec.all.length).toBe(before);
    expect(live().length).toBe(0);

    // speech really ends -> ~650ms later listening resumes
    act(() => lastSpeech().onend?.());
    await advance(300);
    expect(live().length).toBe(0);
    await advance(500);
    expect(live().length).toBe(1);
  });

  it("completes several consecutive exchanges, keeps both sides visible, and sends each request once", async () => {
    await openAndStartVoice();
    for (const phrase of ["add a goal to call the dentist", "add a goal to buy milk"]) {
      lastRec().say([[phrase, true]]);
      await advance(1700);
      act(() => lastSpeech().onstart?.());
      act(() => lastSpeech().onend?.());
      await advance(800);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const box = within(transcript());
    expect(box.getByText("add a goal to call the dentist")).toBeTruthy();
    expect(box.getByText("Added: add a goal to call the dentist")).toBeTruthy();
    expect(box.getByText("add a goal to buy milk")).toBeTruthy();
    expect(box.getByText("Added: add a goal to buy milk")).toBeTruthy();
    const order = [...transcript().querySelectorAll("[data-role]")].map((n) => n.getAttribute("data-role"));
    expect(order).toEqual(["user", "stan", "user", "stan"]);
    expect(live().length).toBe(1); // listening again for a third turn
  });

  it("never submits the same words twice or an empty request", async () => {
    await openAndStartVoice();
    const rec = lastRec();
    rec.say([["   ", true]]);
    await advance(2000);
    expect(fetchSpy).not.toHaveBeenCalled();
    rec.say([["add a goal to stretch", true]]);
    await advance(2000);
    rec.say([["add a goal to stretch", true]]); // a late duplicate from the finished turn is ignored (turn is over)
    await advance(2000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("pause stops listening and does not restart; resume listens again", async () => {
    await openAndStartVoice();
    fireEvent.click(screen.getByTestId("voice-pause"));
    expect(lastRec().aborted).toBe(true);
    const n = FakeRec.all.length;
    await advance(5000);
    expect(FakeRec.all.length).toBe(n);
    fireEvent.click(screen.getByTestId("voice-pause"));
    expect(live().length).toBe(1);
  });

  it("microphone denied: leaves voice mode with a clear notice and does not retry", async () => {
    await openAndStartVoice();
    act(() => lastRec().onerror?.({ error: "not-allowed" }));
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.getAllByText(/Microphone access is blocked/i).length).toBeGreaterThan(0);
    const n = FakeRec.all.length;
    await advance(8000);
    expect(FakeRec.all.length).toBe(n);
  });

  it("silence: tries one more turn, then pauses instead of looping", async () => {
    await openAndStartVoice();
    act(() => lastRec().onend?.());
    await advance(800);
    expect(FakeRec.all.length).toBe(2); // one more attempt
    act(() => lastRec().onend?.());
    await advance(8000);
    expect(FakeRec.all.length).toBe(2);
    expect(screen.getByText(/I paused/i)).toBeTruthy();
    expect(screen.getByTestId("voice-pause").getAttribute("aria-pressed")).toBe("true");
  });

  it("history survives switching to keyboard mode and back", async () => {
    await openAndStartVoice();
    lastRec().say([["add a goal to water plants", true]]);
    await advance(1700);
    fireEvent.click(screen.getByTestId("voice-keyboard"));
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(live().length).toBe(0);
    expect((screen.getByTestId("stan-mic") as HTMLButtonElement).disabled).toBe(true); // Stan is still speaking: mic stays off
    act(() => lastSpeech().onstart?.());
    act(() => lastSpeech().onend?.());
    fireEvent.click(screen.getByTestId("stan-mic"));
    expect(within(transcript()).getByText("add a goal to water plants")).toBeTruthy();
    expect(within(transcript()).getByText("Added: add a goal to water plants")).toBeTruthy();
  });

  it("a delete confirmation is never answered by voice: listening waits for the explicit tap", async () => {
    fetchSpy.mockImplementationOnce(async () => ({
      ok: true,
      json: async () => ({ message: "Delete 'Gym'?", requiresConfirmation: true, confirmAction: { name: "remove_goal", input: { id: "1" } } }),
    }));
    await openAndStartVoice();
    lastRec().say([["delete the gym goal", true]]);
    await advance(1700);
    act(() => lastSpeech().onstart?.());
    act(() => lastSpeech().onend?.());
    await advance(3000);
    expect(live().length).toBe(0);
    expect(within(transcript()).getByText("Yes, delete it")).toBeTruthy();
  });

  it("end conversation stops listening and speech and keeps the Assistant open", async () => {
    await openAndStartVoice();
    fireEvent.click(screen.getByTestId("voice-end"));
    expect(lastRec().aborted).toBe(true);
    expect(synth.cancel).toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("textbox")).toBeTruthy();
  });

  it("going to the background pauses listening", async () => {
    await openAndStartVoice();
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    expect(lastRec().aborted).toBe(true);
    const n = FakeRec.all.length;
    await advance(5000);
    expect(FakeRec.all.length).toBe(n);
  });
});

describe("Voice Settings", () => {
  it("adjusts and persists pitch/speed/volume/voice, previews with them, and resets", async () => {
    window.localStorage.setItem("standup.assistant.introSeen", "1");
    render(
      <LanguageProvider>
        <AssistantProvider>
          <Launcher />
        </AssistantProvider>
      </LanguageProvider>
    );
    fireEvent.click(screen.getByText("launch"));
    fireEvent.click(await screen.findByTestId("voice-settings-btn"));
    expect(screen.getByTestId("voice-settings")).toBeTruthy();
    expect(within(screen.getByTestId("vs-voice")).getByText(/Voice One/)).toBeTruthy(); // device voices are listed
    fireEvent.change(screen.getByTestId("vs-pitch"), { target: { value: "1.4" } });
    fireEvent.change(screen.getByTestId("vs-rate"), { target: { value: "0.8" } });
    fireEvent.change(screen.getByTestId("vs-volume"), { target: { value: "0.5" } });
    fireEvent.change(screen.getByTestId("vs-voice"), { target: { value: "one" } });
    const saved = JSON.parse(window.localStorage.getItem("standup.assistant.voiceSettings")!);
    expect(saved).toMatchObject({ voiceId: "one", pitch: 1.4, rate: 0.8, volume: 0.5 });
    fireEvent.click(screen.getByTestId("vs-preview"));
    expect(lastSpeech()).toMatchObject({ pitch: 1.4, rate: 0.8, volume: 0.5 });
    expect(lastSpeech().voice?.voiceURI).toBe("one");
    fireEvent.click(screen.getByTestId("vs-auto"));
    expect(window.localStorage.getItem("standup.assistant.voiceEnabled")).toBe("0");
    fireEvent.click(screen.getByTestId("vs-reset"));
    expect(JSON.parse(window.localStorage.getItem("standup.assistant.voiceSettings")!)).toMatchObject({ voiceId: null, pitch: 1.1, rate: 1.05, volume: 1 });
  });
});
