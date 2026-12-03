import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { useState } from "react";
import CompactInput from "./CompactInput";

function Host({ onSend = () => {} }: { onSend?: () => void }) {
  const [v, setV] = useState("");
  return <CompactInput value={v} onChange={setV} onSend={() => { onSend(); setV(""); }} placeholder="Type a message..." sendLabel="Send" />;
}
const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const root = () => document.querySelector(".stan-compact")!;

describe("compact expandable input", () => {
  it("is a collapsed capsule with no Send button until focused", () => {
    render(<Host />);
    expect(box().placeholder).toBe("Type a message...");
    expect(root().getAttribute("data-expanded")).toBe("false");
    expect(screen.queryByTestId("stan-send")).toBeNull();
  });
  it("expands on focus, collapses on blur only when empty", () => {
    render(<Host />);
    fireEvent.focus(box());
    expect(root().getAttribute("data-expanded")).toBe("true");
    fireEvent.blur(box());
    expect(root().getAttribute("data-expanded")).toBe("false");
  });
  it("never loses a draft on blur", () => {
    render(<Host />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: "half a thought" } });
    fireEvent.blur(box());
    expect(root().getAttribute("data-expanded")).toBe("true");
    expect(box().value).toBe("half a thought");
  });
  it("Enter sends, Shift+Enter does not, and it collapses after sending", () => {
    const onSend = vi.fn();
    render(<Host onSend={onSend} />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: "hello" } });
    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledTimes(1);
    fireEvent.blur(box());
    expect(root().getAttribute("data-expanded")).toBe("false");
  });
  it("Send is disabled for blank text", () => {
    render(<Host />);
    fireEvent.focus(box());
    expect((screen.getByTestId("stan-send") as HTMLButtonElement).disabled).toBe(true);
  });
});
