import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import StanMascot, { type StanState } from "./StanMascot";

const STATES: StanState[] = ["idle", "listening", "thinking", "acting", "speaking", "paused", "error", "success", "greeting"];

describe("Stan rig", () => {
  it("expressive Stan is four stacked layers: body, two arms and a head that carries the face", () => {
    const { container } = render(<StanMascot expressive state="idle" height={200} />);
    expect(container.querySelectorAll(".sr-l").length).toBe(4);
    for (const c of ["sr-body", "sr-arm-l", "sr-arm-r", "sr-head"]) expect(container.querySelector(`.${c}`)).toBeTruthy();
    expect(container.querySelector(".sr-head .stan-face")).toBeTruthy(); // the face rides on the head, so it cannot drift
    expect(container.querySelectorAll(".sf-lid").length).toBe(2);
  });
  it("the plain (header) Stan has no rig and no face", () => {
    const { container } = render(<StanMascot state="idle" height={72} />);
    expect(container.querySelector(".sr")).toBeNull();
    expect(container.querySelector(".stan-face")).toBeNull();
  });
  it("every state renders and carries its state for the CSS", () => {
    for (const s of STATES) {
      const { container, unmount } = render(<StanMascot expressive state={s} />);
      expect(container.querySelector(".stan-mascot")?.getAttribute("data-state")).toBe(s);
      unmount();
    }
  });
  it("the rig asset exists and the stylesheet has a distinct pose for each state and respects reduced motion", () => {
    expect(readFileSync(join(process.cwd(), "public", "stan", "stan-rig.webp")).length).toBeGreaterThan(5000);
    const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");
    const own = css.slice(css.indexOf("STAN-ANIM-07"));
    for (const s of ["idle", "listening", "thinking", "speaking", "paused", "error"]) expect(own).toContain(`[data-state="${s}"] .sr-head`.replace("[data-state", "[data-state"));
    for (const a of ["sr-breath", "sr-sway", "sr-gest-l", "sr-gest-r", "sr-shrug-l", "sr-puzzle-head", "sr-nod"]) expect(own).toContain(`@keyframes ${a}`);
    expect(own).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sr-head[\s\S]*animation: none !important/);
    expect(own).toContain("stan-cheer"); // success keeps the original thumbs-up frames
  });
});
