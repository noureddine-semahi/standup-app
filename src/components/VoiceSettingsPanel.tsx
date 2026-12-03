"use client";

import { ArrowLeft, Play, RotateCcw } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { VOICE_LIMITS, DEFAULT_VOICE_SETTINGS } from "@/lib/assistant/voice";
import type { useStanVoice } from "@/lib/assistant/voice";

type Voice = ReturnType<typeof useStanVoice>;

/** Voice Settings, shown inside the Assistant circle: device voice, pitch, speed, volume, preview, reset, automatic speech. */
export default function VoiceSettingsPanel({ voice, onBack }: { voice: Voice; onBack: () => void }) {
  const { t, language } = useLanguage();
  const { settings, voices } = voice;
  const mine = voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(language));
  const others = voices.filter((v) => !mine.includes(v));
  const label = (v: { name: string; lang: string }) => `${v.name} (${v.lang})`;

  const slider = (key: "pitch" | "rate" | "volume", text: string, step: number) => (
    <label className="vs-row">
      <span>{text}</span>
      <input
        type="range"
        min={VOICE_LIMITS[key][0]}
        max={VOICE_LIMITS[key][1]}
        step={step}
        value={settings[key]}
        onChange={(e) => voice.updateSettings({ [key]: Number(e.target.value) })}
        data-testid={`vs-${key}`}
      />
      <output>{settings[key].toFixed(2)}</output>
    </label>
  );

  return (
    <div className="assistant-orb-vs" data-testid="voice-settings">
      <div className="vs-head">
        <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={onBack} aria-label={t("assistant.voiceSettings.back")} title={t("assistant.voiceSettings.back")}>
          <ArrowLeft size={15} />
        </button>
        <h2>{t("assistant.voiceSettings.title")}</h2>
      </div>

      {voices.length === 0 && <p className="vs-note">{t("assistant.voiceSettings.noVoices")}</p>}

      <label className="vs-row vs-row--stack">
        <span>{t("assistant.voiceSettings.voice")}</span>
        <select value={settings.voiceId ?? ""} onChange={(e) => voice.updateSettings({ voiceId: e.target.value || null })} disabled={voices.length === 0} data-testid="vs-voice">
          <option value="">{t("assistant.voiceSettings.automatic")}</option>
          {mine.length > 0 && (
            <optgroup label={t("assistant.voiceSettings.yourLanguage")}>
              {mine.map((v) => (
                <option key={v.id} value={v.id}>
                  {label(v)}
                </option>
              ))}
            </optgroup>
          )}
          {others.length > 0 && (
            <optgroup label={t("assistant.voiceSettings.otherLanguages")}>
              {others.map((v) => (
                <option key={v.id} value={v.id}>
                  {label(v)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>

      {slider("pitch", t("assistant.voiceSettings.pitch"), 0.05)}
      {slider("rate", t("assistant.voiceSettings.speed"), 0.05)}
      {slider("volume", t("assistant.voiceSettings.volume"), 0.05)}

      <label className="vs-check">
        <input type="checkbox" checked={voice.enabled} onChange={(e) => voice.setEnabled(e.target.checked)} data-testid="vs-auto" />
        <span>{t("assistant.voiceSettings.autoSpeak")}</span>
      </label>

      <div className="vs-actions">
        <button type="button" className="assistant-orb-secondary" onClick={() => voice.preview(t("assistant.voiceSettings.previewText"))} disabled={!voice.supported} data-testid="vs-preview">
          <Play size={13} className="inline-block mr-1" />
          {t("assistant.voiceSettings.preview")}
        </button>
        <button type="button" className="assistant-orb-secondary" onClick={voice.resetSettings} disabled={JSON.stringify(settings) === JSON.stringify(DEFAULT_VOICE_SETTINGS)} data-testid="vs-reset">
          <RotateCcw size={13} className="inline-block mr-1" />
          {t("assistant.voiceSettings.reset")}
        </button>
      </div>
    </div>
  );
}
