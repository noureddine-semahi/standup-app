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
const synth = { speak: vi.fn((u: FakeUtterance) => spoken.push(u)), cancel, getVoices: () => [{ name: "Microsoft David", lang: "en-US", localService: true }] };
const fetchSpy = vi.fn();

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
let box: HTMLTextAreaElement;
async function open() {
  fireEvent.click(screen.getByText("launch"));
  box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
}
function type(text: string) {
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}
const shown = () => document.querySelector(".assistant-orb-output")?.textContent ?? "";
const mascot = () => document.querySelector(".stan-orb-mascot")?.getAttribute("data-state");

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
  vi.restoreAllMocks();
});

async function runJoke(punch: number, lines: [string, string, string] = ["Stan, tell me the knock-knock joke.", "Who's there?", "Ding who??"]) {
  vi.spyOn(Math, "random").mockReturnValue(punch);
  await open();
  type(lines[0]);
  await waitFor(() => expect(shown()).toContain("Knock clock!!"));
  type(lines[1]);
  await waitFor(() => expect(shown()).toContain("Stan Ding."));
  type(lines[2]);
}

describe("Knock clock Easter egg", () => {
  it("runs the exact dialogue with typed replies and the first punchline; no AI request, no usage lookup", async () => {
    mount();
    await runJoke(0.1);
    await waitFor(() => expect(shown()).toContain("Ding emmak!!"));
    expect(shown()).not.toContain("Ding bavak!!");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("can deliver the other punchline", async () => {
    mount();
    await runJoke(0.9);
    await waitFor(() => expect(shown()).toContain("Ding bavak!!"));
    expect(shown()).not.toContain("Ding emmak!!");
  });

  it("speaks each of Stan's lines with the existing voice, and Stan is happy on the punchline", async () => {
    mount();
    await runJoke(0.1);
    await waitFor(() => expect(spoken.map((u) => u.text.replace(/\s+/g, " ").trim())).toEqual(["Knock clock!!", "Stan Ding.", "Ding emmak!!"].map((s) => expect.stringContaining(s.replace(/!+$/, "")))));
    act(() => spoken[spoken.length - 1].onstart?.());
    act(() => spoken[spoken.length - 1].onend?.());
    await waitFor(() => expect(mascot()).toBe("success"), { timeout: 2500 });
  });

  it("accepts the user's lines in different forms and does not advance on its own", async () => {
    mount();
    await runJoke(0.1, ["Stan, do the Ding joke", "whos there", "DING WHO"]);
    await waitFor(() => expect(shown()).toContain("Ding emmak!!"));
  });

  it("waits for the user: nothing further is said without a reply", async () => {
    mount();
    await open();
    type("tell me your knock clock joke");
    await waitFor(() => expect(shown()).toContain("Knock clock!!"));
    await new Promise((r) => setTimeout(r, 700));
    expect(shown()).not.toContain("Stan Ding.");
    expect(shown()).not.toContain("Ding emmak!!");
  });

  it("can be cancelled at any point; the punchline is never delivered afterwards", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await waitFor(() => expect(shown()).toContain("Knock clock!!"));
    type("who's there");
    await waitFor(() => expect(shown()).toContain("Stan Ding."));
    type("cancel");
    await waitFor(() => expect(shown()).toContain("No problem."));
    type("Ding who?");
    await new Promise((r) => setTimeout(r, 300));
    expect(shown()).not.toMatch(/Ding (emmak|bavak)/);
  });

  it("drops the joke when the user moves on, and handles the message normally (navigation still works)", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await waitFor(() => expect(shown()).toContain("Knock clock!!"));
    type("open the financial planner");
    await waitFor(() => expect(push).toHaveBeenCalled());
    type("who's there");
    await new Promise((r) => setTimeout(r, 200));
    expect(shown()).not.toContain("Stan Ding.");
  });

  it("never fires unprompted or from unrelated requests", async () => {
    mount();
    await open();
    type("who's there");
    type("what is the ding of a bell");
    await new Promise((r) => setTimeout(r, 300));
    expect(shown()).not.toMatch(/Knock clock|Stan Ding\.|Ding (emmak|bavak)/);
  });
});
