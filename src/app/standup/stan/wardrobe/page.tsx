"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import StanMascot from "@/components/StanMascot";
import StanRoom from "@/components/stan-world/StanRoom";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import type { TranslationKey } from "@/lib/i18n/en";
import { DEFAULT_OUTFIT, STAN_OUTFITS, useSavedOutfit, type StanOutfit } from "@/lib/stanOutfit";
import { saveStanOutfit } from "@/lib/stanOutfitAccount";

const NAME: Record<StanOutfit, TranslationKey> = {
  classic: "wardrobe.classic",
  glasses: "wardrobe.glasses",
  bowtie: "wardrobe.bowtie",
  scarf: "wardrobe.scarf",
};

/** STAN-WORLD-02: try a look on (nothing is saved), apply it, or go back to the default. */
export default function StanWardrobePage() {
  const { t } = useLanguage();
  const { outfit: saved, loaded } = useSavedOutfit();
  const [picked, setPicked] = useState<StanOutfit | null>(null); // null: showing what is saved
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<"saved" | "restored" | "failed" | null>(null);
  const shown = picked ?? saved;

  async function save(next: StanOutfit) {
    setSaving(true);
    setResult(null);
    try {
      await saveStanOutfit(next);
      setPicked(null);
      setResult(next === DEFAULT_OUTFIT ? "restored" : "saved");
    } catch (error) {
      console.error("Failed to save Stan's look", error);
      setResult("failed"); // the preview stays, so applying again is one tap
    } finally {
      setSaving(false);
    }
  }

  const message = result ? t(`wardrobe.${result}`) : shown !== saved ? t("wardrobe.unsaved", { name: t(NAME[shown]) }) : "";

  return (
    <div className="card card-highlight card-swap-fade stan-world">
      <Link href="/standup/stan" className="stan-world-back">
        <ArrowLeft size={16} aria-hidden="true" />
        {t("wardrobe.back")}
      </Link>
      <h1 className="mt-3 text-3xl font-bold">{t("stanWorld.wardrobe")}</h1>
      <p className="mt-2 text-white/70">{t("wardrobe.subtitle")}</p>

      <StanRoom fitting={{ outfit: shown, label: t("wardrobe.preview", { name: t(NAME[shown]) }) }} />

      <fieldset className="stan-wardrobe-looks" disabled={!loaded || saving}>
        <legend className="text-sm font-bold">{t("wardrobe.looks")}</legend>
        <div className="stan-wardrobe-grid">
          {STAN_OUTFITS.map((o) => (
            <label key={o} className="stan-look" data-look={o}>
              <input
                type="radio"
                name="stan-look"
                value={o}
                checked={shown === o}
                onChange={() => {
                  setPicked(o);
                  setResult(null);
                }}
              />
              <StanMascot state="paused" height={84} outfit={o} />
              <span className="stan-look-name">{t(NAME[o])}</span>
              <span className="stan-look-worn">{loaded && saved === o ? t("wardrobe.wearing") : ""}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="stan-wardrobe-actions">
        <button type="button" className="stan-wardrobe-apply" disabled={!loaded || saving || shown === saved} onClick={() => void save(shown)}>
          {saving ? t("wardrobe.saving") : t("wardrobe.apply")}
        </button>
        <button
          type="button"
          disabled={!loaded || saving || (saved === DEFAULT_OUTFIT && shown === DEFAULT_OUTFIT)}
          onClick={() => {
            // Nothing saved to undo: just drop the preview.
            if (saved === DEFAULT_OUTFIT) {
              setPicked(null);
              setResult(null);
            } else void save(DEFAULT_OUTFIT);
          }}
        >
          {t("wardrobe.restore")}
        </button>
      </div>

      {/* Always present, so changes are announced. */}
      <p role="status" className="stan-world-note">
        {message}
      </p>
    </div>
  );
}
