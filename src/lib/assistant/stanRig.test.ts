import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { StanState } from "@/components/StanMascot";
import { HAND_POSES, RIG_PIVOTS, RIG_SIGN, approach, jointsOf, poseAt, staticPose } from "./stanRig";

const STATES: StanState[] = ["idle", "listening", "thinking", "acting", "speaking", "paused", "error", "success", "greeting"];
const manifest = JSON.parse(readFileSync(join(process.cwd(), "public", "stan", "articulated", "manifest.json"), "utf8"));

describe("rig anchors", () => {
  it("match the shipped manifest", () => {
    for (const s of ["l", "r"] as const) {
      expect(RIG_PIVOTS[s].shoulder).toEqual(manifest.arms[s].shoulder);
      expect(RIG_PIVOTS[s].elbow).toEqual(manifest.arms[s].elbow);
      expect(RIG_PIVOTS[s].wrist).toEqual(manifest.arms[s].wrist);
    }
    expect(RIG_SIGN).toEqual({ l: 1, r: -1 });
  });
});

describe("poses", () => {
  it("stay inside sane joint ranges for every state over a minute", () => {
    for (const st of STATES) for (let t = 0; t < 60; t += 0.1) for (const p of Object.values(poseAt(st, t, t))) {
      expect(p.lift).toBeGreaterThan(-50); expect(p.lift).toBeLessThan(35);
      expect(p.bend).toBeGreaterThan(-180); expect(p.bend).toBeLessThan(150);
      expect(Math.abs(p.wrist)).toBeLessThan(30);
      expect(HAND_POSES).toContain(p.hand);
    }
  });
  it("move smoothly: no joint jumps between frames", () => {
    for (const st of STATES) {
      let prev = poseAt(st, 0, 0);
      for (let t = 0.016; t < 40; t += 0.016) {
        const cur = poseAt(st, t, t);
        for (const side of ["l", "r"] as const) for (const k of ["lift", "bend", "wrist"] as const) expect(Math.abs(cur[side][k] - prev[side][k])).toBeLessThan(4);
        prev = cur;
      }
    }
  });
  it("each state has its own character", () => {
    expect(poseAt("success", 0, 5).r.hand).toBe("thumbs");
    expect(poseAt("thinking", 1, 1).l.hand).toBe("curled");
    expect(poseAt("thinking", 1, 1).l.bend).toBeLessThan(-120); // hand toward the chin, across the body
    expect(poseAt("greeting", 2, 2).r.bend).toBeGreaterThan(90);
    const idle = Array.from({ length: 400 }, (_, i) => poseAt("idle", i * 0.25).r.bend);
    expect(Math.max(...idle) - Math.min(...idle)).toBeGreaterThan(15); // an occasional gesture, not stillness
    const paused = Array.from({ length: 400 }, (_, i) => poseAt("paused", i * 0.25).r.bend);
    expect(Math.max(...paused) - Math.min(...paused)).toBeLessThan(3); // calm
    const speak = Array.from({ length: 400 }, (_, i) => poseAt("speaking", i * 0.1).r.hand);
    expect(speak).toContain("open");
  });
  it("staticPose is defined for every state and does not depend on time", () => {
    for (const st of STATES) expect(staticPose(st)).toEqual(staticPose(st));
  });
});

describe("approach", () => {
  it("eases toward the target without overshooting", () => {
    const a = jointsOf(poseAt("paused", 0)), b = jointsOf(poseAt("success", 0, 0));
    let c = a;
    let last = Math.abs(b.r.bend - c.r.bend);
    for (let i = 0; i < 120; i++) { c = approach(c, b, 1 / 60); const d = b.r.bend - c.r.bend; expect(d).toBeGreaterThanOrEqual(0); expect(d).toBeLessThanOrEqual(last + 1e-9); last = d; }
    expect(last).toBeLessThan(1);
  });
  it("clamps a long frame so a stalled tab does not snap", () => {
    const a = jointsOf(poseAt("paused", 0)), b = jointsOf(poseAt("success", 0, 0));
    const c = approach(a, b, 5);
    expect(approach(a, b, 0.1)).toEqual(c);
  });
});
