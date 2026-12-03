import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import TaskPresentation from "@/components/TaskPresentation";

const tasks = Array.from({ length: 12 }, (_, i) => ({ id: String(i), title: `Task ${i}`, status: "not_started" as const, timeOfDay: null }));

// jsdom has no layout: give each row a height so the auto-scroll maths has something to work with.
const protoOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
const protoOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
const protoClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetTop", {
    configurable: true,
    get() {
      return this.parentElement?.classList.contains("assistant-tasks-list") ? Array.from(this.parentElement.children).indexOf(this) * 40 : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 36 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 120 });
});
afterAll(() => {
  if (protoOffsetTop) Object.defineProperty(HTMLElement.prototype, "offsetTop", protoOffsetTop);
  if (protoOffsetHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", protoOffsetHeight);
  if (protoClientHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", protoClientHeight);
});

const view = (activeIndex: number | null) => (
  <LanguageProvider>
    <TaskPresentation status="ready" tasks={tasks} activeIndex={activeIndex} onRetry={() => {}} lead={null} statusText="" />
  </LanguageProvider>
);

describe("TaskPresentation scrolling", () => {
  it("scrolls the list to keep the spoken item in view", () => {
    const { rerender } = render(view(null));
    const list = screen.getByTestId("tasks-list");
    expect(list.scrollTop).toBe(0);
    rerender(view(9));
    expect(list.scrollTop).toBeGreaterThan(0);
  });

  it("suspends auto-scroll after the user scrolls by hand", () => {
    const { rerender } = render(view(null));
    const list = screen.getByTestId("tasks-list");
    fireEvent.wheel(list);
    rerender(view(9));
    expect(list.scrollTop).toBe(0);
  });

  it("marks only the active item and exposes it to assistive tech", () => {
    render(view(2));
    const items = document.querySelectorAll(".assistant-tasks-item");
    expect(items[2].getAttribute("aria-current")).toBe("true");
    expect(document.querySelectorAll('[data-active="true"]').length).toBe(1);
  });

  it("renders a list that scrolls independently", () => {
    render(view(null));
    expect(screen.getByTestId("tasks-list").getAttribute("tabindex")).toBe("0");
  });
});
