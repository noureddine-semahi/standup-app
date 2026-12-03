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
  await waitFor(() => expect(shown()).toContain("Knock, knock!!"));
  type(lines[1]);
  await waitFor(() => expect(shown()).toContain("Stan Ding."));
  type(lines[2]);
}

describe("Knock clock Easter egg", () => {
  it("runs the exact dialogue with typed replies and the first punchline; no AI request, no usage lookup", async () => {
    mount();
    await runJoke(0.1);
    await waitFor(() => expect(shown()).toContain("Ding Guemmak!!"));
    expect(shown()).not.toContain("Ding bavak!!");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("can deliver the other punchline", async () => {
    mount();
    await runJoke(0.9);
    await waitFor(() => expect(shown()).toContain("Ding bavak!!"));
    expect(shown()).not.toContain("Ding Guemmak!!");
  });

  it("speaks each of Stan's lines with the existing voice, and Stan is happy on the punchline", async () => {
    mount();
    await runJoke(0.1);
    await waitFor(() => expect(spoken.map((u) => u.text.replace(/\s+/g, " ").trim())).toEqual(["Knock, knock!!", "Stan Ding.", "Ding Guemmak!!"].map((s) => expect.stringContaining(s))));
    act(() => spoken[spoken.length - 1].onstart?.());
    act(() => spoken[spoken.length - 1].onend?.());
    await waitFor(() => expect(mascot()).toBe("success"), { timeout: 2500 });
  });

  it("accepts the user's lines in different forms and does not advance on its own", async () => {
    mount();
    await runJoke(0.1, ["Stan, do the Ding joke", "whos there", "DING WHO"]);
    await waitFor(() => expect(shown()).toContain("Ding Guemmak!!"));
  });

  it("waits for the user: nothing further is said without a reply", async () => {
    mount();
    await open();
    type("tell me your knock clock joke");
    await waitFor(() => expect(shown()).toContain("Knock, knock!!"));
    await new Promise((r) => setTimeout(r, 700));
    expect(shown()).not.toContain("Stan Ding.");
    expect(shown()).not.toContain("Ding Guemmak!!");
  });

  it("can be cancelled at any point; the punchline is never delivered afterwards", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await waitFor(() => expect(shown()).toContain("Knock, knock!!"));
    type("who's there");
    await waitFor(() => expect(shown()).toContain("Stan Ding."));
    type("cancel");
    await waitFor(() => expect(shown()).toContain("No problem."));
    type("Ding who?");
    await new Promise((r) => setTimeout(r, 300));
    expect(shown()).not.toMatch(/Ding (Guemmak|bavak)/);
  });

  it("drops the joke when the user moves on, and handles the message normally (navigation still works)", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await waitFor(() => expect(shown()).toContain("Knock, knock!!"));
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
    expect(shown()).not.toMatch(/Knock, knock|Stan Ding\.|Ding (Guemmak|bavak)/);
  });
});

describe("Knock, knock regression (EGG-01B)", () => {
  it("accepts 'knock knock who' at the first stage and 'king who' at the second", async () => {
    mount();
    await runJoke(0.9, ["Stan, tell me the knock-knock joke.", "knock knock who", "King who?"]);
    await waitFor(() => expect(shown()).toContain("Ding bavak!!"));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("clarifies an unrecognised reply, keeps the stage, and never calls the AI", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await waitFor(() => expect(shown()).toContain("Knock, knock!!"));
    type("banana");
    await waitFor(() => expect(shown()).toContain("Say \"Who's there?\""));
    expect(fetchSpy).not.toHaveBeenCalled();
    type("who's there then");
    await waitFor(() => expect(shown()).toContain("Stan Ding."));
    type("hmm");
    await waitFor(() => expect(shown()).toContain("Say \"Ding who?\""));
    expect(shown()).not.toMatch(/Ding (Guemmak|bavak)/);
    type("ding who is it");
    await waitFor(() => expect(shown()).toMatch(/Ding (Guemmak|bavak)!!/));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("restarts from the top when the joke is requested again mid-joke", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await waitFor(() => expect(shown()).toContain("Knock, knock!!"));
    type("who's there");
    await waitFor(() => expect(shown()).toContain("Stan Ding."));
    type("Tell me a knock-knock joke");
    await waitFor(() => expect(shown()).toContain("Knock, knock!!"));
    type("ding who"); // wrong stage after the restart: clarification, not the punchline
    await waitFor(() => expect(shown()).toContain("Say \"Who's there?\""));
    expect(shown()).not.toMatch(/Ding (Guemmak|bavak)/);
  });

  it("can be played twice in a row", async () => {
    mount();
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    await open();
    for (let round = 0; round < 2; round++) {
      type("tell me your knock clock joke");
      await waitFor(() => expect(shown()).toContain("Knock, knock!!"));
      type("who's there");
      await waitFor(() => expect(shown()).toContain("Stan Ding."));
      type("ding who");
      await waitFor(() => expect(shown()).toContain("Ding Guemmak!!"));
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a request for something else mid-joke leaves the joke and is handled normally", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await waitFor(() => expect(shown()).toContain("Knock, knock!!"));
    type("show me today's tasks");
    await new Promise((r) => setTimeout(r, 200));
    expect(shown()).not.toContain("Say \"Who's there?\"");
  });
});
