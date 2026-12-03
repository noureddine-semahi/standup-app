// STAN-ANIM-07C Stage 2: joint poses for Stan's articulated arms. Pure functions: StanMascot drives the DOM with them.
// Layers and anchor points come from public/stan/articulated (see manifest.json and docs/stan-articulated-rig-assets.md).
import type { StanState } from "@/components/StanMascot";

export type Side = "l" | "r";
export type HandPose = "relaxed" | "curled" | "open" | "thumbs";
/** Angles in degrees. lift: upper arm out from the body; bend: forearm raised about the elbow (negative = across the body); wrist: hand tilt. */
export type ArmPose = { lift: number; bend: number; wrist: number; hand: HandPose };
export type RigPose = { l: ArmPose; r: ArmPose };

/** Anchor points in the 228x288 layer space (copied from manifest.json; a test keeps them in step). */
export const RIG_PIVOTS: Record<Side, { shoulder: [number, number]; elbow: [number, number]; wrist: [number, number] }> = {
  r: { shoulder: [132, 158], elbow: [144.7, 179.2], wrist: [158.5, 205.2] },
  l: { shoulder: [70, 158], elbow: [55.3, 177.1], wrist: [41.1, 201.8] },
};
export const RIG_SIZE = { w: 228, h: 288 } as const;
/** Clockwise is positive on screen, and the right-hand arm raises counter-clockwise, so the same number means the same movement on both sides. */
export const RIG_SIGN: Record<Side, 1 | -1> = { l: 1, r: -1 };
export const HAND_POSES: HandPose[] = ["relaxed", "curled", "open", "thumbs"];
export const RIG_LAYERS = ["body", "head", "upperarm-l", "upperarm-r", "forearm-l", "forearm-r", ...HAND_POSES.flatMap((h) => [`hand-${h}-l`, `hand-${h}-r`])];

export const pctX = (x: number) => `${((x / RIG_SIZE.w) * 100).toFixed(2)}%`;
export const pctY = (y: number) => `${((y / RIG_SIZE.h) * 100).toFixed(2)}%`;
export const origin = (p: [number, number]) => `${pctX(p[0])} ${pctY(p[1])}`;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** Minimum-jerk ease (smootherstep): zero velocity and acceleration at both ends, so gestures start and finish softly. */
const sstep = (x: number) => { const t = clamp01(x); return t * t * t * (t * (6 * t - 15) + 10); };
/** A gesture envelope over x in 0..1: eases up over the first `rise`, holds, and eases down over the last `fall`. */
const pulse = (x: number, rise: number, fall: number) => (x <= 0 || x >= 1 ? 0 : sstep(x / rise) * (1 - sstep((x - (1 - fall)) / fall)));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
/** Deterministic pseudo-random number in 0..1 for (cycle, key): gestures vary, but the same moment always looks the same (testable). */
const rnd = (i: number, k: number) => { const v = Math.sin(i * 127.1 + k * 311.7 + 17.3) * 43758.5453; return v - Math.floor(v); };

/** Time is cut into slots; each slot may hold one gesture with its own start, length and size, so nothing repeats on a metronome. */
function slot(t: number, period: number, seed: number, skip = 0, spread = 0.3, len = 1) {
  const i = Math.floor(t / period), local = t - i * period;
  const r = (k: number) => rnd(i + seed * 101, k);
  const start = period * (0.05 + spread * r(1)), dur = period * (0.4 + 0.15 * r(2)) * len, off = r(0) < skip;
  /** envelope 0..1; `lag` (fraction of the gesture) delays a joint so shoulder, elbow, wrist and hand follow through in sequence */
  const env = (lag = 0, rise = 0.38, fall = 0.4) => (off ? 0 : pulse((local - start) / dur - lag, rise, fall));
  return { env, amp: 0.7 + 0.4 * r(3), pick: r(4), r5: r(5), idx: i };
}
const s = Math.sin;
const arm = (lift: number, bend: number, wrist: number, hand: HandPose = "relaxed"): ArmPose => ({ lift, bend, wrist, hand });
const LAG_E = 0.06, LAG_W = 0.13; // elbow and wrist follow the shoulder a moment later

/**
 * Target pose for a state. `t` is continuous time in seconds; `ts` is seconds since the state began (for one-shot gestures).
 * These are smooth, slow targets: the springs in stepMotion add the follow-through. Amplitudes stay modest so it reads as alive, never busy.
 */
export function poseAt(state: StanState, t: number, ts: number = t): RigPose {
  switch (state) {
    case "idle": {
      const g = slot(t, 16, 1, 0.15, 0.4, 0.45), rightArm = g.pick < 0.5, e0 = g.env(), e1 = g.env(LAG_E), e2 = g.env(LAG_W);
      const R = rightArm ? 1 : 0, L = rightArm ? 0 : 1;
      return {
        r: arm(1 + 0.8 * s(t * 0.9) + R * 5 * g.amp * e0, 7 + 2.5 * s(t * 0.6 + 1) + R * 22 * g.amp * e1, 1.5 * s(t * 0.7) + R * 7 * e2, R && e1 > 0.5 ? "open" : "relaxed"),
        l: arm(1 + 0.8 * s(t * 0.8 + 2) - L * 3 * g.amp * e0, 7 + 2.5 * s(t * 0.55 + 3) - L * 20 * g.amp * e1, 1.5 * s(t * 0.75 + 1) - L * 4 * e2, L && e1 > 0.5 ? "open" : "relaxed"),
      };
    }
    case "listening": {
      const g = slot(t, 6.5, 2, 0.3), rightArm = g.pick < 0.5, e1 = g.env(LAG_E);
      return {
        r: arm(4 + 0.6 * s(t * 0.8), 26 + 3 * s(t * 1.1) + (rightArm ? 8 * g.amp * e1 : 0), 3 * s(t * 1.7) + (rightArm ? 3 * g.env(LAG_W) : 0), "relaxed"),
        l: arm(4 + 0.6 * s(t * 0.7 + 1), 22 + 3 * s(t * 0.9 + 1) + (rightArm ? 0 : 7 * g.amp * e1), 3 * s(t * 1.3 + 2), "relaxed"),
      };
    }
    case "thinking": {
      // the left hand drifts up toward the chin, stays there a while, then lowers and rests before the next time
      const x = (ts % 13) / 9.5, e0 = pulse(x, 0.2, 0.22), e1 = pulse(x - 0.04, 0.2, 0.22), e2 = pulse(x - 0.09, 0.2, 0.22);
      return {
        l: arm(lerp(2, -40, e0), lerp(8, -170, e1) + 2 * s(t * 1.1) * e1, 3 * s(t * 0.8) * e2, e1 > 0.3 ? "curled" : "relaxed"),
        r: arm(2, lerp(14, 38, e0) + 2 * s(t * 0.7), 0, "relaxed"),
      };
    }
    case "acting":
      return { r: arm(3, 30 + 5 * s(t * 4.2), 4 * s(t * 5), "relaxed"), l: arm(3, 26 + 5 * s(t * 3.6 + 1), 4 * s(t * 4.4 + 2), "relaxed") };
    case "speaking": {
      // short gestures with pauses between them: right hand out, left hand across the body, or both a little
      const g = slot(t, 3.2, 3, 0.3, 0.3), e0 = g.env(), e1 = g.env(LAG_E), e2 = g.env(LAG_W);
      const R = g.pick < 0.45 ? 1 : g.pick < 0.55 ? 0.5 : g.pick >= 0.9 ? 0.6 : 0;
      const Lw = g.pick >= 0.45 && g.pick < 0.55 ? 0.5 : g.pick >= 0.55 && g.pick < 0.9 ? 1 : 0;
      return {
        r: arm(8 + 9 * g.amp * R * e0, 14 + (20 + 40 * g.amp) * R * e1 + 2 * s(t * 0.9), (6 + 3 * g.r5) * R * e2, R && e1 > 0.45 ? "open" : "relaxed"),
        l: arm(-2 - 8 * g.amp * Lw * e0, -(10 + (10 + 60 * g.amp) * Lw * e1) - 1.5 * s(t * 0.8), -(2 + 3 * g.r5) * Lw * e2, Lw && e1 > 0.45 ? "open" : "relaxed"),
      };
    }
    case "success": {
      // the right arm lifts into a thumbs-up, holds, then eases back down
      const x = ts / 3.6, e0 = pulse(x, 0.25, 0.3), e1 = pulse(x - 0.03, 0.25, 0.3), e2 = pulse(x - 0.07, 0.25, 0.3);
      return {
        r: arm(lerp(2, SUCCESS.lift, e0), lerp(8, SUCCESS.bend, e1) + 3 * s(ts * 5) * e1 * Math.exp(-ts * 1.4), 5 * s(ts * 8) * e2 * Math.exp(-ts * 1.4), e1 > 0.4 ? "thumbs" : "relaxed"),
        l: arm(3, 16, 0, "relaxed"),
      };
    }
    case "error": {
      // a brief, uneven shrug: the right arm leads, the left follows a beat later and not quite as far, then a small second one
      const sh = (x: number, amp: number) => pulse(x, 0.3, 0.4) * amp;
      const er = sh(ts / 2.3, 1) + sh((ts - 4.2) / 2, 0.45), el = sh((ts - 0.14) / 2.3, 0.85) + sh((ts - 4.34) / 2, 0.4);
      return {
        r: arm(4 + 20 * er, 12 + 52 * er, 17 * er + 2 * s(t * 3) * er, er > 0.35 ? "open" : "relaxed"),
        l: arm(4 + 17 * el, 12 + 60 * el, 11 * el + 2 * s(t * 3.3) * el, el > 0.35 ? "open" : "relaxed"),
      };
    }
    case "paused":
      return { r: arm(1, 8 + 0.8 * s(t * 0.5), 0), l: arm(1, 8 + 0.8 * s(t * 0.45 + 1), 0) };
    case "greeting": {
      const wave = sstep((ts - 0.5) / 0.5) * 20 * s(ts * 7.5);
      return { r: arm(26, 118, wave, "open"), l: arm(2, 10, 0) };
    }
  }
}
/** Resting values of the thumbs-up (kept clear of the cheek). */
const SUCCESS = { lift: 30, bend: 100 };

/** Where each state rests when motion is reduced: the same poses, with no looping. */
const STATIC_AT: Partial<Record<StanState, [number, number]>> = { error: [1.1, 1.1], idle: [3, 99], listening: [3, 99], thinking: [3, 3], success: [1.8, 1.8], speaking: [1, 99] };
export function staticPose(state: StanState): RigPose {
  const [t, ts] = STATIC_AT[state] ?? [0, 99];
  return poseAt(state, t, ts);
}

export type Joints = Record<Side, { lift: number; bend: number; wrist: number }>;
export const jointsOf = (p: RigPose): Joints => ({
  l: { lift: p.l.lift, bend: p.l.bend, wrist: p.l.wrist },
  r: { lift: p.r.lift, bend: p.r.bend, wrist: p.r.wrist },
});

/** Joint positions and velocities. Both carry over when the state changes, so a new gesture picks up the motion already under way. */
export type Motion = { x: Joints; v: Joints; g: Joints };
const structuredCloneJoints = (j: Joints): Joints => ({ l: { ...j.l }, r: { ...j.r } });
const zeroJoints = (): Joints => ({ l: { lift: 0, bend: 0, wrist: 0 }, r: { lift: 0, bend: 0, wrist: 0 } });
export const newMotion = (at: Joints): Motion => ({ x: structuredCloneJoints(at), v: zeroJoints(), g: structuredCloneJoints(at) });
/** Spring stiffness per joint (rad/s): the shoulder is the slowest and the wrist the quickest, which gives natural follow-through. */
export const OMEGA = { lift: 6.5, bend: 8.5, wrist: 12 } as const;
export const ZETA = 0.88; // slightly under-damped: a hint of settle, no wobble
const MAX_DT = 0.05, STEP = 1 / 240;
/** The target is eased before the springs see it (so a new state ramps the push up instead of kicking), and no joint may exceed this speed (deg/s). */
export const TARGET_TAU = 0.12, MAX_SPEED = 240;
/** Advance the motion by `dt` seconds towards `target` with damped springs (real elapsed time, sub-stepped, so frame rate does not change the motion). */
export function stepMotion(m: Motion, target: Joints, dt: number): Motion {
  let left = Math.min(Math.max(dt, 0), MAX_DT);
  const x = structuredCloneJoints(m.x), v = structuredCloneJoints(m.v), g = structuredCloneJoints(m.g);
  while (left > 1e-9) {
    const h = Math.min(STEP, left);
    left -= h;
    const kg = 1 - Math.exp(-h / TARGET_TAU);
    for (const side of ["l", "r"] as Side[]) for (const k of ["lift", "bend", "wrist"] as const) {
      const w = OMEGA[k];
      g[side][k] += (target[side][k] - g[side][k]) * kg;
      v[side][k] += (w * w * (g[side][k] - x[side][k]) - 2 * ZETA * w * v[side][k]) * h;
      v[side][k] = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, v[side][k]));
      x[side][k] += v[side][k] * h;
    }
  }
  return { x, v, g };
}
/** A hand pose is only changed if the previous change was long enough ago, so a threshold flicker never makes the hand pop back and forth. */
export const HAND_MIN_DWELL = 0.35;
