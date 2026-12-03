"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Language } from "@/lib/i18n/LanguageProvider";

// Stan Ding's spoken voice: the browser's built-in Speech Synthesis only (no paid voice API, no network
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
    if (/natural|neural|online/i.test(v.name)) score += 3; // the more natural-sounding engines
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

function synth(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  return "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance !== "undefined" ? window.speechSynthesis : null;
}

function readPref(): boolean {
  try {
    return window.localStorage.getItem(VOICE_PREF_KEY) !== "0"; // on unless the user turned it off
  } catch {
    return true;
  }
}

/**
 * Spoken replies for the Assistant.
 * - `announce(text)` remembers the text as the latest response and speaks it if automatic voice is on
 *   (and the microphone is not listening).
 * - `replay()` speaks the latest text again whenever asked, even with automatic voice off.
 * - `speaking` mirrors real playback events (onstart / onend / onerror) -- it is never simulated.
 * - Unmounting (the Assistant being dismissed) cancels any speech.
 */
export function useStanVoice(language: Language, isListening: () => boolean = () => false) {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabledState] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [hasLatest, setHasLatest] = useState(false);
  const latest = useRef<string | null>(null);
  const current = useRef(0); // id of the utterance allowed to change `speaking`
  const enabledRef = useRef(true);
  const langRef = useRef(language);
  langRef.current = language;
  const listeningRef = useRef(isListening);
  listeningRef.current = isListening;

  useEffect(() => {
    const s = synth();
    if (!s) return;
    setSupported(true);
    const pref = readPref();
    enabledRef.current = pref;
    setEnabledState(pref);
    return () => {
      current.current++; // ignore the cancel events fired below
      s.cancel();
    };
  }, []);

  const stop = useCallback(() => {
    const s = synth();
    current.current++;
    setSpeaking(false);
    s?.cancel();
  }, []);

  const speakNow = useCallback((text: string) => {
    const s = synth();
    const clean = speakableText(text);
    if (!s || !clean) return;
    const id = ++current.current;
    s.cancel(); // never overlap
    const lang = detectReplyLanguage(clean, langRef.current);
    const u = new SpeechSynthesisUtterance(clean);
    const voice = pickVoice(s.getVoices(), lang);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = lang === "es" ? "es-ES" : "en-US";
    }
    u.rate = 1;
    u.pitch = 0.95;
    u.onstart = () => {
      if (current.current === id) setSpeaking(true);
    };
    const finished = () => {
      if (current.current === id) setSpeaking(false);
    };
    u.onend = finished;
    u.onerror = finished; // e.g. "not-allowed" before any user interaction: stay text-only, replay still works
    s.speak(u);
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

  return { supported, enabled, speaking, hasLatest, announce, replay, stop, setEnabled };
}
