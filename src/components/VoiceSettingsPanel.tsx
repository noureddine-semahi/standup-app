"use client";

import { useState, type ComponentType } from "react";
import { ArrowLeft, Play, Square, Check, Zap, Glasses, Moon, Mountain, Gamepad2, Rocket, Crown, Heart, Bolt, Bot, Waves, Laugh, Smile, Cpu } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { ACCENTS, accentOf, voiceTier, shortVoiceName, type IconName } from "@/lib/assistant/characterVoices";
import type { VoiceInfo } from "@/lib/assistant/speechOutput";
import type { useStanVoice } from "@/lib/assistant/voice";

type Voice = ReturnType<typeof useStanVoice>;

const ICONS: Record<IconName, ComponentType<{ size?: number }>> = {
  zap: Zap, glasses: Glasses, moon: Moon, mountain: Mountain, gamepad: Gamepad2, rocket: Rocket, crown: Crown, heart: Heart, bolt: Bolt, bot: Bot, waves: Waves, laugh: Laugh, smile: Smile, cpu: Cpu,
};
const LANGUAGE_NAMES = { en: { en: "English", es: "Inglés" }, es: { en: "Spanish", es: "Español" } } as const;
const norm = (l: string) => l.toLowerCase().replace("_", "-");

/** Voice Settings: character voice gallery and accent browser (both preview with the same sentence), plus the automatic-speech preference. */
export default function VoiceSettingsPanel({ voice, onBack }: { voice: Voice; onBack: () => void }) {
  const { t, language } = useLanguage();
  const [tab, setTab] = useState<"characters" | "accents">("characters");

  // Some platforms (Android) give several voices the same name; then the id is what tells them apart.
  const nameCount = new Map<string, number>();
  for (const v of voice.voices) nameCount.set(v.name, (nameCount.get(v.name) ?? 0) + 1);
  const labelFor = (v: VoiceInfo) => ((nameCount.get(v.name) ?? 0) > 1 ? `${shortVoiceName(v.name)} (${v.id})` : shortVoiceName(v.name));

  const tierLabel = (v: VoiceInfo) => {
    const tier = voiceTier(v);
    return tier === "neural" ? t("assistant.voiceLibrary.tierNeural") : tier === "compact" ? t("assistant.voiceLibrary.tierCompact") : t("assistant.voiceLibrary.tierStandard");
  };

  const characters = (
    <ul className="vs-cards" aria-label={t("assistant.voiceLibrary.tabCharacters")}>
      {voice.characters.map((a) => {
        const c = a.character;
        const Icon = ICONS[c.icon] ?? Smile;
        const selected = !voice.deviceVoiceId && voice.characterId === c.id;
        const playing = voice.playing === `char:${c.id}`;
        const info = a.voice ? accentOf(a.voice.lang, language) : null;
        const where = a.voice ? [LANGUAGE_NAMES[language][language], info?.accent ?? a.voice.lang].join(" · ") : t("assistant.voiceLibrary.noVoice");
        const badge =
          a.fidelity === "distinct"
            ? t("assistant.voiceLibrary.distinct")
            : a.fidelity === "variation"
              ? t("assistant.voiceLibrary.variation", { name: a.sharesWith?.name ?? "" })
              : t("assistant.voiceLibrary.fallback");
        const previewLabel = playing ? t("assistant.voiceLibrary.stopPreview", { name: c.name }) : t("assistant.voiceLibrary.preview", { name: c.name });
        return (
          <li key={c.id} className="vs-card" data-selected={selected} data-fidelity={a.fidelity} data-quality={a.quality} data-testid={`voice-card-${c.id}`}>
            <span className="vs-card-icon" aria-hidden="true">
              <Icon size={16} />
            </span>
            <span className="vs-card-text">
              <strong>
                {c.name}
                {a.quality === "experimental" && <em className="vs-chip vs-chip--exp">{t("assistant.voiceLibrary.experimental")}</em>}
              </strong>
              <span className="vs-card-desc">{c.description[language]}</span>
              <span className="vs-card-meta">{where}</span>
              {a.voice && (
                <span className="vs-card-meta" data-testid={`voice-engine-${c.id}`} title={a.voice.name}>
                  {t("assistant.voiceLibrary.engine", { name: labelFor(a.voice) })} · {tierLabel(a.voice)}
                </span>
              )}
              <span className="vs-card-badge">{badge}</span>
            </span>
            <span className="vs-card-actions">
              <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={() => voice.preview(c.id)} disabled={!voice.supported} aria-label={previewLabel} title={previewLabel} data-testid={`voice-preview-${c.id}`}>
                {playing ? <Square size={12} /> : <Play size={13} />}
              </button>
              <button type="button" className="vs-select" onClick={() => voice.selectCharacter(c.id)} aria-pressed={selected} aria-label={selected ? t("assistant.voiceLibrary.selectedName", { name: c.name }) : t("assistant.voiceLibrary.selectName", { name: c.name })} data-testid={`voice-select-${c.id}`}>
                {selected ? (
                  <>
                    <Check size={12} /> {t("assistant.voiceLibrary.selected")}
                  </>
                ) : (
                  t("assistant.voiceLibrary.select")
                )}
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );

  const accentTags = ACCENTS[language];
  const mine = voice.voices.filter((v) => norm(v.lang).startsWith(language));
  const other = mine.filter((v) => !accentTags.includes(norm(v.lang)));
  const groups = [...accentTags.map((tag) => ({ tag, list: mine.filter((v) => norm(v.lang) === tag) })), ...(other.length ? [{ tag: "other", list: other }] : [])];
  const accents = (
    <div className="vs-accents" data-testid="accent-list">
      <p className="vs-note vs-note--info">{t("assistant.voiceLibrary.accentsNote")}</p>
      {groups.map(({ tag, list }) => {
        const label = tag === "other" ? t("assistant.voiceLibrary.otherAccents") : accentOf(tag, language).accent ?? tag;
        return (
          <section key={tag} className="vs-accent" data-available={list.length > 0} data-testid={`accent-${tag}`}>
            <h3>
              {label}
              <span className="vs-chip">{list.length > 0 ? t("assistant.voiceLibrary.available") : t("assistant.voiceLibrary.accentUnavailable")}</span>
            </h3>
            {list.map((v) => {
              const playing = voice.playing === `dev:${v.id}`;
              const selected = voice.deviceVoiceId === v.id;
              const label2 = playing ? t("assistant.voiceLibrary.stopPreview", { name: v.name }) : t("assistant.voiceLibrary.preview", { name: v.name });
              return (
                <div key={v.id} className="vs-card vs-card--device" data-selected={selected} data-testid={`device-voice-${v.id}`}>
                  <span className="vs-card-text">
                    <strong title={v.name}>{labelFor(v)}</strong>
                    <span className="vs-card-meta">
                      {v.lang} · {tierLabel(v)}
                    </span>
                  </span>
                  <span className="vs-card-actions">
                    <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={() => voice.previewDevice(v.id)} aria-label={label2} title={label2} data-testid={`device-preview-${v.id}`}>
                      {playing ? <Square size={12} /> : <Play size={13} />}
                    </button>
                    <button type="button" className="vs-select" onClick={() => voice.selectDeviceVoice(v.id)} aria-pressed={selected} aria-label={t("assistant.voiceLibrary.selectName", { name: v.name })} data-testid={`device-select-${v.id}`}>
                      {selected ? (
                        <>
                          <Check size={12} /> {t("assistant.voiceLibrary.selected")}
                        </>
                      ) : (
                        t("assistant.voiceLibrary.select")
                      )}
                    </button>
                  </span>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );

  return (
    <div className="assistant-orb-vs" data-testid="voice-settings">
      <div className="vs-head">
        <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={onBack} aria-label={t("assistant.voiceSettings.back")} title={t("assistant.voiceSettings.back")}>
          <ArrowLeft size={15} />
        </button>
        <h2>{t("assistant.voiceLibrary.title")}</h2>
      </div>

      {/* No box of its own on large screens; on phones it is the one area that scrolls, under the fixed Back row. */}
      <div className="vs-body" data-testid="vs-body">
        {voice.voices.length === 0 && <p className="vs-note">{t("assistant.voiceSettings.noVoices")}</p>}

        <div className="vs-toolbar">
          <label className="vs-check">
            <input type="checkbox" checked={voice.enabled} onChange={(e) => voice.setEnabled(e.target.checked)} data-testid="vs-auto" />
            <span>{t("assistant.voiceSettings.autoSpeak")}</span>
          </label>
          <button type="button" className="vs-stop" onClick={voice.stop} disabled={!voice.active} aria-label={t("assistant.voiceLibrary.stop")} title={t("assistant.voiceLibrary.stop")} data-testid="vs-stop">
            <Square size={12} /> {t("assistant.voiceLibrary.stop")}
          </button>
        </div>

        <div className="vs-tabs" role="tablist">
          {(["characters", "accents"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className="vs-tab" data-active={tab === k} onClick={() => setTab(k)} data-testid={`vs-tab-${k}`}>
              {t(k === "characters" ? "assistant.voiceLibrary.tabCharacters" : "assistant.voiceLibrary.tabAccents")}
            </button>
          ))}
        </div>

        {tab === "characters" ? characters : accents}
      </div>

      {voice.lastPlayback && (
        <p className="vs-lastplayed" data-testid="voice-last-played" data-source={voice.lastPlayback.source}>
          {voice.lastPlayback.actual
            ? t("assistant.voiceLibrary.lastPlayed", { name: labelFor(voice.lastPlayback.actual), lang: voice.lastPlayback.actual.lang })
            : t("assistant.voiceLibrary.lastPlayedDefault")}
        </p>
      )}
    </div>
  );
}
