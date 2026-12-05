import type { StanOutfit } from "@/lib/stanOutfit";

/** Where an accessory is attached: the face moves with Stan's head, the neck stays with his body. */
export type AccessorySlot = "face" | "neck";

export const ACCESSORY_SLOT: Record<Exclude<StanOutfit, "classic">, AccessorySlot> = { glasses: "face", bowtie: "neck", scarf: "neck" };

/**
 * STAN-WORLD-02: static vector accessories drawn on the same 228x288 canvas as the sprite and the rig layers, so they
 * line up at any size. They deliberately leave the cap, headphones, eyes, mouth and lightning bolt visible.
 */
export default function StanAccessory({ outfit, slot }: { outfit: StanOutfit; slot: AccessorySlot }) {
  if (outfit === "classic" || ACCESSORY_SLOT[outfit] !== slot) return null;
  return (
    <svg className="stan-wear" data-accessory={outfit} viewBox="0 0 228 288" preserveAspectRatio="none" focusable="false">
      {outfit === "glasses" && (
        <g fill="rgba(255, 214, 90, 0.1)" stroke="#ffc61a" strokeWidth="3.6" strokeLinecap="round">
          <ellipse cx="84" cy="85" rx="18" ry="17" />
          <ellipse cx="136" cy="85" rx="18" ry="17" />
          <path d="M102 82 Q110 76 118 82 M66 82 L59 78 M154 82 L162 78" fill="none" />
        </g>
      )}
      {outfit === "bowtie" && (
        <g fill="#e11d48" stroke="#7f1030" strokeWidth="2" strokeLinejoin="round">
          <path d="M111 142 L90 132 Q85 143 90 155 L111 146 Z" />
          <path d="M111 142 L132 132 Q137 143 132 155 L111 146 Z" />
          <rect x="104" y="137" width="14" height="14" rx="5" />
        </g>
      )}
      {outfit === "scarf" && (
        <g stroke="#0b5f58" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
          <path d="M125 146 L143 141 L152 189 L134 193 Z" fill="#14b8a6" />
          <path d="M136 192 L137 199 M142 191 L144 198 M149 190 L151 196" fill="none" stroke="#14b8a6" strokeWidth="3" />
          <path d="M76 130 Q111 150 148 128 L151 142 Q112 168 74 144 Z" fill="#14b8a6" />
          <path d="M92 139 L89 153 M130 139 L135 152 M131 168 L147 165" fill="none" stroke="#a7f3e8" strokeWidth="4" />
        </g>
      )}
    </svg>
  );
}
