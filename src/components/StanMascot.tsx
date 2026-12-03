"use client";

/**
 * Stan Ding, the Assistant's mascot. One transparent 8-frame sprite strip
 * (public/stan/stan-sprite.webp, 8 cells of 228x288) drives every state via CSS
 * `steps()` animation -- no 3D engine, no video. Reused anywhere the character appears.
 *
 * Frames available: 0 idle, 2 blink, 3-4 wave, 5-7 smile + thumbs-up.
 * There are NO dedicated listening / thinking / acting / error / mouth frames.
 *
 * `expressive` (used by the Assistant circle only) adds a vector face layer over the sprite's visor and chin:
 * eyes that blink / widen / look up / dim, and a mouth with several shapes. The sprite itself is pinned to its
 * idle frame in that mode. Everything else (header, dashboard) keeps the plain sprite behaviour.
 */
export type StanState = "idle" | "greeting" | "listening" | "thinking" | "acting" | "success" | "error" | "speaking" | "paused";
export type MouthShape = "closed" | "small" | "wide" | "round";
/** How the mouth is being driven: real word-boundary events from the speech engine, or an identified approximation. */
export type MouthSource = "words" | "approx" | "none";

export const STAN_SPRITE = { src: "/stan/stan-sprite.webp", frames: 8, cellW: 228, cellH: 288 } as const;

export default function StanMascot({
  state = "idle",
  height = 72,
  className = "",
  expressive = false,
  mouth = "closed",
  mouthSource = "none",
}: {
  state?: StanState;
  /** Rendered height in px; width follows the sprite's aspect ratio. */
  height?: number;
  className?: string;
  /** Draw the animated face layer (eyes + mouth) over the sprite. */
  expressive?: boolean;
  mouth?: MouthShape;
  mouthSource?: MouthSource;
}) {
  const width = Math.round((height * STAN_SPRITE.cellW) / STAN_SPRITE.cellH);
  return (
    <span
      className={`stan-mascot ${className}`}
      data-state={state}
      data-expressive={expressive ? "true" : undefined}
      style={{ width, height }}
      aria-hidden="true"
    >
      <span className="stan-mascot-body">
        <span className="stan-mascot-sprite" />
        {expressive && (
          <svg className="stan-face" viewBox="0 0 228 288" preserveAspectRatio="none" data-mouth={mouth} data-mouth-source={mouthSource} focusable="false">
            {/* Covers the sprite's painted eyes so the animated ones can replace them. */}
            <rect className="sf-visor" x="62" y="68" width="96" height="36" rx="16" />
            <g className="sf-eyes">
              <ellipse className="sf-eye sf-eye-l" cx="84" cy="85" rx="8.5" ry="11.5" />
              <ellipse className="sf-eye sf-eye-r" cx="136" cy="85" rx="8.5" ry="11.5" />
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
        )}
      </span>
      {state === "error" && <span className="stan-mascot-q">?</span>}
    </span>
  );
}
