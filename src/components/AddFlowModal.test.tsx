import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import AddFlowModal, { type AddFlowModalStep } from "./AddFlowModal";

function mount(props: Partial<React.ComponentProps<typeof AddFlowModal>> = {}) {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} });
  const onClose = vi.fn();
  const onStepChange = vi.fn();
  const utils = render(
    <LanguageProvider>
      <div data-testid="page">
        <AddFlowModal open onClose={onClose} step="task" onStepChange={onStepChange} {...props}>
          <input aria-label="title" />
        </AddFlowModal>
      </div>
    </LanguageProvider>
  );
  return { onClose, onStepChange, ...utils };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = "";
});

describe("AddFlowModal", () => {
  it("renders nothing while closed", () => {
    mount({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is a detached dialog portaled to <body>, not inside the page tree", () => {
    mount();
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByTestId("page").contains(dialog)).toBe(false);
    expect(document.body.contains(dialog)).toBe(true);
    expect(screen.getByLabelText("title")).toBeTruthy();
  });

  it("locks page scroll while open and restores it on close", () => {
    document.body.style.overflow = "auto";
    const { rerender } = mount();
    expect(document.body.style.overflow).toBe("hidden");
    rerender(
      <LanguageProvider>
        <AddFlowModal open={false} onClose={() => {}} step="task" onStepChange={() => {}}>
          <span />
        </AddFlowModal>
      </LanguageProvider>
    );
    expect(document.body.style.overflow).toBe("auto");
  });

  it("closes from the X, Escape and the backdrop -- but not from clicks inside the dialog", () => {
    const { onClose } = mount();
    fireEvent.click(screen.getByLabelText("title"));
    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement); // backdrop
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("cannot be dismissed (or switched) while a create is in flight", () => {
    const { onClose, onStepChange } = mount({ busy: true });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: /Major Goal/ }));
    expect(onClose).not.toHaveBeenCalled();
    expect(onStepChange).not.toHaveBeenCalled();
  });

  it("leaves Escape to a nested dialog while one is open", () => {
    const { onClose } = mount({ suspendEscape: true });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("switches between Task and Major Goal and reflects the current step", () => {
    const { onStepChange, rerender } = mount();
    expect(screen.getByRole("button", { name: "Standalone Task" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Major Goal/ }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /Major Goal/ }));
    expect(onStepChange).toHaveBeenCalledWith("goal" satisfies AddFlowModalStep);
    rerender(
      <LanguageProvider>
        <AddFlowModal open onClose={() => {}} step="goal" onStepChange={onStepChange}>
          <span />
        </AddFlowModal>
      </LanguageProvider>
    );
    expect(screen.getByRole("button", { name: /Major Goal/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("lists what was added this session, newest first, with a count", () => {
    mount({ addedTitles: ["First", "Second", "Third"] });
    expect(screen.getByText("Added (3)")).toBeTruthy();
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual(["Third", "Second", "First"]);
  });

  it("shows no added list before anything has been created", () => {
    mount();
    expect(screen.queryByRole("list")).toBeNull();
  });
});
