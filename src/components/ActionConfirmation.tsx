"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Minus, TriangleAlert } from "lucide-react";
import { CONFIRMATION_FADE_MS, CONFIRMATION_MS, type Confirmation } from "@/lib/assistant/actionConfirmation";

/** Shows over the circle for a moment, fades, and asks to be removed. Tapping it removes it at once. Give it a new `key` per result. */
export default function ActionConfirmation({ tone, text, onDone }: { tone: Confirmation["tone"]; text: string; onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const fade = setTimeout(() => setLeaving(true), CONFIRMATION_MS);
    const end = setTimeout(() => done.current(), CONFIRMATION_MS + (still ? 0 : CONFIRMATION_FADE_MS));
    return () => {
      clearTimeout(fade);
      clearTimeout(end);
    };
  }, []);
  const Icon = tone === "success" ? Check : tone === "failed" ? TriangleAlert : Minus;
  return (
    <div className={leaving ? "assistant-orb-done assistant-orb-done--leaving" : "assistant-orb-done"} data-tone={tone} data-testid="action-confirmation" role="status" onClick={() => done.current()}>
      <span className="assistant-orb-done-icon" aria-hidden="true">
        <Icon strokeWidth={3} />
      </span>
      <p>{text}</p>
    </div>
  );
}
