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

const sm = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** A gesture that rises, holds and relaxes once per `period` seconds (0..1). */
function burst(t: number, period: number, offset: number, rise = 0.14, hold = 0.5, fall = 0.65): number {
  const ph = (((t + offset) % period) + period) % period / period;
  return sm(0.06, 0.06 + rise, ph) * (1 - sm(hold, fall, ph));
}
const s = Math.sin;
const arm = (lift: number, bend: number, wrist: number, hand: HandPose = "relaxed"): ArmPose => ({ lift, bend, wrist, hand });

/**
 * Target pose for a state. `t` is continuous time in seconds; `ts` is seconds since the state began (for one-shot gestures).
 * Amplitudes are deliberately modest: the movement should read as alive, never busy.
 */
export function poseAt(state: StanState, t: number, ts: number = t): RigPose {
  switch (state) {
    case "idle": {
      const gr = burst(t, 17, 0), gl = burst(t, 17, 8.5);
      return {
        r: arm(1 + 0.8 * s(t * 0.9) + 5 * gr, 7 + 2.5 * s(t * 0.6 + 1) + 22 * gr, 1.5 * s(t * 0.7) + 7 * gr, gr > 0.5 ? "open" : "relaxed"),
        l: arm(1 + 0.8 * s(t * 0.8 + 2) - 3 * gl, 7 + 2.5 * s(t * 0.55 + 3) - 20 * gl, 1.5 * s(t * 0.75 + 1) - 4 * gl, gl > 0.5 ? "open" : "relaxed"),
      };
    }
    case "listening": {
      const g = burst(t, 7.3, 0, 0.12, 0.4, 0.6);
      return {
        r: arm(4 + 0.6 * s(t * 0.8), 26 + 3 * s(t * 1.1) + 8 * g, 3 * s(t * 1.7), "relaxed"),
        l: arm(4 + 0.6 * s(t * 0.7 + 1), 22 + 3 * s(t * 0.9 + 1), 3 * s(t * 1.3 + 2), "relaxed"),
      };
    }
    case "thinking":
      // left hand toward the chin with a thoughtful tilt; the other arm folds quietly
      return { l: arm(-40, -170 + 2 * s(t * 1.1), 3 * s(t * 0.8), "curled"), r: arm(2, 38 + 2 * s(t * 0.7), 0, "relaxed") };
    case "acting":
      return { r: arm(3, 30 + 5 * s(t * 4.2), 4 * s(t * 5), "relaxed"), l: arm(3, 26 + 5 * s(t * 3.6 + 1), 4 * s(t * 4.4 + 2), "relaxed") };
    case "speaking": {
      // loosely alternating explanatory gestures: right hand out, left hand across the body
      const er = burst(t, 5.8, 0), el = burst(t, 6.6, 2.7);
      return {
        r: arm(8 + 9 * er, 34 + 54 * er + 5 * s(t * 3.1) * er, 6 * er + 5 * s(t * 2.3) * er, er > 0.4 ? "open" : "relaxed"),
        l: arm(-4 - 8 * el, -(14 + 70 * el) - 4 * s(t * 2.7) * el, -4 * el + 3 * s(t * 2.1) * el, el > 0.4 ? "open" : "relaxed"),
      };
    }
    case "success": {
      const d = Math.exp(-ts * 1.1);
      return { r: arm(10, 138 + 4 * s(ts * 6) * d, 6 * s(ts * 9) * d, "thumbs"), l: arm(3, 18, 0, "relaxed") };
    }
    case "error": {
      // a small questioning shrug: forearms out, open palms, repeated gently
      const e = burst(t, 3.6, 0, 0.16, 0.55, 0.75);
      return {
        r: arm(4 + 20 * e, 12 + 52 * e, 18 * e + 2 * s(t * 3) * e, e > 0.35 ? "open" : "relaxed"),
        l: arm(4 + 20 * e, 12 + 52 * e, 18 * e + 2 * s(t * 3.3) * e, e > 0.35 ? "open" : "relaxed"),
      };
    }
    case "paused":
      return { r: arm(1, 8 + 0.8 * s(t * 0.5), 0), l: arm(1, 8 + 0.8 * s(t * 0.45 + 1), 0) };
    case "greeting": {
      const wave = sm(0.5, 1.0, ts) * 20 * s(ts * 7.5);
      return { r: arm(26, 118, wave, "open"), l: arm(2, 10, 0) };
    }
  }
}

/** Where each state rests when motion is reduced: the same poses, with no looping. */
const STATIC_T: Partial<Record<StanState, number>> = { error: 1.3, idle: 3, listening: 3 };
export function staticPose(state: StanState): RigPose {
  return poseAt(state, STATIC_T[state] ?? 0, 99);
}

export type Joints = Record<Side, { lift: number; bend: number; wrist: number }>;
export const jointsOf = (p: RigPose): Joints => ({
  l: { lift: p.l.lift, bend: p.l.bend, wrist: p.l.wrist },
  r: { lift: p.r.lift, bend: p.r.bend, wrist: p.r.wrist },
});
/** Exponential approach to the target, so a change of state eases in instead of jumping. `tau` is the time constant in seconds. */
export function approach(cur: Joints, target: Joints, dt: number, tau = 0.18): Joints {
  const k = 1 - Math.exp(-Math.min(dt, 0.1) / tau);
  const out = {} as Joints;
  for (const side of ["l", "r"] as Side[]) {
    const c = cur[side], g = target[side];
    out[side] = { lift: c.lift + (g.lift - c.lift) * k, bend: c.bend + (g.bend - c.bend) * k, wrist: c.wrist + (g.wrist - c.wrist) * k };
  }
  return out;
}
