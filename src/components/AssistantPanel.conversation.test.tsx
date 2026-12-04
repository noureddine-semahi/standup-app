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
    { name: "Microsoft David", lang: "en-US", voiceURI: "us-m", localService: true },
    { name: "Microsoft Zira", lang: "en-US", voiceURI: "us-f", localService: true },
    { name: "Google UK English Male", lang: "en-GB", voiceURI: "gb-m", localService: true },
    { name: "Microsoft Hazel", lang: "en-GB", voiceURI: "gb-f", localService: true },
    { name: "Microsoft Pablo", lang: "es-ES", voiceURI: "es-m", localService: true },
    { name: "Microsoft Helena", lang: "es-ES", voiceURI: "es-f", localService: true },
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
  fireEvent.click(await screen.findByTestId("stan-tap"));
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

describe("Stan is the voice control", () => {
  const tap = () => fireEvent.click(screen.getByTestId("stan-tap"));
  const mascotState = () => screen.getByTestId("stan-tap").getAttribute("data-state");

  it("there is no microphone button anywhere", async () => {
    window.localStorage.setItem("standup.assistant.introSeen", "1");
    render(<LanguageProvider><AssistantProvider><Launcher /></AssistantProvider></LanguageProvider>);
    fireEvent.click(screen.getByText("launch"));
    await screen.findByTestId("stan-tap");
    expect(screen.queryByTestId("stan-mic")).toBeNull();
    expect(screen.queryByLabelText(/Speak instead of typing/i)).toBeNull();
    expect(screen.getByTestId("stan-tap").getAttribute("aria-label")).toMatch(/Tap Stan to talk/);
  });

  it("idle -> listening -> paused -> listening, and the label always says what a tap does", async () => {
    await openAndStartVoice();
    expect(mascotState()).toBe("listening");
    expect(screen.getByTestId("stan-tap").getAttribute("aria-label")).toMatch(/listening.*pause/i);
    tap();
    expect(mascotState()).toBe("paused");
    expect(screen.getByTestId("stan-tap").getAttribute("aria-label")).toMatch(/resume/i);
    tap();
    expect(mascotState()).toBe("listening");
  });

  it("tapping while Stan speaks stops the speech and starts listening", async () => {
    await openAndStartVoice();
    lastRec().say([["add a goal to water plants", true]]);
    await advance(1700);
    act(() => lastSpeech().onstart?.());
    expect(mascotState()).toBe("speaking");
    const before = FakeRec.all.length;
    tap();
    expect(synth.cancel).toHaveBeenCalled();
    expect(mascotState()).toBe("listening");
    expect(FakeRec.all.length).toBeGreaterThanOrEqual(before);
  });

  it("taps are ignored while Stan is thinking", async () => {
    let release: (v: any) => void = () => {};
    fetchSpy.mockImplementationOnce(() => new Promise((r) => (release = r)));
    await openAndStartVoice();
    lastRec().say([["add a goal to water plants", true]]);
    await advance(1700);
    expect(mascotState()).toBe("thinking");
    tap();
    expect(mascotState()).toBe("thinking");
    await act(async () => release({ ok: true, json: async () => ({ message: "Added", actionTaken: "add_goal", remaining: 9 }) }));
  });
});

describe("Voice Conversation Mode", () => {
  it("one tap on Stan starts hands-free listening and hides the text box and Send", async () => {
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

    // speech really ends. The mocked router never changes the page, so this navigation never lands: Stan gives up
    // waiting to close himself (STAN-UI-10) and ~650ms after that listening resumes.
    act(() => lastSpeech().onend?.());
    await advance(300);
    expect(live().length).toBe(0);
    await advance(6000);
    await advance(800);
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
    act(() => lastSpeech().onstart?.());
    act(() => lastSpeech().onend?.());
    fireEvent.click(screen.getByTestId("stan-tap")); // Stan is the way back to the voice conversation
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

describe("Character voice library", () => {
  async function openGallery() {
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
  }

  it("shows the character cards, no pitch/speed/volume sliders, and Stan selected by default", async () => {
    await openGallery();
    for (const id of ["stan", "max", "luna", "atlas", "pixel", "nova", "oliver", "sofia", "bolt", "titan", "echo", "buddy"]) expect(screen.getByTestId(`voice-card-${id}`)).toBeTruthy();
    expect(document.querySelectorAll('input[type="range"]').length).toBe(0);
    expect(screen.getByTestId("voice-select-stan").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("voice-select-max").getAttribute("aria-pressed")).toBe("false");
  });

  it("previews any voice with the one standard sentence before selecting, without selecting it", async () => {
    await openGallery();
    fireEvent.click(screen.getByTestId("voice-preview-oliver"));
    expect(lastSpeech().text).toBe("Hey! I'm your personal AI assistant. Ready to get things done?");
    expect(lastSpeech().voice?.voiceURI).toBe("gb-m");
    expect(screen.getByTestId("voice-select-oliver").getAttribute("aria-pressed")).toBe("false");
    expect(window.localStorage.getItem("standup.assistant.characterVoice")).toBeNull();
  });

  it("selecting persists locally and applies to later spoken responses", async () => {
    await openGallery();
    fireEvent.click(screen.getByTestId("voice-select-luna"));
    expect(window.localStorage.getItem("standup.assistant.characterVoice")).toBe("luna");
    expect(screen.getByTestId("voice-select-luna").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("voice-select-stan").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByLabelText("Back"));
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "open the financial planner" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await act(async () => void vi.advanceTimersByTime(50));
    expect(lastSpeech().text).toMatch(/planner opened/i);
    expect(lastSpeech().voice?.voiceURI).toBe("us-f");
  });

  it("restores the saved character on the next visit", async () => {
    window.localStorage.setItem("standup.assistant.characterVoice", "atlas");
    await openGallery();
    expect(screen.getByTestId("voice-select-atlas").getAttribute("aria-pressed")).toBe("true");
  });

  it("is honest about voices it cannot make distinct: a character that shares a device voice says so", async () => {
    await openGallery();
    expect(screen.getByTestId("voice-card-stan").getAttribute("data-fidelity")).toBe("distinct");
    const shared = [...document.querySelectorAll("[data-fidelity=variation]")];
    expect(shared.length).toBeGreaterThan(0);
    expect(shared[0].textContent).toMatch(/Style variation of/);
  });

  it("the automatic-speech preference lives in the same panel", async () => {
    await openGallery();
    fireEvent.click(screen.getByTestId("vs-auto"));
    expect(window.localStorage.getItem("standup.assistant.voiceEnabled")).toBe("0");
  });
});

describe("Voice quality, accents and playback control", () => {
  async function openGallery() {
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
  }

  it("each card shows language, accent, the real device voice behind it, and flags experimental characters", async () => {
    await openGallery();
    expect(screen.getByTestId("voice-card-oliver").textContent).toMatch(/English · British/);
    expect(screen.getByTestId("voice-engine-oliver").textContent).toMatch(/Device voice: Google UK English Male/);
    expect(screen.getByTestId("voice-card-titan").textContent).toMatch(/Experimental/);
    expect(screen.getByTestId("voice-card-pixel").getAttribute("data-quality")).toBe("experimental");
    expect(screen.getByTestId("voice-card-max").getAttribute("data-quality")).toBe("approved");
    expect(screen.getByTestId("voice-card-stan").textContent).not.toMatch(/Experimental/);
  });

  it("the Accents tab separates available accents from ones this device does not have, using real language tags", async () => {
    await openGallery();
    fireEvent.click(screen.getByTestId("vs-tab-accents"));
    expect(screen.getByTestId("accent-en-us").getAttribute("data-available")).toBe("true");
    expect(screen.getByTestId("accent-en-gb").getAttribute("data-available")).toBe("true");
    for (const tag of ["en-au", "en-ca", "en-ie"]) {
      expect(screen.getByTestId(`accent-${tag}`).getAttribute("data-available")).toBe("false");
      expect(screen.getByTestId(`accent-${tag}`).textContent).toMatch(/Not on this device/);
    }
    expect(screen.getByTestId("device-voice-gb-m")).toBeTruthy();
  });

  it("previewing a device voice uses the same sentence; selecting it persists and applies to later speech, replacing the character", async () => {
    await openGallery();
    fireEvent.click(screen.getByTestId("vs-tab-accents"));
    fireEvent.click(screen.getByTestId("device-preview-gb-f"));
    expect(lastSpeech().text).toBe("Hey! I'm your personal AI assistant."); // the standard sentence, spoken in natural phrases
    expect(lastSpeech().voice?.voiceURI).toBe("gb-f");
    fireEvent.click(screen.getByTestId("device-select-gb-f"));
    expect(window.localStorage.getItem("standup.assistant.deviceVoice")).toBe("gb-f");
    fireEvent.click(screen.getByTestId("vs-tab-characters"));
    expect(screen.getByTestId("voice-select-stan").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByLabelText("Back"));
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "open the financial planner" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await act(async () => void vi.advanceTimersByTime(50));
    expect(lastSpeech().voice?.voiceURI).toBe("gb-f");
  });

  it("choosing a character afterwards clears the device-voice choice", async () => {
    window.localStorage.setItem("standup.assistant.deviceVoice", "gb-f");
    await openGallery();
    fireEvent.click(screen.getByTestId("voice-select-luna"));
    expect(window.localStorage.getItem("standup.assistant.deviceVoice")).toBeNull();
  });

  it("playback can be stopped immediately: tapping the playing preview, or Stop", async () => {
    await openGallery();
    fireEvent.click(screen.getByTestId("voice-preview-stan"));
    act(() => lastSpeech().onstart?.());
    expect(screen.getByTestId("voice-preview-stan").getAttribute("aria-label")).toMatch(/Stop the preview/);
    synth.cancel.mockClear();
    fireEvent.click(screen.getByTestId("voice-preview-stan"));
    expect(synth.cancel).toHaveBeenCalled();
    expect(screen.getByTestId("voice-preview-stan").getAttribute("aria-label")).toMatch(/Preview the voice/);
    fireEvent.click(screen.getByTestId("voice-preview-luna"));
    act(() => lastSpeech().onstart?.());
    expect((screen.getByTestId("vs-stop") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("vs-stop"));
    expect((screen.getByTestId("vs-stop") as HTMLButtonElement).disabled).toBe(true);
  });

  it("an improved voice speaks a multi-sentence reply sentence by sentence with a breath between, still counted as speaking throughout", async () => {
    await openGallery();
    fireEvent.click(screen.getByTestId("voice-preview-stan"));
    // the standard preview is two sentences: "Hey!" is joined to the next one (too short to stand alone)
    expect(spoken.length).toBe(1);
    expect(lastSpeech().text).toBe("Hey! I'm your personal AI assistant.");
    act(() => lastSpeech().onstart?.());
    act(() => lastSpeech().onend?.());
    expect(spoken.length).toBe(1); // a breath first
    expect(screen.getByTestId("voice-preview-stan").getAttribute("aria-label")).toMatch(/Stop the preview/); // still speaking
    await act(async () => void vi.advanceTimersByTime(400));
    expect(spoken.length).toBe(2);
    expect(lastSpeech().text).toBe("Ready to get things done?");
    expect(lastSpeech().pitch).toBeGreaterThan(1.05); // the question lifts slightly
  });

  it("an approved voice keeps its original single-utterance delivery", async () => {
    await openGallery();
    fireEvent.click(screen.getByTestId("voice-preview-max"));
    expect(spoken.length).toBe(1);
    expect(lastSpeech().text).toBe("Hey! I'm your personal AI assistant. Ready to get things done?");
    expect(lastSpeech().pitch).toBe(0.95);
    expect(lastSpeech().rate).toBe(0.98);
  });
});
