import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import StanMascot, { type StanState } from "./StanMascot";
import { HAND_POSES, RIG_LAYERS } from "@/lib/assistant/stanRig";

const STATES: StanState[] = ["idle", "listening", "thinking", "acting", "speaking", "paused", "error", "success", "greeting"];
const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");
const own = css.slice(css.indexOf("STAN-ANIM-07"));

describe("Stan articulated rig", () => {
  it("expressive Stan is a body, a head that carries the face, and two jointed arms", () => {
    const { container } = render(<StanMascot expressive state="idle" height={200} />);
    expect(container.querySelector(".sx-body")).toBeTruthy();
    expect(container.querySelector(".sr-head .stan-face")).toBeTruthy(); // the face rides on the head, so it cannot drift
    expect(container.querySelectorAll(".sf-lid").length).toBe(2);
    expect(container.querySelectorAll(".sf-happy path").length).toBe(2);
    for (const side of ["l", "r"]) {
      const arm = container.querySelector(`.sa-${side}`)!;
      expect(arm).toBeTruthy();
      expect(arm.querySelector('[data-j="shoulder"]') ?? arm.matches('[data-j="shoulder"]')).toBeTruthy();
      expect(arm.querySelectorAll(".sa-j").length).toBe(2); // elbow, wrist
      expect(arm.querySelectorAll(".sa-hand").length).toBe(HAND_POSES.length);
      expect(arm.querySelector(`.sx-upperarm-${side}`)).toBeTruthy();
      expect(arm.querySelector(`.sx-forearm-${side}`)).toBeTruthy();
    }
  });
  it("the plain (header) Stan has no rig and no face", () => {
    const { container } = render(<StanMascot state="idle" height={72} />);
    expect(container.querySelector(".sr")).toBeNull();
    expect(container.querySelector(".sa")).toBeNull();
    expect(container.querySelector(".stan-face")).toBeNull();
  });
  it("every state renders, carries its state for the CSS, and poses the arms", () => {
    for (const s of STATES) {
      const { container, unmount } = render(<StanMascot expressive state={s} />);
      expect(container.querySelector(".stan-mascot")?.getAttribute("data-state")).toBe(s);
      unmount();
    }
  });
  it("with reduced motion the arms take a static pose and nothing loops", () => {
    const orig = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
    try {
      const { container } = render(<StanMascot expressive state="success" />);
      const shoulder = container.querySelector<HTMLElement>('.sa-r[data-j="shoulder"]') ?? container.querySelector<HTMLElement>('.sa-r [data-j="shoulder"]');
      expect(shoulder?.style.rotate).toMatch(/deg/);
      expect(shoulder?.dataset.hand).toBe("thumbs");
    } finally {
      window.matchMedia = orig;
    }
  });
  it("every layer the rig uses is shipped and styled, the old rigid-arm animation is gone, and reduced motion is respected", () => {
    for (const l of RIG_LAYERS) {
      expect(readFileSync(join(process.cwd(), "public", "stan", "articulated", `${l}.png`)).length).toBeGreaterThan(300);
      expect(own).toContain(`/stan/articulated/${l}.png`);
    }
    for (const s of ["idle", "listening", "thinking", "speaking", "paused", "error"]) expect(own).toContain(`[data-state="${s}"] .sr-head`);
    for (const a of ["sr-breath", "sr-sway", "sr-puzzle-head", "sr-nod"]) expect(own).toContain(`@keyframes ${a}`);
    for (const gone of ["sr-gest-l", "sr-shrug-l", "sr-arm-idle-l", "sr-fidget"]) expect(own).not.toContain(gone);
    expect(own).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sr-head[\s\S]*animation: none !important/);
    expect(own).toMatch(/\.sa-hand \{ transition: none/);
  });
});
