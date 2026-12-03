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

// A controllable Speech Synthesis: tests fire the playback events themselves.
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
  getVoices: () => [{ name: "Microsoft David", lang: "en-US", localService: true }, { name: "Microsoft Pablo", lang: "es-ES", localService: true }],
};
const fetchSpy = vi.fn();

function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
function mount(seenIntro = true) {
  if (seenIntro) window.localStorage.setItem("standup.assistant.introSeen", "1");
  return render(
    <LanguageProvider>
      <AssistantProvider>
        <Launcher />
      </AssistantProvider>
    </LanguageProvider>
  );
}
const last = () => spoken[spoken.length - 1];

beforeEach(() => {
  spoken = [];
  vi.clearAllMocks();
  window.localStorage.clear();
  (window as any).speechSynthesis = synth;
  (window as any).SpeechSynthesisUtterance = FakeUtterance;
  (globalThis as any).SpeechSynthesisUtterance = FakeUtterance;
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  delete (window as any).speechSynthesis;
  delete (window as any).SpeechSynthesisUtterance;
  vi.unstubAllGlobals();
});

async function navigate(text: string) {
  fireEvent.click(screen.getByText("launch"));
  const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}

describe("Stan's voice", () => {
  it("speaks a navigation confirmation with no AI request, and the speaking state follows the real playback events", async () => {
    mount();
    await navigate("open the financial planner");
    await waitFor(() => expect(spoken.length).toBe(1));
    expect(last().text).toMatch(/opened/);
    expect(last().voice?.name).toContain("David");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
    const orb = document.querySelector(".assistant-orb")!;
    expect(orb.getAttribute("data-speaking")).toBe("false"); // queued, not yet playing: no pretend speaking
    act(() => last().onstart?.());
    expect(orb.getAttribute("data-speaking")).toBe("true");
    expect(document.querySelector(".stan-orb-mascot")?.getAttribute("data-state")).toBe("speaking");
    act(() => last().onend?.());
    expect(orb.getAttribute("data-speaking")).toBe("false");
    // Stan keeps his talking pose through the brief pauses between spoken chunks, then settles.
    expect(document.querySelector(".stan-orb-mascot")?.getAttribute("data-state")).toBe("speaking");
    await waitFor(() => expect(document.querySelector(".stan-orb-mascot")?.getAttribute("data-state")).not.toBe("speaking"), { timeout: 2000 });
  });

  it("mute stops speech at once, is remembered, and silences later responses; replay still speaks the latest", async () => {
    mount();
    await navigate("open the financial planner");
    await waitFor(() => expect(spoken.length).toBe(1));
    act(() => last().onstart?.());
    fireEvent.click(screen.getByTestId("stan-voice-toggle"));
    expect(cancel).toHaveBeenCalled();
    expect(window.localStorage.getItem("standup.assistant.voiceEnabled")).toBe("0");
    expect(document.querySelector(".assistant-orb")!.getAttribute("data-speaking")).toBe("false");
    const before = spoken.length;
    fireEvent.click(screen.getByTestId("stan-voice-replay"));
    expect(spoken.length).toBe(before + 1);
    expect(last().text).toMatch(/opened/);
  });

  it("does not overlap: a new utterance cancels the previous one first", async () => {
    mount();
    await navigate("open the financial planner");
    await waitFor(() => expect(spoken.length).toBe(1));
    cancel.mockClear();
    fireEvent.click(screen.getByTestId("stan-voice-replay"));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("stays muted when the saved preference is off", async () => {
    window.localStorage.setItem("standup.assistant.voiceEnabled", "0");
    mount();
    await navigate("open the financial planner");
    await screen.findByText(/opened/);
    expect(spoken.length).toBe(0);
  });

  it("dismissing the Assistant cancels speech", async () => {
    mount();
    await navigate("open the financial planner");
    await waitFor(() => expect(spoken.length).toBe(1));
    act(() => last().onstart?.());
    cancel.mockClear();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(cancel).toHaveBeenCalled();
  });

  it("introduces himself on first open with the existing introduction words, sentence by sentence", async () => {
    mount(false);
    fireEvent.click(screen.getByText("launch"));
    const got: string[] = [];
    for (let i = 0; i < 3; i++) {
      await waitFor(() => expect(spoken.length).toBe(i + 1));
      got.push(spoken[i].text);
      act(() => {
        spoken[i].onstart?.();
        spoken[i].onend?.();
      });
    }
    expect(got.join(" ")).toBe("Hello, my name is Stan. Stan Ding. I am your Stan Dup AI Assistant! Let's get things done!");
  });

  it("while Stan speaks, his own tap offers to stop him (and there is no separate microphone button)", async () => {
    (window as any).webkitSpeechRecognition = vi.fn();
    mount();
    await navigate("open the financial planner");
    await waitFor(() => expect(spoken.length).toBe(1));
    act(() => last().onstart?.());
    expect(screen.queryByLabelText(/Speak instead of typing/i)).toBeNull();
    expect(screen.getByTestId("stan-tap").getAttribute("aria-label")).toMatch(/speaking.*stop/i);
    delete (window as any).webkitSpeechRecognition;
  });

  it("without Speech Synthesis the Assistant is text-only: no voice controls, navigation still works", async () => {
    delete (window as any).speechSynthesis;
    mount();
    await navigate("open the financial planner");
    await screen.findByText(/opened/);
    expect(screen.queryByTestId("stan-voice-toggle")).toBeNull();
    expect(push).toHaveBeenCalled();
  });
});
