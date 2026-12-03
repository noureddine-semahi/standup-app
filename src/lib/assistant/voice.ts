"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Language } from "@/lib/i18n/LanguageProvider";
import { assignVoices, CHARACTER_VOICES, CHARACTER_PREF_KEY, DEFAULT_CHARACTER_ID, PREVIEW_SENTENCE, getCharacter } from "@/lib/assistant/characterVoices";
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

function readCharacter(): string {
  try {
    return getCharacter(window.localStorage.getItem(CHARACTER_PREF_KEY)).id;
  } catch {
    return DEFAULT_CHARACTER_ID;
  }
}

function readAutoSpeak(): boolean {
  try {
    return window.localStorage.getItem(VOICE_PREF_KEY) !== "0"; // on unless the user turned it off
  } catch {
    return true;
  }
}

/**
 * Spoken replies for the Assistant, through a swappable `SpeechOutput`, in the selected character voice.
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
  const [characterId, setCharacterId] = useState(DEFAULT_CHARACTER_ID);
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [queued, setQueued] = useState(false);
  const [hasLatest, setHasLatest] = useState(false);
  const latest = useRef<string | null>(null);
  const current = useRef(0); // id of the utterance allowed to change state
  const enabledRef = useRef(true);
  const characterRef = useRef(DEFAULT_CHARACTER_ID);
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
    const saved = readCharacter();
    characterRef.current = saved;
    setCharacterId(saved);
    const refresh = () => setVoices(out.listVoices());
    refresh();
    const off = out.onVoicesChanged(refresh);
    return () => {
      off();
      current.current++; // ignore the cancel events fired below
      out.cancel();
    };
  }, []);

  // What every character would sound like in the UI language on this device (drives the gallery).
  const assignments = useMemo(() => assignVoices(CHARACTER_VOICES, voices, language), [voices, language]);

  const stop = useCallback(() => {
    current.current++;
    setSpeaking(false);
    setQueued(false);
    outRef.current.cancel();
  }, []);

  const speakNow = useCallback((text: string, asCharacter?: string) => {
    const out = outRef.current;
    const clean = speakableText(text);
    if (!out.isSupported() || !clean) return;
    const id = ++current.current;
    const lang = detectReplyLanguage(clean, langRef.current);
    // Resolved per reply language, so a Spanish reply uses the character's Spanish voice.
    const a = assignVoices(CHARACTER_VOICES, out.listVoices(), lang).find((x) => x.character.id === getCharacter(asCharacter ?? characterRef.current).id);
    const voice = a?.voice ?? null;
    setQueued(true);
    const finish = () => {
      if (current.current === id) {
        setSpeaking(false);
        setQueued(false);
      }
    };
    out.speak(
      clean,
      { lang: voice?.lang ?? (lang === "es" ? "es-ES" : "en-US"), voiceId: voice?.id ?? null, pitch: a?.pitch ?? 1, rate: a?.rate ?? 1, volume: 1 },
      {
        onStart: () => {
          if (current.current === id) setSpeaking(true);
        },
        onEnd: finish,
        onError: finish, // e.g. "not-allowed" before any user interaction: stay text-only, replay still works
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

  /** Chooses the character voice used for every spoken response and the introduction. Remembered on this device. */
  const selectCharacter = useCallback((id: string) => {
    const next = getCharacter(id).id;
    characterRef.current = next;
    setCharacterId(next);
    try {
      window.localStorage.setItem(CHARACTER_PREF_KEY, next);
    } catch {
      // storage unavailable: lasts for this visit
    }
  }, []);

  /** Plays the standard preview sentence in a character's voice, selected or not, whether or not automatic voice is on. */
  const preview = useCallback((id: string) => speakNow(PREVIEW_SENTENCE[langRef.current], id), [speakNow]);

  return {
    supported,
    enabled,
    speaking,
    active: speaking || queued,
    hasLatest,
    characterId,
    characters: assignments,
    voices,
    announce,
    replay,
    preview,
    stop,
    setEnabled,
    selectCharacter,
  };
}
