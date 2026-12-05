"use client";

/**
 * Stan Ding, the Assistant's mascot. One transparent 8-frame sprite strip
 * (public/stan/stan-sprite.webp, 8 cells of 228x288) drives every state via CSS
 * `steps()` animation -- no 3D engine, no video. Reused anywhere the character appears.
 *
 * Frames available: 0 idle, 2 blink, 3-4 wave, 5-7 smile + thumbs-up.
 * There are NO dedicated listening / thinking / acting / error / mouth frames.
 *
 * `expressive` (the Assistant circle only) draws Stan from the ARTICULATED rig in public/stan/articulated (STAN-ANIM-07C):
 * body, head (which carries the vector face, so it always stays aligned) and, per arm, an upper arm, a forearm and a set of
 * hand poses, all cut from the existing artwork. Each arm is a chain: shoulder > elbow > wrist, so the forearm really bends
 * at the elbow and the hand really swaps shape. Joint angles come from src/lib/assistant/stanRig.ts and are written
 * straight to the DOM by a small loop (no React re-renders); reduced motion gets a static pose and no loop.
 * Everything else (header, dashboard) keeps the plain sprite behaviour.
 *
 * STAN-WORLD-02: both drawings wear the account's chosen accessory (StanAccessory); `outfit` overrides it for previews.
 */
import { useEffect, useRef } from "react";
import StanAccessory from "@/components/stan-world/StanAccessory";
import { useSavedOutfit, type StanOutfit } from "@/lib/stanOutfit";
import { HAND_MIN_DWELL, HAND_POSES, RIG_PIVOTS, RIG_SIGN, jointsOf, newMotion, origin, poseAt, staticPose, stepMotion, type Joints, type Motion, type Side } from "@/lib/assistant/stanRig";

export type StanState = "idle" | "greeting" | "listening" | "thinking" | "acting" | "success" | "error" | "speaking" | "paused";
export type MouthShape = "closed" | "small" | "wide" | "round";
/** How the mouth is being driven: real word-boundary events from the speech engine, or an identified approximation. */
export type MouthSource = "words" | "approx" | "none";

export const STAN_SPRITE = { src: "/stan/stan-sprite.webp", frames: 8, cellW: 228, cellH: 288 } as const;

function Face({ state, mouth, mouthSource }: { state: StanState; mouth: MouthShape; mouthSource: MouthSource }) {
  return (
    <svg className="stan-face" viewBox="0 0 228 288" preserveAspectRatio="none" data-mouth={mouth} data-mouth-source={mouthSource} focusable="false">
      {/* Covers the sprite's painted eyes so the animated ones can replace them. */}
      <rect className="sf-visor" x="62" y="68" width="96" height="36" rx="16" />
      <g className="sf-eyes">
        <ellipse className="sf-eye sf-eye-l" cx="84" cy="85" rx="8.5" ry="11.5" />
        <ellipse className="sf-eye sf-eye-r" cx="136" cy="85" rx="8.5" ry="11.5" />
        {/* Lids: the visor colour closing down from the top of an eye (squint, doubt, a raised-brow look). Never leaves the visor. */}
        <rect className="sf-lid sf-lid-l" x="72" y="74" width="24" height="26" />
        <rect className="sf-lid sf-lid-r" x="124" y="74" width="24" height="26" />
      </g>
      {/* Success: happy arched eyes replace the round ones. */}
      <g className="sf-happy">
        <path d="M73 91 Q84 74 95 91" />
        <path d="M125 91 Q136 74 147 91" />
      </g>
      <g className="sf-mouth">
        <path className="sf-m sf-m-small" d="M105 116 Q115 124.5 125 116 Q115 119.5 105 116 Z" />
        <path className="sf-m sf-m-wide" d="M103 115.5 Q115 114 127 115.5 Q124 127.5 115 127.5 Q106 127.5 103 115.5 Z" />
        <ellipse className="sf-m sf-m-round" cx="115" cy="120.5" rx="5" ry="6" />
        <path className="sf-tongue" d="M108.5 124.5 Q115 120.5 121.5 124.5 Q115 128 108.5 124.5 Z" />
      </g>
      {state === "paused" && (
        <g className="sf-pause">
          <rect x="104" y="30" width="6" height="18" rx="2" />
          <rect x="118" y="30" width="6" height="18" rx="2" />
        </g>
      )}
      {state === "thinking" && (
        <g className="sf-dots">
          <circle cx="168" cy="48" r="3.4" />
          <circle cx="180" cy="40" r="3.4" />
          <circle cx="192" cy="32" r="3.4" />
        </g>
      )}
    </svg>
  );
}

function Arm({ side }: { side: Side }) {
  const p = RIG_PIVOTS[side];
  return (
    <span className={`sa sa-${side}`} data-j="shoulder" data-side={side} data-hand="relaxed" style={{ transformOrigin: origin(p.shoulder) }}>
      <span className="sa-j" data-j="elbow" data-side={side} style={{ transformOrigin: origin(p.elbow) }}>
        <span className={`sx sx-forearm-${side}`} />
        <span className="sa-j" data-j="wrist" data-side={side} style={{ transformOrigin: origin(p.wrist) }}>
          {HAND_POSES.map((h) => (
            <span key={h} className={`sx sx-hand-${h}-${side} sa-hand`} data-pose={h} />
          ))}
        </span>
      </span>
      <span className={`sx sx-upperarm-${side}`} />
    </span>
  );
}

const prefersReducedMotion = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Drives the arm joints of one expressive Stan. Writes style.rotate directly each frame; nothing re-renders. */
function useArmRig(rootRef: React.RefObject<HTMLSpanElement | null>, state: StanState, enabled: boolean) {
  const stateRef = useRef(state);
  stateRef.current = state;
  const since = useRef(0);
  const reduced = enabled && prefersReducedMotion();
  // joint positions AND velocities live here for the whole life of the component, so changing state never resets them
  const motion = useRef<Motion | null>(null);
  useEffect(() => {
    since.current = typeof performance !== "undefined" ? performance.now() / 1000 : 0;
  }, [state]);
  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) return;
    const el = (side: Side, j: string) => root.querySelector<HTMLElement>(`[data-side="${side}"][data-j="${j}"]`);
    const parts = (["l", "r"] as Side[]).map((side) => ({ side, sh: el(side, "shoulder"), elbow: el(side, "elbow"), wrist: el(side, "wrist") }));
    const lastHand: Record<Side, { pose: string; at: number }> = { l: { pose: "", at: -9 }, r: { pose: "", at: -9 } };
    const write = (j: Joints, hands: Record<Side, string>, now: number, force = false) => {
      for (const a of parts) {
        const k = RIG_SIGN[a.side], q = j[a.side];
        if (a.sh) a.sh.style.rotate = `${(k * q.lift).toFixed(2)}deg`;
        if (a.elbow) a.elbow.style.rotate = `${(k * q.bend).toFixed(2)}deg`;
        if (a.wrist) a.wrist.style.rotate = `${(k * q.wrist).toFixed(2)}deg`;
        const h = lastHand[a.side];
        // a new hand pose waits out a minimum dwell, so a value hovering at a threshold cannot make the hand flicker
        if (a.sh && h.pose !== hands[a.side] && (force || now - h.at >= HAND_MIN_DWELL)) { a.sh.dataset.hand = hands[a.side]; h.pose = hands[a.side]; h.at = now; }
      }
    };
    const hasRaf = typeof requestAnimationFrame === "function";
    if (reduced || !hasRaf) {
      const p = staticPose(stateRef.current);
      motion.current = newMotion(jointsOf(p));
      write(motion.current.x, { l: p.l.hand, r: p.r.hand }, 0, true);
      // a change of state while motion is reduced just moves to the next static pose
      return;
    }
    let raf = 0;
    let last = performance.now() / 1000;
    const origin0 = last;
    const frame = () => {
      const now = performance.now() / 1000;
      const dt = now - last;
      last = now;
      const target = poseAt(stateRef.current, now - origin0, now - since.current);
      const tj = jointsOf(target);
      motion.current = motion.current ? stepMotion(motion.current, tj, dt) : newMotion(tj);
      write(motion.current.x, { l: target.l.hand, r: target.r.hand }, now);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, rootRef, reduced, reduced ? state : null]); // with motion the loop reads the latest state itself; reduced motion re-poses on a state change
}

export default function StanMascot({
  state = "idle",
  height = 72,
  className = "",
  expressive = false,
  mouth = "closed",
  mouthSource = "none",
  outfit,
}: {
  state?: StanState;
  /** Rendered height in px; width follows the sprite's aspect ratio. */
  height?: number;
  className?: string;
  /** Draw Stan from the layered rig with the animated face (eyes + mouth) in the head layer. */
  expressive?: boolean;
  mouth?: MouthShape;
  mouthSource?: MouthSource;
  /** Wear this instead of the saved choice (Wardrobe previews). */
  outfit?: StanOutfit;
}) {
  const width = Math.round((height * STAN_SPRITE.cellW) / STAN_SPRITE.cellH);
  const rigRef = useRef<HTMLSpanElement>(null);
  useArmRig(rigRef, state, expressive);
  const saved = useSavedOutfit().outfit;
  const worn = outfit ?? saved;
  return (
    <span
      className={`stan-mascot ${className}`}
      data-state={state}
      data-expressive={expressive ? "true" : undefined}
      data-outfit={worn === "classic" ? undefined : worn}
      style={{ width, height }}
      aria-hidden="true"
    >
      <span className="stan-mascot-body">
        <span className="stan-mascot-sprite" />
        {!expressive && (
          <>
            <StanAccessory outfit={worn} slot="face" />
            <StanAccessory outfit={worn} slot="neck" />
          </>
        )}
        {expressive && (
          <span className="sr" ref={rigRef}>
            <span className="sr-all">
              <span className="sx sx-body" />
              <span className="sx sx-head sr-head">
                <Face state={state} mouth={mouth} mouthSource={mouthSource} />
                <StanAccessory outfit={worn} slot="face" />
              </span>
              {/* Above the head's chin, under the arms. */}
              <StanAccessory outfit={worn} slot="neck" />
              <Arm side="l" />
              <Arm side="r" />
            </span>
          </span>
        )}
      </span>
      {state === "error" && <span className="stan-mascot-q">?</span>}
    </span>
  );
}
