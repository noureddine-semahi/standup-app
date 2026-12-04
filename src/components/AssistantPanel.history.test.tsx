import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type * as React from "react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";
import VoiceTranscript, { newScrollMemory, type ScrollMemory, type TranscriptMessage } from "@/components/VoiceTranscript";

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
  /** jsdom has no layout: a 100px window; every message is 20px tall unless given a height. */
  const heights: Record<string, number> = {};
  const WINDOW = 100;
  const total = (el: Element) => [...el.querySelectorAll("[data-id]")].reduce((n, m) => n + (heights[m.getAttribute("data-id")!] ?? 20), 0);
  beforeEach(() => {
    for (const k of Object.keys(heights)) delete heights[k];
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(WINDOW);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return Math.max(WINDOW, total(this)); });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const id = this.getAttribute("data-id");
      if (!id) return new DOMRect(0, 0, 100, WINDOW);
      let y = -this.parentElement!.scrollTop;
      for (let e = this.previousElementSibling; e; e = e.previousElementSibling) y += heights[e.getAttribute("data-id")!] ?? 20;
      return new DOMRect(0, y, 100, heights[id] ?? 20);
    });
  });
  afterEach(() => vi.restoreAllMocks());
  const view = (messages: TranscriptMessage[], memory?: React.MutableRefObject<ScrollMemory>, key = "a", interim = "") => (
    <LanguageProvider><VoiceTranscript key={key} testId={key} messages={messages} memory={memory} interim={interim} /></LanguageProvider>
  );
  /** Ten 20px messages: 200px of content in a 100px window, end position 100. */
  const old = Array.from({ length: 10 }, (_, i) => msg(i + 1, i % 2 ? "stan" : "user"));
  const asked = [...old, msg(11, "user")];
  const readAt = (top: number, id = "a") => {
    const el = screen.getByTestId(id);
    el.scrollTop = top;
    fireEvent.scroll(el);
  };
  const top = (id = "a") => screen.getByTestId(id).scrollTop;
  // scrollTop is not clamped by jsdom, so "at the end" reads as the full content height
  it("a sent message is brought into view, and a short reply stays visible at the end", () => {
    const r = render(view(old));
    r.rerender(view(asked));
    expect(top()).toBe(220);
    r.rerender(view([...asked, msg(12, "stan")]));
    expect(top()).toBe(240);
  });
  it("a reply taller than the window opens at its beginning, and stays there through re-renders and speech", () => {
    const r = render(view(asked));
    heights["12"] = 300;
    const long = [...asked, msg(12, "stan")];
    r.rerender(view(long));
    expect(top()).toBe(220 - 14);
    r.rerender(view([...long]));
    r.rerender(view(long, undefined, "a", "still talking"));
    expect(top()).toBe(220 - 14);
  });
  it("sending the next message leaves the long reply and goes to the new turn", () => {
    heights["12"] = 300;
    const long = [...asked, msg(12, "stan")];
    const r = render(view(asked));
    r.rerender(view(long));
    r.rerender(view([...long, msg(13, "user")]));
    expect(top()).toBe(540);
  });
  it("a reader on older messages is not moved by a new reply, long or short", () => {
    const r = render(view(asked));
    readAt(20);
    heights["12"] = 300;
    r.rerender(view([...asked, msg(12, "stan")]));
    r.rerender(view([...asked, msg(12, "stan"), msg(13, "stan")]));
    expect(top()).toBe(20);
  });
  it.each([
    ["the start of a long reply", null, 206],
    ["an older message", 30, 30],
    ["the end", 440, 520],
  ])("switching views keeps the place: %s", (_name, scrollTo, expected) => {
    heights["12"] = 300;
    const long = [...asked, msg(12, "stan")];
    const memory = { current: newScrollMemory() };
    const r = render(view(asked, memory));
    r.rerender(view(long, memory));
    if (scrollTo !== null) readAt(scrollTo);
    r.rerender(view(long, memory, "b")); // the other view mounts its own box
    expect(top("b")).toBe(expected);
  });
});

describe("delete confirmation", () => {
  const confirmReply = { ok: true, json: async () => ({ message: "Delete 'Gym'?", requiresConfirmation: true, confirmAction: { name: "remove_goal", input: { id: "1" } } }) };
  const pink = () => [...document.querySelectorAll(".vt-msg--confirm .vt-bubble")].map((b) => b.textContent);
  async function ask() {
    await open();
    fetchSpy.mockResolvedValueOnce(confirmReply as never);
    await say("delete gym", "Delete 'Gym'?");
  }
  it("is marked in both views while it waits, and Cancel removes the buttons and the mark without a request", async () => {
    await ask();
    expect(pink()).toEqual(["Delete 'Gym'?"]);
    await toVoice();
    expect(pink()).toEqual(["Delete 'Gym'?"]);
    await toTyping();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(pink()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Yes, delete it" })).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
  it("confirming sends exactly the same tool call once", async () => {
    await ask();
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete it" }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchSpy.mock.calls[1][1].body).confirmedAction).toEqual({ name: "remove_goal", input: { id: "1" } });
    await waitFor(() => expect(pink()).toEqual([]));
  });
  it("on phones, lays the question and both buttons out to fit together, only while waiting", async () => {
    await ask();
    const msg = document.querySelector(".vt-msg--confirm") as HTMLElement;
    expect([...msg.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Yes, delete it", "Cancel"]);
    const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");
    const block = css.slice(css.indexOf("STAN-UI-07F: a delete waiting"), css.indexOf("STAN-UI-07G"));
    expect(block).toContain("@media (max-width: 600px), (max-height: 600px)");
    expect(block).toMatch(/\.assistant-orb-confirm-row \{ flex-wrap: nowrap;/);
    expect(block).toMatch(/\.vt-msg\.vt-msg--confirm \{[^}]*max-height: 100%/);
    // every rule in the block depends on a confirmation being present, so nothing changes otherwise
    const rules = block.slice(block.indexOf("@media")).split("}").map((r) => r.split("{").at(-2) ?? "").filter((sel) => sel.includes("."));
    for (const sel of rules) expect(sel).toContain("vt-msg--confirm");
  });
  it("has the pink wording in the stylesheet", () => {
    expect(readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8")).toContain(".vt-msg--confirm .vt-bubble { color: #fecaca; }");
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
