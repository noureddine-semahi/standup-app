"use client";

import { ArrowLeft, Play, Check, Zap, Glasses, Moon, Mountain, Gamepad2, Rocket, Crown, Heart, Bolt, Bot, Waves, Laugh, Smile, Cpu } from "lucide-react";
import type { ComponentType } from "react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import type { IconName } from "@/lib/assistant/characterVoices";
import type { useStanVoice } from "@/lib/assistant/voice";

type Voice = ReturnType<typeof useStanVoice>;

const ICONS: Record<IconName, ComponentType<{ size?: number }>> = {
  zap: Zap, glasses: Glasses, moon: Moon, mountain: Mountain, gamepad: Gamepad2, rocket: Rocket, crown: Crown, heart: Heart, bolt: Bolt, bot: Bot, waves: Waves, laugh: Laugh, smile: Smile, cpu: Cpu,
};

/** Voice Settings: the character voice gallery (preview, select) plus the automatic-speech preference. */
export default function VoiceSettingsPanel({ voice, onBack }: { voice: Voice; onBack: () => void }) {
  const { t, language } = useLanguage();

  return (
    <div className="assistant-orb-vs" data-testid="voice-settings">
      <div className="vs-head">
        <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={onBack} aria-label={t("assistant.voiceSettings.back")} title={t("assistant.voiceSettings.back")}>
          <ArrowLeft size={15} />
        </button>
        <h2>{t("assistant.voiceLibrary.title")}</h2>
      </div>

      {voice.voices.length === 0 && <p className="vs-note">{t("assistant.voiceSettings.noVoices")}</p>}

      <label className="vs-check">
        <input type="checkbox" checked={voice.enabled} onChange={(e) => voice.setEnabled(e.target.checked)} data-testid="vs-auto" />
        <span>{t("assistant.voiceSettings.autoSpeak")}</span>
      </label>

      <ul className="vs-cards" aria-label={t("assistant.voiceLibrary.title")}>
        {voice.characters.map((a) => {
          const c = a.character;
          const Icon = ICONS[c.icon] ?? Smile;
          const selected = voice.characterId === c.id;
          const badge =
            a.fidelity === "distinct"
              ? t("assistant.voiceLibrary.distinct")
              : a.fidelity === "variation"
                ? t("assistant.voiceLibrary.variation", { name: a.sharesWith?.name ?? "" })
                : t("assistant.voiceLibrary.fallback");
          return (
            <li key={c.id} className="vs-card" data-selected={selected} data-fidelity={a.fidelity} data-testid={`voice-card-${c.id}`}>
              <span className="vs-card-icon" aria-hidden="true">
                <Icon size={16} />
              </span>
              <span className="vs-card-text">
                <strong>{c.name}</strong>
                <span className="vs-card-desc">{c.description[language]}</span>
                <span className="vs-card-badge" title={a.voice ? a.voice.name : undefined}>
                  {badge}
                </span>
              </span>
              <span className="vs-card-actions">
                <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={() => voice.preview(c.id)} disabled={!voice.supported} aria-label={t("assistant.voiceLibrary.preview", { name: c.name })} title={t("assistant.voiceLibrary.preview", { name: c.name })} data-testid={`voice-preview-${c.id}`}>
                  <Play size={13} />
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
    </div>
  );
}
