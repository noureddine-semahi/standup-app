import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { visemesForWord, wordAt, useMouth } from "./lipsync";

afterEach(() => vi.useRealTimers());

describe("viseme approximation", () => {
  it("maps vowels to mouth shapes, at most three, deduplicated", () => {
    expect(visemesForWord("hello")).toEqual(["small", "round"]);
    expect(visemesForWord("banana")).toEqual(["wide"]);
    expect(visemesForWord("TV")).toEqual(["small"]);
    expect(visemesForWord("...")).toEqual([]);
  });
  it("finds the word at a boundary", () => {
    expect(wordAt("open the planner", 5)).toBe("the");
    expect(wordAt("open the planner", 5, 3)).toBe("the");
    expect(wordAt("hi", 9)).toBe("");
  });
});

describe("useMouth follows the real playback", () => {
  it("is closed and 'none' when not speaking", () => {
    const { result } = renderHook(() => useMouth(false, null));
    expect(result.current).toEqual({ shape: "closed", source: "none" });
  });
  it("is an identified approximation while playing without boundary events", () => {
    const { result } = renderHook(() => useMouth(true, null));
    expect(result.current.source).toBe("approx");
  });
  it("uses word events when they arrive, then closes the moment speech stops", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ s, w }) => useMouth(s, w), { initialProps: { s: true, w: null as any } });
    rerender({ s: true, w: { n: 1, word: "hello" } });
    expect(result.current.source).toBe("words");
    act(() => void vi.advanceTimersByTime(60));
    expect(result.current.shape).not.toBe("closed");
    rerender({ s: false, w: null });
    expect(result.current).toEqual({ shape: "closed", source: "none" });
  });
});
