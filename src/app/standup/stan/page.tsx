"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, Shirt, Sofa, Store, Trophy } from "lucide-react";
import StanRoom from "@/components/stan-world/StanRoom";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import type { TranslationKey } from "@/lib/i18n/en";

type Section = {
  id: "wardrobe" | "room" | "achievements" | "shop";
  titleKey: TranslationKey;
  /** Shown when an unbuilt section is picked. */
  bodyKey?: TranslationKey;
  /** The line under the name of a section that opens. */
  noteKey?: TranslationKey;
  icon: typeof Shirt;
  /** Where it opens. Without one the section isn't built yet and is marked Coming Soon. */
  href?: string;
};

const SECTIONS: Section[] = [
  { id: "wardrobe", titleKey: "stanWorld.wardrobe", noteKey: "stanWorld.wardrobeNote", icon: Shirt, href: "/standup/stan/wardrobe" },
  { id: "room", titleKey: "stanWorld.room", bodyKey: "stanWorld.roomBody", icon: Sofa },
  // Achievements already exist: this goes to them rather than showing a second copy.
  { id: "achievements", titleKey: "profile.achievementsTitle", noteKey: "stanWorld.inProfile", icon: Trophy, href: "/standup/profile#achievements" },
  { id: "shop", titleKey: "stanWorld.shop", bodyKey: "stanWorld.shopBody", icon: Store },
];

export default function StanWorldPage() {
  const { t } = useLanguage();
  const [picked, setPicked] = useState<Section["id"] | null>(null);
  const soon = SECTIONS.find((s) => s.id === picked);

  return (
    <div className="card card-highlight card-swap-fade stan-world">
      <Link href="/standup/dashboard" className="stan-world-back">
        <ArrowLeft size={16} aria-hidden="true" />
        {t("stanWorld.back")}
      </Link>
      <h1 className="mt-3 text-3xl font-bold">{t("stanWorld.title")}</h1>
      <p className="mt-2 text-white/70">{t("stanWorld.subtitle")}</p>

      <StanRoom />

      <nav className="stan-world-sections" aria-label={t("stanWorld.sections")}>
        {SECTIONS.map((s) => {
          const inside = (
            <>
              <s.icon size={22} aria-hidden="true" />
              <span className="stan-world-section-text">
                <span className="stan-world-section-title">{t(s.titleKey)}</span>
                {s.href ? (
                  <span className="stan-world-section-note">{s.noteKey && t(s.noteKey)}</span>
                ) : (
                  <span className="stan-world-soon">{t("stanWorld.comingSoon")}</span>
                )}
              </span>
              {s.href && <ChevronRight size={18} aria-hidden="true" />}
            </>
          );
          return s.href ? (
            <Link key={s.id} href={s.href} className="stan-world-section" data-section={s.id}>
              {inside}
            </Link>
          ) : (
            <button key={s.id} type="button" className="stan-world-section" data-section={s.id} aria-pressed={picked === s.id} onClick={() => setPicked(picked === s.id ? null : s.id)}>
              {inside}
            </button>
          );
        })}
      </nav>

      {/* Always present, so the explanation is announced when it appears. */}
      <div role="status">
        {soon && (
          <p className="stan-world-note">
            <strong>
              {t(soon.titleKey)} · {t("stanWorld.comingSoon")}.
            </strong>{" "}
            {soon.bodyKey && t(soon.bodyKey)}
          </p>
        )}
      </div>
    </div>
  );
}
