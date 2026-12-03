"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import StanHeaderButton from "@/components/StanHeaderButton";
import { useAssistant } from "@/components/AssistantProvider";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

/** How long each face stays up before the capsule turns over. */
export const FLIP_INTERVAL_MS = 5000;

/**
 * The header's centre capsule. On desktop (>760px) it is exactly the side-by-side Clock + Stan Ding pair (the wrapper
 * elements are `display: contents`). On phones it becomes ONE capsule with two faces that turn over every 5 seconds
 * (a CSS 3D rotation around the horizontal axis; the outer rim stays put). Tapping the clock reveals Stan at once;
 * tapping Stan opens the global Assistant. Rotation pauses while the Assistant is open, while the user is touching
 * or focusing the capsule, and whenever the pause toggle is on.
 */
export default function HeaderFlipCapsule({ clock }: { clock: ReactNode }) {
  const { isOpen } = useAssistant();
  const { t } = useLanguage();
  const [mobile, setMobile] = useState(false);
  const [face, setFace] = useState<"clock" | "stan">("clock");
  const [interacting, setInteracting] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 760px)");
    const sync = () => setMobile(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const paused = !mobile || isOpen || interacting || userPaused;
  useEffect(() => {
    if (paused) return;
    const id = setTimeout(() => setFace((f) => (f === "clock" ? "stan" : "clock")), FLIP_INTERVAL_MS);
    return () => clearTimeout(id);
  }, [paused, face]);

  useEffect(() => () => { if (releaseTimer.current) clearTimeout(releaseTimer.current); }, []);

  const hold = useCallback(() => {
    if (releaseTimer.current) clearTimeout(releaseTimer.current);
    setInteracting(true);
  }, []);
  const release = useCallback((delay: number) => {
    if (releaseTimer.current) clearTimeout(releaseTimer.current);
    releaseTimer.current = setTimeout(() => setInteracting(false), delay);
  }, []);

  const showStan = () => setFace("stan");
  // On phones only the face that is showing may take clicks / focus.
  const clockLive = !mobile || face === "clock";
  const stanLive = !mobile || face === "stan";

  return (
    <div
      className="header-center-capsule"
      data-face={face}
      data-paused={paused ? "true" : "false"}
      role="group"
      aria-label={t("header.capsuleLabel")}
      onPointerEnter={hold}
      onPointerLeave={() => release(0)}
      onPointerDown={hold}
      onPointerUp={(e) => { if (e.pointerType !== "mouse") release(3000); }}
      onFocus={hold}
      onBlur={() => release(0)}
    >
      <div className="hcc-flip">
        <div
          className="hcc-face hcc-face-clock"
          aria-hidden={clockLive ? undefined : true}
          {...(mobile && clockLive
            ? { role: "button", tabIndex: 0, "aria-label": t("header.showStan"), onClick: showStan, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showStan(); } } }
            : {})}
          {...(mobile && !clockLive ? { inert: true } : {})}
        >
          {clock}
        </div>
        <div className="hcc-face hcc-face-stan" aria-hidden={stanLive ? undefined : true} {...(mobile && !stanLive ? { inert: true } : {})}>
          <StanHeaderButton />
        </div>
      </div>
      {mobile && (
        <button
          type="button"
          className="hcc-pause sr-only-focusable"
          aria-pressed={userPaused}
          onClick={() => setUserPaused((p) => !p)}
        >
          {userPaused ? t("header.resumeRotation") : t("header.pauseRotation")}
        </button>
      )}
    </div>
  );
}
