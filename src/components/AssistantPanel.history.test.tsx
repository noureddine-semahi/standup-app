import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";
import VoiceTranscript, { type TranscriptMessage } from "@/components/VoiceTranscript";

// STAN-UI-07F: the typing and voice views show the same conversation. Auth, the AI endpoint, speech recognition and the
// task data are all stubbed: nothing here reaches a real service or spends a credit.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) } } }));
vi.mock("@/lib/assistant/todayTasks", () => ({
  loadTodaysTasks: vi.fn(async () => [{ id: "t1", title: "Call the court", status: "not_started", priority: 3, time: null }]),
}));

class FakeRec {
  continuous = false; interimResults = false; lang = ""; maxAlternatives = 1;
  onresult: unknown = null; onerror: unknown = null; onend: unknown = null; onspeechstart: unknown = null; onspeechend: unknown = null;
  start() {} stop() {} abort() {}
}
const LONG = Array.from({ length: 40 }, (_, i) => `Sentence ${i + 1} of a long reply.`).join(" ") + " END-OF-REPLY";
const fetchSpy = vi.fn(async (_url: string, init: { body: string }) => {
  const { message } = JSON.parse(init.body);
  return { ok: true, json: async () => ({ message: message === "long please" ? LONG : `Answer to ${message}`, remaining: 7 }) };
});

function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
  vi.unstubAllGlobals();
});

async function open() {
  render(<LanguageProvider><AssistantProvider><Launcher /></AssistantProvider></LanguageProvider>);
  fireEvent.click(screen.getByText("launch"));
  await screen.findByRole("textbox");
}
const bubbles = () => [...document.querySelectorAll(".vt-msg:not(.vt-msg--interim)")].map((m) => `${m.getAttribute("data-role")}: ${m.querySelector(".vt-bubble")?.textContent}`);
async function say(text: string, reply = `Answer to ${text}`) {
  const box = screen.getByRole("textbox");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(bubbles().at(-1)).toBe(`stan: ${reply}`));
}
async function toVoice() {
  fireEvent.click(screen.getByTestId("stan-tap"));
  await screen.findByTestId("voice-transcript");
}
async function toTyping() {
  fireEvent.click(screen.getByTestId("voice-keyboard"));
  await screen.findByTestId("text-transcript");
}
const THREE = ["user: one", "stan: Answer to one", "user: two", "stan: Answer to two", "user: three", "stan: Answer to three"];
async function threeTurns() {
  await open();
  for (const m of ["one", "two", "three"]) await say(m);
}

describe("one conversation in both views (STAN-UI-07F)", () => {
  it("the typing view shows every turn in order, not only the latest reply", async () => {
    await threeTurns();
    expect(bubbles()).toEqual(THREE);
    expect(screen.getByTestId("text-transcript").className).toBe("assistant-orb-output");
  });
  it("switching to voice and back keeps the same messages: same order, no duplicates, nothing cleared", async () => {
    await threeTurns();
    for (let i = 0; i < 2; i++) {
      await toVoice();
      expect(bubbles()).toEqual(THREE);
      await toTyping();
      expect(bubbles()).toEqual(THREE);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
  it("closing the Assistant still starts a fresh conversation, as before", async () => {
    await threeTurns();
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    fireEvent.click(screen.getByText("launch"));
    await screen.findByRole("textbox");
    expect(bubbles()).toEqual([]);
  });
  it("keeps a long reply complete in the scrolling area, with the usage line after it", async () => {
    await open();
    await say("long please", LONG);
    const log = screen.getByTestId("text-transcript");
    expect(log.textContent).toContain("END-OF-REPLY");
    expect(log.lastElementChild?.className).toBe("assistant-orb-remaining");
  });
  it("an error appears once, in the history", async () => {
    await open();
    fetchSpy.mockResolvedValueOnce({ ok: false, json: async () => ({ message: "Limit reached" }) } as never);
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "boom" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(bubbles()).toEqual(["user: boom", "error: Limit reached"]));
    expect(screen.getAllByText("Limit reached")).toHaveLength(1);
  });
  it("task presentation still opens, and Back returns to the same history", async () => {
    await open();
    await say("one");
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "show me today's tasks" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText("Call the court");
    fireEvent.click(screen.getByTestId("tasks-back"));
    await screen.findByTestId("text-transcript");
    expect(bubbles().slice(0, 3)).toEqual(["user: one", "stan: Answer to one", "user: show me today's tasks"]);
    expect(bubbles()).toHaveLength(4);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("scrolling", () => {
  const msg = (id: number, role: "user" | "stan"): TranscriptMessage => ({ id, role, text: `m${id}` });
  const base = [msg(1, "user"), msg(2, "stan")];
  const view = (messages: TranscriptMessage[]) => <LanguageProvider><VoiceTranscript messages={messages} /></LanguageProvider>;
  /** jsdom has no layout: give the box a 100px window over 500px of content. */
  function setup() {
    const r = render(view(base));
    const el = screen.getByTestId("voice-transcript");
    let height = 500;
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 100 });
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => height });
    const readAt = (top: number) => {
      el.scrollTop = top;
      fireEvent.scroll(el);
    };
    return { el, readAt, show: (m: TranscriptMessage[], h = height) => { height = h; r.rerender(view(m)); } };
  }
  it("follows a new reply when the reader is at or near the end", () => {
    const { el, readAt, show } = setup();
    readAt(380); // 20px from the end
    show([...base, msg(3, "stan")], 600);
    expect(el.scrollTop).toBe(600);
  });
  it("stays put while the reader is on older messages, including on re-renders with nothing new", () => {
    const { el, readAt, show } = setup();
    readAt(50);
    show([...base]);
    expect(el.scrollTop).toBe(50);
    show([...base, msg(3, "stan")], 600);
    expect(el.scrollTop).toBe(50);
  });
  it("returns to the end when the user sends a message of their own", () => {
    const { el, readAt, show } = setup();
    readAt(50);
    show([...base, msg(3, "user")], 600);
    expect(el.scrollTop).toBe(600);
  });
});

describe("phone rules cover the typing history", () => {
  it("Stan eases down and the padding tightens once there are messages", () => {
    const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");
    const block = css.slice(css.indexOf("STAN-UI-07D"), css.indexOf("STAN-UI-07E"));
    expect(block).toMatch(/:has\(\.assistant-orb-output \.vt-msg\) \.stan-mascot\.stan-orb-mascot,/);
    expect(block).toMatch(/:has\(\.assistant-orb-output \.vt-msg\):has\(\.assistant-orb-head\),/);
  });
});
