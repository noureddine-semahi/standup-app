"use client";

/**
 * Stan Ding, the Assistant's mascot. One transparent 8-frame sprite strip
 * (public/stan/stan-sprite.webp, 8 cells of 228x288) drives every state via CSS
 * `steps()` animation -- no 3D engine, no video. Reused anywhere the character appears.
 *
 * Frames available: 0 idle, 2 blink, 3-4 wave, 5-7 smile + thumbs-up.
 * There are NO dedicated listening / thinking / acting / error expression frames;
 * those states reuse frame 0 with CSS motion (tilt, sway, glow, "?" bubble).
 */
export type StanState = "idle" | "greeting" | "listening" | "thinking" | "acting" | "success" | "error" | "speaking";

export const STAN_SPRITE = { src: "/stan/stan-sprite.webp", frames: 8, cellW: 228, cellH: 288 } as const;

export default function StanMascot({
  state = "idle",
  height = 72,
  className = "",
}: {
  state?: StanState;
  /** Rendered height in px; width follows the sprite's aspect ratio. */
  height?: number;
  className?: string;
}) {
  const width = Math.round((height * STAN_SPRITE.cellW) / STAN_SPRITE.cellH);
  return (
    <span
      className={`stan-mascot ${className}`}
      data-state={state}
      style={{ width, height }}
      aria-hidden="true"
    >
      <span className="stan-mascot-body">
        <span className="stan-mascot-sprite" />
      </span>
      {state === "error" && <span className="stan-mascot-q">?</span>}
    </span>
  );
}
