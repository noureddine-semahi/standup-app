"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Language } from "@/lib/i18n/LanguageProvider";
import { browserSpeechOutput, type SpeechOutput, type VoiceInfo } from "@/lib/assistant/speechOutput";

// Stan Ding's spoken voice (name hints below are only soft preferences: any voice the device has still works, and the user can pick one): the browser's built-in Speech Synthesis only (no paid voice API, no network
// request, no AI call). Everything that decides *which* voice and *which* language is a pure function so it
// can be unit-tested; the hook wires it to real playback events.

export const VOICE_PREF_KEY = "standup.assistant.voiceEnabled";

export type VoiceLike = { name: string; lang: string; localService?: boolean; default?: boolean };

const MALE_NAMES =
  /\b(male|david|mark|daniel|james|george|alex|fred|guy|ryan|christopher|eric|roger|brian|andrew|davis|tony|jason|thomas|oliver|diego|jorge|pablo|raul|raúl|enrique|carlos|juan|alvaro|álvaro|jaime|miguel|pedro|antonio|alberto|ricardo|arnau|gonzalo|tomás|tomas)\b/i;
const FEMALE_NAMES =
  /\b(female|zira|hazel|susan|samantha|victoria|karen|moira|tessa|fiona|aria|jenny|emma|michelle|monica|mónica|paulina|helena|laura|sabina|elvira|dalia|lucia|lucía|esperanza|ana|sonia|libby|natasha|clara|catherine|heather|kate|serena|amy|joanna|salli|ivy|kendra|kimberly|elena|marisol|isabella|camila|ximena|valentina)\b/i;

/** Picks the friendliest male voice for the language, or null to let the browser use its default for that language. */
export function pickVoice<T extends VoiceLike>(voices: readonly T[], language: Language): T | null {
  const wanted = language === "es" ? ["es-es", "es-mx", "es-us"] : ["en-us", "en-gb", "en-au"];
  let best: T | null = null;
  let bestScore = -Infinity;
  for (const v of voices) {
    const lang = (v.lang || "").toLowerCase().replace("_", "-");
    if (!lang.startsWith(language)) continue;
    let score = 0;
    if (MALE_NAMES.test(v.name)) score += 10;
    if (FEMALE_NAMES.test(v.name)) score -= 10;
    if (/natural|neural|online|premium|enhanced/i.test(v.name)) score += 3; // the more natural-sounding engines
    if (/compact|espeak|novelty/i.test(v.name)) score -= 4;
    const rank = wanted.indexOf(lang);
    if (rank >= 0) score += 3 - rank;
    if (v.localService) score += 1;
    if (score > bestScore) {
      best = v;
      bestScore = score;
    }
  }
  return best;
}

const ES_WORDS = /\b(el|la|los|las|un|una|de|que|y|en|es|se|por|con|para|tu|tus|mi|mis|abr[ií]|abrí|hecho|objetivo|objetivos|tarea|tareas|ma[ñn]ana|hoy|listo|no|puedo|hay)\b/gi;
const EN_WORDS = /\b(the|and|to|of|is|are|you|your|my|for|with|that|this|it|goal|goals|task|tasks|tomorrow|today|done|opened|added|can|could|not|there)\b/gi;

/** The language a reply is actually written in (the model can answer in the language the user wrote), defaulting to the UI language. */
export function detectReplyLanguage(text: string, fallback: Language): Language {
  if (/[¿¡ñáéíóúü]/i.test(text)) return "es";
  const es = (text.match(ES_WORDS) ?? []).length;
  const en = (text.match(EN_WORDS) ?? []).length;
  if (es - en >= 2) return "es";
  if (en - es >= 2) return "en";
  return fallback;
}

/** Strips things that read badly aloud (emoji, markdown marks). */
export function speakableText(text: string): string {
  return text
    .replace(/\s*[›»→]\s*/g, ", ") // "Finances › Planner" reads as a short pause
    .replace(/[*_`#>]+/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Settings the user can change in Voice Settings. `voiceId` null = automatic (best voice for the reply's language). */
export type VoiceSettings = { voiceId: string | null; pitch: number; rate: number; volume: number };

// A slightly higher pitch and a touch more pace than the engine default reads as younger and friendlier on
// every browser voice, without relying on any particular voice name.
export const DEFAULT_VOICE_SETTINGS: VoiceSettings = { voiceId: null, pitch: 1.1, rate: 1.05, volume: 1 };
export const VOICE_LIMITS = { pitch: [0.6, 1.6], rate: [0.7, 1.4], volume: [0, 1] } as const;
export const VOICE_SETTINGS_KEY = "standup.assistant.voiceSettings";

const clamp = (n: unknown, [lo, hi]: readonly [number, number], fallback: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;

/** Validates whatever was stored, so a corrupt or old value can never break speech. */
export function sanitizeVoiceSettings(raw: unknown): VoiceSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    voiceId: typeof o.voiceId === "string" && o.voiceId ? o.voiceId : null,
    pitch: clamp(o.pitch, VOICE_LIMITS.pitch, DEFAULT_VOICE_SETTINGS.pitch),
    rate: clamp(o.rate, VOICE_LIMITS.rate, DEFAULT_VOICE_SETTINGS.rate),
    volume: clamp(o.volume, VOICE_LIMITS.volume, DEFAULT_VOICE_SETTINGS.volume),
  };
}

function readSettings(): VoiceSettings {
  try {
    const raw = window.localStorage.getItem(VOICE_SETTINGS_KEY);
    return sanitizeVoiceSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

function readAutoSpeak(): boolean {
  try {
    return window.localStorage.getItem(VOICE_PREF_KEY) !== "0"; // on unless the user turned it off
  } catch {
    return true;
  }
}

/** The user's chosen voice if it can speak this language, otherwise the best automatic pick. */
export function resolveVoice(voices: readonly VoiceInfo[], lang: Language, voiceId: string | null): VoiceInfo | null {
  if (voiceId) {
    const chosen = voices.find((v) => v.id === voiceId);
    if (chosen && chosen.lang.toLowerCase().replace("_", "-").startsWith(lang)) return chosen;
  }
  return pickVoice(voices, lang);
}

/**
 * Spoken replies for the Assistant, through a swappable `SpeechOutput`.
 * - `announce(text)` remembers the text as the latest response and speaks it if automatic voice is on
 *   (and the microphone is not listening).
 * - `replay()` / `preview()` speak on request even with automatic voice off.
 * - `speaking` mirrors real playback events (start / end / error); `active` is also true between queueing
 *   and the first sound, so the conversation never starts listening on top of Stan's own voice.
 * - Unmounting (the Assistant being dismissed) cancels any speech.
 */
export function useStanVoice(language: Language, isListening: () => boolean = () => false, output: SpeechOutput = browserSpeechOutput) {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabledState] = useState(true);
  const [settings, setSettingsState] = useState<VoiceSettings>(DEFAULT_VOICE_SETTINGS);
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [queued, setQueued] = useState(false);
  const [hasLatest, setHasLatest] = useState(false);
  const latest = useRef<string | null>(null);
  const current = useRef(0); // id of the utterance allowed to change state
  const enabledRef = useRef(true);
  const settingsRef = useRef(DEFAULT_VOICE_SETTINGS);
  const langRef = useRef(language);
  langRef.current = language;
  const listeningRef = useRef(isListening);
  listeningRef.current = isListening;
  const outRef = useRef(output);
  outRef.current = output;

  useEffect(() => {
    const out = outRef.current;
    if (!out.isSupported()) return;
    setSupported(true);
    const pref = readAutoSpeak();
    enabledRef.current = pref;
    setEnabledState(pref);
    const saved = readSettings();
    settingsRef.current = saved;
    setSettingsState(saved);
    const refresh = () => setVoices(out.listVoices());
    refresh();
    const off = out.onVoicesChanged(refresh);
    return () => {
      off();
      current.current++; // ignore the cancel events fired below
      out.cancel();
    };
  }, []);

  const stop = useCallback(() => {
    current.current++;
    setSpeaking(false);
    setQueued(false);
    outRef.current.cancel();
  }, []);

  const speakNow = useCallback((text: string) => {
    const out = outRef.current;
    const clean = speakableText(text);
    if (!out.isSupported() || !clean) return;
    const id = ++current.current;
    const lang = detectReplyLanguage(clean, langRef.current);
    const s = settingsRef.current;
    const voice = resolveVoice(out.listVoices(), lang, s.voiceId);
    setQueued(true);
    out.speak(
      clean,
      { lang: voice?.lang ?? (lang === "es" ? "es-ES" : "en-US"), voiceId: voice?.id ?? null, pitch: s.pitch, rate: s.rate, volume: s.volume },
      {
        onStart: () => {
          if (current.current === id) setSpeaking(true);
        },
        onEnd: () => {
          if (current.current === id) {
            setSpeaking(false);
            setQueued(false);
          }
        },
        // e.g. "not-allowed" before any user interaction: stay text-only, replay still works
        onError: () => {
          if (current.current === id) {
            setSpeaking(false);
            setQueued(false);
          }
        },
      }
    );
  }, []);

  const announce = useCallback(
    (text: string) => {
      const clean = speakableText(text);
      if (!clean) return;
      latest.current = clean;
      setHasLatest(true);
      if (enabledRef.current && !listeningRef.current()) speakNow(clean);
    },
    [speakNow]
  );

  const replay = useCallback(() => {
    if (latest.current && !listeningRef.current()) speakNow(latest.current);
  }, [speakNow]);

  const setEnabled = useCallback(
    (on: boolean) => {
      enabledRef.current = on;
      setEnabledState(on);
      try {
        window.localStorage.setItem(VOICE_PREF_KEY, on ? "1" : "0");
      } catch {
        // storage unavailable: the choice just lasts for this visit
      }
      if (!on) stop();
    },
    [stop]
  );

  const updateSettings = useCallback((patch: Partial<VoiceSettings>) => {
    const next = sanitizeVoiceSettings({ ...settingsRef.current, ...patch });
    settingsRef.current = next;
    setSettingsState(next);
    try {
      window.localStorage.setItem(VOICE_SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable: lasts for this visit
    }
  }, []);

  const resetSettings = useCallback(() => updateSettings(DEFAULT_VOICE_SETTINGS), [updateSettings]);

  /** Speaks a sample in the current settings, whether or not automatic voice is on. */
  const preview = useCallback((text: string) => speakNow(text), [speakNow]);

  return {
    supported,
    enabled,
    speaking,
    active: speaking || queued,
    hasLatest,
    settings,
    voices,
    announce,
    replay,
    preview,
    stop,
    setEnabled,
    updateSettings,
    resetSettings,
  };
}
