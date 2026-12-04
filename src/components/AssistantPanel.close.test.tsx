import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";

// STAN-UI-11: the X stays on top and works, over today's task list and in typing mode.
// jsdom has no layout: this pins the stacking rule and the behaviour. How much of the X can be tapped was measured in a browser.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
vi.mock("@/lib/assistant/todayTasks", () => ({ loadTodaysTasks: async () => [{ id: "a", title: "Write report", status: "in_progress", timeOfDay: null }] }));

const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
const closeRules = [...css.matchAll(/([^{}]*\.assistant-orb-close[^{}]*)\{([^}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));

function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
async function open() {
  render(<LanguageProvider><AssistantProvider><Launcher /></AssistantProvider></LanguageProvider>);
  fireEvent.click(screen.getByText("launch"));
  await screen.findByRole("textbox");
}
function type(text: string) {
  const box = screen.getByRole("textbox");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}
const closeButton = () => document.querySelector(".assistant-orb-close") as HTMLButtonElement;
const turns = () => document.querySelectorAll(".vt-msg").length;
beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("standup.assistant.introSeen", "1");
});

describe("STAN-UI-11 close button stacking", () => {
  it("is lifted above whatever comes after it in the circle", () => {
    const base = closeRules.find((r) => r.selector === ".assistant-orb-close")!;
    expect(base.body).toMatch(/position: absolute;/);
    expect(base.body).toMatch(/z-index: 2;/);
  });

  it("is never lowered, hidden or made untappable by another rule", () => {
    for (const rule of closeRules.filter((r) => r.selector !== ".assistant-orb-close")) {
      expect(rule.body, rule.selector).not.toMatch(/z-index|pointer-events|display: none|visibility/);
    }
  });
});

describe("STAN-UI-11 closing", () => {
  it("closes from typing mode, and the next conversation starts fresh", async () => {
    await open();
    type("open the moon");
    await waitFor(() => expect(turns()).toBe(2));
    expect(closeButton().parentElement?.className).toBe("assistant-orb-face");
    fireEvent.click(closeButton());
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByText("launch"));
    await screen.findByRole("textbox");
    expect(turns()).toBe(0);
  });

  it("closes straight from today's task list", async () => {
    await open();
    type("show me today's tasks");
    await screen.findByText("Write report");
    expect(closeButton().disabled).toBe(false);
    expect(closeButton().parentElement?.className).toBe("assistant-orb-face");
    fireEvent.click(closeButton());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves Back on the task list returning to the conversation", async () => {
    await open();
    type("show me today's tasks");
    await screen.findByText("Write report");
    fireEvent.click(screen.getByTestId("tasks-back"));
    expect(screen.queryByTestId("assistant-stage")).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(turns()).toBeGreaterThan(0);
  });
});
