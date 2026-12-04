import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";
import { confirmationFor } from "@/lib/assistant/actionConfirmation";

// STAN-FEEDBACK-13: a confirmation over Stan, only for what the server says it did, and only once it has said so.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) } } }));

const fetchSpy = vi.fn();
const answer = (body: Record<string, unknown>, ok = true) => ({ ok, json: async () => body });

function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
async function advance(ms: number) {
  for (let left = ms; left > 0; left -= 50) await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(50, left))));
}
const overlay = () => screen.queryByTestId("action-confirmation");
const leaving = () => !!overlay()?.classList.contains("assistant-orb-done--leaving");
const turns = () => [...document.querySelectorAll(".vt-msg")].map((m) => m.textContent);
async function open() {
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  window.localStorage.setItem("standup.assistant.voiceEnabled", "0");
  render(<LanguageProvider><AssistantProvider><Launcher /></AssistantProvider></LanguageProvider>);
  fireEvent.click(screen.getByText("launch"));
  await advance(50);
}
async function type(text: string) {
  const box = screen.getByRole("textbox");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  await advance(50);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  window.localStorage.clear();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).matchMedia;
});

describe("a task action that was saved", () => {
  it.each([
    ["add_goal", "Task added"],
    ["reschedule_goal", "Task rescheduled"],
    ["update_goal_status", "Status updated"],
    ["edit_checklist", "Checklist updated"],
  ])("%s shows its own message for about 2.5s, fades, and leaves the conversation", async (actionTaken, text) => {
    fetchSpy.mockResolvedValue(answer({ message: "Done, see above.", actionTaken }));
    await open();
    await type("do the thing");
    expect(overlay()?.textContent).toBe(text);
    expect(overlay()?.getAttribute("data-tone")).toBe("success");
    await advance(2350);
    expect(leaving()).toBe(false);
    await advance(150);
    expect(leaving()).toBe(true);
    await advance(300);
    expect(overlay()).toBeNull();
    expect(turns()).toEqual(["do the thing", expect.stringContaining("Done, see above.")]);
    expect(screen.getByRole("textbox")).toBeTruthy();
  });

  it("shows nothing until the server has answered", async () => {
    let reply!: (v: unknown) => void;
    fetchSpy.mockReturnValue(new Promise((r) => (reply = r)));
    await open();
    await type("add a task");
    await advance(3000);
    expect(overlay()).toBeNull();
    reply(answer({ message: "Added.", actionTaken: "add_goal" }));
    await advance(50);
    expect(overlay()).toBeTruthy();
  });
});

describe("when nothing was saved", () => {
  it("says it could not complete a failed action, and keeps the error in the conversation", async () => {
    fetchSpy.mockResolvedValue(answer({ message: "That plan is locked.", actionFailed: "reschedule_goal" }, false));
    await open();
    await type("move it");
    expect(overlay()?.textContent).toBe("Couldn't complete that");
    expect(overlay()?.getAttribute("data-tone")).toBe("failed");
    await advance(2900);
    expect(overlay()).toBeNull();
    expect(turns().at(-1)).toContain("That plan is locked.");
  });

  it("does not call an edit that changed nothing a success", async () => {
    fetchSpy.mockResolvedValue(answer({ message: "I couldn't find \"milk\".", actionTaken: "edit_checklist", unchanged: true }));
    await open();
    await type("check off milk");
    expect(overlay()?.textContent).toBe("Nothing was changed");
    expect(overlay()?.getAttribute("data-tone")).toBe("unchanged");
    expect(document.querySelector(".assistant-orb-status")?.textContent).not.toBe("Action completed");
    expect(document.querySelector("[data-testid=stan-tap]")?.getAttribute("data-state")).not.toBe("success");
  });

  it.each([
    ["an ordinary reply", answer({ message: "Sure." })],
    ["a delete still waiting for its tap", answer({ message: "Delete it?", requiresConfirmation: true, confirmAction: { name: "remove_goal", input: {} } })],
    ["a busy assistant", answer({ message: "Busy." }, false)],
    ["a delete (not one of the four)", answer({ message: "Deleted.", actionTaken: "remove_goal" })],
  ])("shows no confirmation for %s", async (_name, reply) => {
    fetchSpy.mockResolvedValue(reply);
    await open();
    await type("hello there");
    expect(overlay()).toBeNull();
  });

  it("shows nothing when the request never gets an answer", async () => {
    fetchSpy.mockRejectedValue(new Error("offline"));
    await open();
    await type("add a task");
    expect(overlay()).toBeNull();
  });
});

describe("never stale, never in the way", () => {
  const added = answer({ message: "Added.", actionTaken: "add_goal" });

  it("is cleared by the next request, and a newer result gets its own full time", async () => {
    fetchSpy.mockResolvedValueOnce(added).mockResolvedValueOnce(answer({ message: "Moved.", actionTaken: "reschedule_goal" }));
    await open();
    await type("add a task");
    await advance(2000);
    await type("move it to friday");
    expect(screen.getAllByTestId("action-confirmation")).toHaveLength(1);
    expect(overlay()?.textContent).toBe("Task rescheduled");
    await advance(2000);
    expect(leaving()).toBe(false);
    await advance(900);
    expect(overlay()).toBeNull();
  });

  it("is gone as soon as the user asks something else", async () => {
    fetchSpy.mockResolvedValue(added);
    await open();
    await type("add a task");
    await type("open the moon");
    expect(overlay()).toBeNull();
  });

  it("can be tapped away", async () => {
    fetchSpy.mockResolvedValue(added);
    await open();
    await type("add a task");
    fireEvent.click(overlay()!);
    expect(overlay()).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("leaves the X working, and does not come back when Stan is reopened", async () => {
    fetchSpy.mockResolvedValue(added);
    await open();
    await type("add a task");
    fireEvent.click(document.querySelector(".assistant-orb-close")!);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByText("launch"));
    await advance(50);
    expect(overlay()).toBeNull();
  });

  it("does not keep a navigation from closing Stan", async () => {
    fetchSpy.mockResolvedValue(added);
    await open();
    await type("add a task");
    await type("bye stan");
    expect(overlay()).toBeNull();
    await advance(2500);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("skips the fade when reduced motion is asked for", async () => {
    (window as unknown as Record<string, unknown>).matchMedia = (q: string) => ({ matches: q.includes("reduce"), addEventListener() {}, removeEventListener() {} });
    fetchSpy.mockResolvedValue(added);
    await open();
    await type("add a task");
    await advance(2500);
    expect(overlay()).toBeNull();
  });

  it("sits under the X, with no motion under reduced motion", () => {
    const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8").replace(/\r\n/g, "\n");
    expect(css).toMatch(/\.assistant-orb-done \{[^}]*z-index: 1;/);
    expect(css).toMatch(/\.assistant-orb-close \{[^}]*z-index: 2;/);
    expect(css).toContain("@media (prefers-reduced-motion: reduce) { .assistant-orb-done { animation: none; transition: none; } }");
  });

  it("decides only from the server's answer", () => {
    expect(confirmationFor({})).toBeNull();
    expect(confirmationFor({ actionFailed: "remove_goal" })).toBeNull();
    expect(confirmationFor({ actionTaken: "add_goal", actionFailed: "add_goal" })?.tone).toBe("failed");
  });
});
