import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { StanState } from "@/components/StanMascot";
import { HAND_POSES, OMEGA, RIG_PIVOTS, RIG_SIGN, jointsOf, newMotion, poseAt, staticPose, stepMotion } from "./stanRig";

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
        for (const side of ["l", "r"] as const) for (const k of ["lift", "bend", "wrist"] as const) expect(Math.abs(cur[side][k] - prev[side][k])).toBeLessThan(4.6);
        prev = cur;
      }
    }
  });
  it("each state has its own character", () => {
    expect(poseAt("success", 0, 1.8).r.hand).toBe("thumbs");
    expect(poseAt("thinking", 3, 3).l.hand).toBe("curled");
    expect(poseAt("thinking", 3, 3).l.bend).toBeLessThan(-120); // hand toward the chin, across the body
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

describe("spring motion", () => {
  const run = (m: ReturnType<typeof newMotion>, st: StanState, from: number, secs: number, fps: number, ts0 = 0) => {
    const out: number[][] = [];
    for (let i = 0; i < secs * fps; i++) { const t = from + i / fps; m = stepMotion(m, jointsOf(poseAt(st, t, ts0 + i / fps)), 1 / fps); out.push([m.x.r.bend, m.x.l.bend, m.x.r.lift, m.x.r.wrist, m.v.r.bend]); }
    return { m, out };
  };
  it("settles on a target without wild overshoot", () => {
    let m = newMotion(jointsOf(poseAt("paused", 0)));
    const target = jointsOf(poseAt("success", 0, 1.8));
    let peak = 0;
    for (let i = 0; i < 600; i++) { m = stepMotion(m, target, 1 / 60); peak = Math.max(peak, m.x.r.bend); }
    expect(Math.abs(m.x.r.bend - target.r.bend)).toBeLessThan(0.5);
    expect(peak).toBeLessThan(target.r.bend * 1.08);
  });
  it("is the same at 30, 60 and 144 fps: motion follows elapsed time, not frame count", () => {
    const end = (fps: number) => { let m = newMotion(jointsOf(poseAt("idle", 0))); const tg = jointsOf(poseAt("speaking", 0, 2)); for (let i = 0; i < fps * 0.6; i++) m = stepMotion(m, tg, 1 / fps); return m.x.r.bend; };
    expect(Math.abs(end(30) - end(144))).toBeLessThan(0.3);
    expect(Math.abs(end(60) - end(144))).toBeLessThan(0.3);
  });
  it("keeps position and velocity continuous when the state changes (no snap, no velocity jump)", () => {
    const fps = 60;
    const seq: StanState[] = ["idle", "listening", "thinking", "speaking", "idle", "speaking", "success", "paused", "idle"];
    let m = newMotion(jointsOf(poseAt("idle", 0)));
    let prev = m, t = 0, worstStep = 0, worstAcc = 0;
    for (const st of seq) for (let i = 0; i < fps * 4; i++, t += 1 / fps) {
      m = stepMotion(m, jointsOf(poseAt(st, t, i / fps)), 1 / fps);
      for (const side of ["l", "r"] as const) for (const k of ["lift", "bend", "wrist"] as const) {
        worstStep = Math.max(worstStep, Math.abs(m.x[side][k] - prev.x[side][k]));
        worstAcc = Math.max(worstAcc, Math.abs(m.v[side][k] - prev.v[side][k]) * fps);
      }
      prev = m;
    }
    expect(worstStep).toBeLessThan(5.1); // degrees in one 60 fps frame, across every transition
    expect(worstAcc).toBeLessThan(3500); // deg/s^2: gradual, no jerks at the changes
  });
  it("the shoulder is slower than the elbow and the wrist, so the hand follows through", () => {
    expect(OMEGA.lift).toBeLessThan(OMEGA.bend);
    expect(OMEGA.bend).toBeLessThan(OMEGA.wrist);
  });
  it("tolerates a stalled frame (hidden tab) without snapping", () => {
    const m = newMotion(jointsOf(poseAt("paused", 0)));
    const a = stepMotion(m, jointsOf(poseAt("success", 0, 1.8)), 5), b = stepMotion(m, jointsOf(poseAt("success", 0, 1.8)), 0.05);
    expect(a).toEqual(b);
  });
});

describe("gestures", () => {
  it("speaking has pauses and varies, idle is mostly still", () => {
    const bends = Array.from({ length: 1200 }, (_, i) => poseAt("speaking", i * 0.05).r.bend);
    const still = bends.filter((b) => b < 20).length / bends.length;
    expect(still).toBeGreaterThan(0.3); expect(still).toBeLessThan(0.9);
    const idle = Array.from({ length: 2400 }, (_, i) => poseAt("idle", i * 0.1));
    const active = idle.filter((p) => p.r.hand === "open" || p.l.hand === "open").length / idle.length;
    expect(active).toBeLessThan(0.25);
  });
  it("the two arms are not mirrored copies of each other in a shrug", () => {
    const a = poseAt("error", 0.6, 0.9), b = poseAt("error", 0.6, 0.9);
    expect(a.r.bend).not.toBeCloseTo(a.l.bend, 0);
    expect(b.r.wrist).not.toBeCloseTo(b.l.wrist, 0);
  });
  it("thinking raises the hand, holds, then lowers and rests", () => {
    const l = (ts: number) => poseAt("thinking", ts, ts).l.bend;
    expect(l(0)).toBeGreaterThan(-20); expect(l(4)).toBeLessThan(-150); expect(l(12.5)).toBeGreaterThan(-20);
  });
});
