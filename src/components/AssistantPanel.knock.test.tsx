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
const shown = () => document.querySelector(".assistant-orb-output")?.textContent ?? ""; // the whole history: for "never said"
const bubbles = (sel: string) => [...document.querySelectorAll(`.assistant-orb-output ${sel} .vt-bubble`)].map((b) => b.textContent ?? "");
const stan = () => bubbles(".vt-msg--stan");
const turns = () => [...document.querySelectorAll(".assistant-orb-output .vt-msg")].map((m) => `${m.getAttribute("data-role")}: ${m.textContent}`);
/** Waits for Stan's n-th line to be the newest one: exactly n lines (no duplicates), the last one containing the text. */
const answered = (n: number, text: string | RegExp) =>
  waitFor(() => {
    expect(stan()).toHaveLength(n);
    expect(stan()[n - 1]).toMatch(text);
  });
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
  await answered(1, "Knock, knock!!");
  type(lines[1]);
  await answered(2, "Stan Ding.");
  type(lines[2]);
  await answered(3, /Ding (Guemmak|bavak)!!/);
  expect(turns()).toEqual([`user: ${lines[0]}`, "stan: Knock, knock!!", `user: ${lines[1]}`, "stan: Stan Ding.", `user: ${lines[2]}`, `stan: ${stan()[2]}`]);
}

describe("Knock clock Easter egg", () => {
  it("runs the exact dialogue with typed replies and the first punchline; no AI request, no usage lookup", async () => {
    mount();
    await runJoke(0.1);
    expect(stan()[2]).toBe("Ding Guemmak!!");
    expect(shown()).not.toContain("Ding bavak!!");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("can deliver the other punchline", async () => {
    mount();
    await runJoke(0.9);
    expect(stan()[2]).toBe("Ding bavak!!");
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
    expect(stan()[2]).toBe("Ding Guemmak!!");
  });

  it("waits for the user: nothing further is said without a reply", async () => {
    mount();
    await open();
    type("tell me your knock clock joke");
    await answered(1, "Knock, knock!!");
    await new Promise((r) => setTimeout(r, 700));
    expect(stan()).toHaveLength(1);
    expect(shown()).not.toContain("Stan Ding.");
    expect(shown()).not.toContain("Ding Guemmak!!");
  });

  it("can be cancelled at any point; the punchline is never delivered afterwards", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await answered(1, "Knock, knock!!");
    type("who's there");
    await answered(2, "Stan Ding.");
    type("cancel");
    await answered(3, "No problem.");
    type("Ding who?");
    await new Promise((r) => setTimeout(r, 300));
    expect(bubbles(".vt-msg--user").at(-1)).toBe("Ding who?");
    expect(stan()).toHaveLength(3);
    expect(shown()).not.toMatch(/Ding (Guemmak|bavak)/);
  });

  it("drops the joke when the user moves on, and handles the message normally (navigation still works)", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await answered(1, "Knock, knock!!");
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
    expect(stan()[2]).toBe("Ding bavak!!");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("clarifies an unrecognised reply, keeps the stage, and never calls the AI", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await answered(1, "Knock, knock!!");
    type("banana");
    await answered(2, "Say \"Who's there?\"");
    expect(fetchSpy).not.toHaveBeenCalled();
    type("who's there then");
    await answered(3, "Stan Ding.");
    type("hmm");
    await answered(4, "Say \"Ding who?\"");
    expect(shown()).not.toMatch(/Ding (Guemmak|bavak)/);
    type("ding who is it");
    await answered(5, /Ding (Guemmak|bavak)!!/);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("restarts from the top when the joke is requested again mid-joke", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await answered(1, "Knock, knock!!");
    type("who's there");
    await answered(2, "Stan Ding.");
    type("Tell me a knock-knock joke");
    await answered(3, "Knock, knock!!");
    type("ding who"); // wrong stage after the restart: clarification, not the punchline
    await answered(4, "Say \"Who's there?\"");
    expect(shown()).not.toMatch(/Ding (Guemmak|bavak)/);
  });

  it("can be played twice in a row", async () => {
    mount();
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    await open();
    for (let round = 0; round < 2; round++) {
      // the second round differs slightly in wording, so it is not mistaken for a double tap of the first
      const mark = round ? "!" : "";
      type(`tell me your knock clock joke${mark}`);
      await answered(round * 3 + 1, "Knock, knock!!");
      type(`who's there${mark}`);
      await answered(round * 3 + 2, "Stan Ding.");
      type(`ding who${mark}`);
      await answered(round * 3 + 3, "Ding Guemmak!!");
    }
    const joke = ["Knock, knock!!", "Stan Ding.", "Ding Guemmak!!"];
    expect(stan()).toEqual([...joke, ...joke]);
    expect(turns()).toHaveLength(12);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a request for something else mid-joke leaves the joke and is handled normally", async () => {
    mount();
    await open();
    type("tell me the knock knock joke");
    await answered(1, "Knock, knock!!");
    type("show me today's tasks");
    await new Promise((r) => setTimeout(r, 200));
    expect(shown()).not.toContain("Say \"Who's there?\"");
  });
});
