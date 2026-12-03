"use client";

/**
 * Stan Ding, the Assistant's mascot. One transparent 8-frame sprite strip
 * (public/stan/stan-sprite.webp, 8 cells of 228x288) drives every state via CSS
 * `steps()` animation -- no 3D engine, no video. Reused anywhere the character appears.
 *
 * Frames available: 0 idle, 2 blink, 3-4 wave, 5-7 smile + thumbs-up.
 * There are NO dedicated listening / thinking / acting / error / mouth frames.
 *
 * `expressive` (the Assistant circle only) draws Stan from a four-layer RIG instead of the flat strip:
 * public/stan/stan-rig.webp = frame 0 of the same sprite, split (no new artwork) into body | left arm | right arm | head,
 * so the head can tilt and nod and the arms can swing independently, each about its own joint. The vector face (eyes,
 * lids, mouth) lives inside the head layer, so it always stays aligned. Limits: each arm is one rigid piece (no elbow or
 * finger articulation), so there is no hand-to-chin, open-palm or other bent-arm gesture. The only bent-arm poses that
 * exist are the original sprite's wave and thumbs-up frames, which are used as they are for greeting and success.
 * Everything else (header, dashboard) keeps the plain sprite behaviour.
 */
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
  /** Draw Stan from the layered rig with the animated face (eyes + mouth) in the head layer. */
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
          <span className="sr">
            <span className="sr-all">
              <span className="sr-l sr-body" />
              <span className="sr-l sr-arm sr-arm-l" />
              <span className="sr-l sr-arm sr-arm-r" />
              <span className="sr-l sr-head">
                <Face state={state} mouth={mouth} mouthSource={mouthSource} />
              </span>
            </span>
          </span>
        )}
      </span>
      {state === "error" && <span className="stan-mascot-q">?</span>}
    </span>
  );
}
