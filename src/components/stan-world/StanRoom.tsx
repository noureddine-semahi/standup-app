"use client";

import StanMascot from "@/components/StanMascot";
import { useAssistant } from "@/components/AssistantProvider";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import type { StanOutfit } from "@/lib/stanOutfit";

/**
 * Stan's environment (STAN-WORLD-01): plain CSS layers, one element per surface (data-slot), each coloured through a
 * --world-* variable in globals.css, so a later milestone can swap a surface without touching Stan. Stan himself is the
 * existing StanMascot, and tapping him opens the one global Assistant -- nothing about either is re-implemented here.
 *
 * With `fitting` (the Wardrobe) the same room shows Stan trying something on, and he isn't a button.
 */
export default function StanRoom({ fitting }: { fitting?: { outfit: StanOutfit; label: string } }) {
  const { openAssistant } = useAssistant();
  const { t } = useLanguage();
  return (
    <div className={fitting ? "stan-room stan-room--fitting" : "stan-room"} data-scene="default" data-testid="stan-room">
      <div className="stan-room-layer stan-room-wall" data-slot="wall" aria-hidden="true" />
      <div className="stan-room-window" data-slot="window" aria-hidden="true">
        <span className="stan-room-orb" />
      </div>
      <div className="stan-room-shelf" data-slot="shelf" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className="stan-room-layer stan-room-floor" data-slot="floor" aria-hidden="true" />
      <div className="stan-room-rug" data-slot="rug" aria-hidden="true" />
      {fitting ? (
        <div className="stan-room-stan" role="img" aria-label={fitting.label} data-testid="stan-fitting">
          <StanMascot state="idle" height={240} className="stan-room-mascot" expressive outfit={fitting.outfit} />
        </div>
      ) : (
        <button type="button" className="stan-room-stan" onClick={openAssistant} aria-label={t("stanWorld.talk")} data-testid="stan-room-stan">
          <StanMascot state="idle" height={260} className="stan-room-mascot" expressive />
          <span className="stan-room-talk" aria-hidden="true">{t("stanWorld.talk")}</span>
        </button>
      )}
    </div>
  );
}
