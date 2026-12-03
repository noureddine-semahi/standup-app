"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Language } from "@/lib/i18n/LanguageProvider";
import { assignVoices, CHARACTER_VOICES, CHARACTER_PREF_KEY, DEFAULT_CHARACTER_ID, PREVIEW_SENTENCE, getCharacter, accentOf, type VoiceAssignment } from "@/lib/assistant/characterVoices";
import { wordAt, type WordEvent } from "@/lib/assistant/lipsync";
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

export const DEVICE_VOICE_KEY = "standup.assistant.deviceVoice";
/** How long to wait for a late-loading voice list before speaking with whatever the engine has. */
export const VOICES_WAIT_MS = 1500;

/** What actually played last, so the UI never claims one voice while another is heard. */
export type LastPlayback = {
  characterId: string | null; // null when a specific device voice was chosen directly
  requested: string | null; // the voice we asked the engine for (null = none could be matched)
  actual: VoiceInfo | null; // the voice the engine was really given (null = the engine's own default)
  source: "character" | "device-voice" | "engine-default";
};

/** Small pronunciation fixes the browser engines get wrong or read awkwardly. */
export function naturalizeText(text: string, lang: Language): string {
  return text
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\bStandUp\b/g, "Stand Up")
    .replace(/\be\.g\./gi, lang === "es" ? "por ejemplo" : "for example")
    .replace(/\bi\.e\./gi, lang === "es" ? "es decir" : "that is")
    .replace(/\s*&\s*/g, lang === "es" ? " y " : " and ")
    .replace(/(\d)\s*%/g, lang === "es" ? "$1 por ciento" : "$1 percent")
    .replace(/\s+[-–—]\s+/g, ", ")
    .replace(/…/g, ".")
    .replace(/\s+/g, " ")
    .trim();
}

export type SpeechPart = { text: string; pauseAfter: number; pitch: number; rate: number };

/**
 * Splits a reply into sentences so the engine gets natural phrase-sized pieces with a short breath between them,
 * instead of one long run. Questions lift slightly, exclamations speed up slightly (the engine has no SSML).
 */
export function splitForSpeech(text: string): SpeechPart[] {
  const raw = text.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
  // Join fragments too short to stand alone ("Stan Ding.", "Hi.") onto the next sentence.
  const merged: string[] = [];
  for (const piece of raw) {
    const last = merged[merged.length - 1];
    if (last !== undefined && last.length < 14) merged[merged.length - 1] = `${last} ${piece}`;
    else merged.push(piece);
  }
  return merged.map((t, i) => ({
    text: t,
    pauseAfter: i === merged.length - 1 ? 0 : /[?!]$/.test(t) ? 280 : 220,
    pitch: /\?$/.test(t) ? 0.04 : /!$/.test(t) ? 0.02 : 0,
    rate: /!$/.test(t) ? 0.03 : 0,
  }));
}

const clampTo = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function readDeviceVoice(): string | null {
  try {
    return window.localStorage.getItem(DEVICE_VOICE_KEY) || null;
  } catch {
    return null;
  }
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
  const [deviceVoiceId, setDeviceVoiceId] = useState<string | null>(null);
  const deviceRef = useRef<string | null>(null);
  const [lastPlayback, setLastPlayback] = useState<LastPlayback | null>(null);
  const [wordEvent, setWordEvent] = useState<WordEvent | null>(null);
  const wordCount = useRef(0);
  const [playing, setPlaying] = useState<string | null>(null); // which preview is playing, for the gallery's play/stop toggle
  const pauseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Voice consistency: once a character has a voice for a language it keeps it for the whole session, even if the
  // browser finishes loading more voices part-way through a conversation.
  const assignCache = useRef(new Map<string, VoiceAssignment[]>());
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
    const dev = readDeviceVoice();
    deviceRef.current = dev;
    setDeviceVoiceId(dev);
    const refresh = () => setVoices(out.listVoices());
    refresh();
    const off = out.onVoicesChanged(refresh);
    return () => {
      off();
      if (pauseTimer.current) clearTimeout(pauseTimer.current);
      current.current++; // ignore the cancel events fired below
      out.cancel();
    };
  }, []);

  // What every character would sound like in the UI language on this device (drives the gallery).
  const assignments = useMemo(() => assignVoices(CHARACTER_VOICES, voices, language), [voices, language]);

  const playingRef = useRef<string | null>(null);
  playingRef.current = playing;

  const stop = useCallback(() => {
    current.current++;
    if (pauseTimer.current) clearTimeout(pauseTimer.current);
    setSpeaking(false);
    setQueued(false);
    setPlaying(null);
    setWordEvent(null);
    outRef.current.cancel();
  }, []);

  const speakNow = useCallback((text: string, opts: { characterId?: string; deviceVoiceId?: string | null; tag?: string } = {}) => {
    const out = outRef.current;
    const clean = speakableText(text);
    if (!out.isSupported() || !clean) return;
    if (pauseTimer.current) clearTimeout(pauseTimer.current);
    const id = ++current.current;
    const go = () => {
    if (current.current !== id) return; // stopped or superseded while waiting for voices
    const lang = detectReplyLanguage(clean, langRef.current);
    const devices = out.listVoices();

    // An explicitly chosen device voice (from the accent list) wins when it can speak this reply's language.
    const deviceId = opts.characterId ? null : opts.deviceVoiceId !== undefined ? opts.deviceVoiceId : deviceRef.current;
    const device = deviceId ? devices.find((v) => v.id === deviceId) : undefined;
    let voice: VoiceInfo | null = null;
    let pitch = 1;
    let rate = 1;
    let natural = true;
    let viaDevice = false;
    let characterUsed: string | null = null;
    if (device && accentOf(device.lang, lang).language === lang) {
      voice = device;
      viaDevice = true;
    } else {
      const wanted = getCharacter(opts.characterId ?? characterRef.current).id;
      characterUsed = wanted;
      let list = assignCache.current.get(lang);
      let a = list?.find((x) => x.character.id === wanted);
      if (!a || !a.voice || !devices.some((v) => v.id === a!.voice!.id)) {
        list = assignVoices(CHARACTER_VOICES, devices, lang);
        assignCache.current.set(lang, list);
        a = list.find((x) => x.character.id === wanted);
      }
      voice = a?.voice ?? null;
      pitch = a?.pitch ?? 1;
      rate = a?.rate ?? 1;
      natural = a?.delivery === "natural";
    }

    // Natural delivery: pronunciation fixes + sentence-by-sentence pacing. Approved voices keep their original single-utterance delivery.
    const parts: SpeechPart[] = natural ? splitForSpeech(naturalizeText(clean, lang)) : [{ text: clean, pauseAfter: 0, pitch: 0, rate: 0 }];
    if (parts.length === 0) return;
    setQueued(true);
    if (opts.tag) setPlaying(opts.tag);
    const finish = () => {
      if (current.current === id) {
        setSpeaking(false);
        setQueued(false);
        setPlaying(null);
        setWordEvent(null);
      }
    };
    const playPart = (i: number) => {
      if (current.current !== id) return;
      const part = parts[i];
      const result = out.speak(
        part.text,
        { lang: voice?.lang ?? (lang === "es" ? "es-ES" : "en-US"), voiceId: voice?.id ?? null, pitch: clampTo(pitch + part.pitch, 0.5, 2), rate: clampTo(rate + part.rate, 0.5, 2), volume: 1 },
        {
          onStart: () => {
            if (current.current === id) setSpeaking(true);
          },
          onEnd: () => {
            if (current.current !== id) return;
            if (i + 1 < parts.length) pauseTimer.current = setTimeout(() => playPart(i + 1), part.pauseAfter); // a breath between sentences; still "speaking"
            else finish();
          },
          onError: finish, // e.g. "not-allowed" before any user interaction: stay text-only, replay still works
          onBoundary: (e) => {
            if (current.current !== id) return;
            const word = wordAt(part.text, e.charIndex, e.charLength);
            if (word) setWordEvent({ n: ++wordCount.current, word });
          },
        }
      );
      if (i === 0) {
        setLastPlayback({ characterId: characterUsed, requested: voice?.name ?? null, actual: result.voice, source: result.voice === null ? "engine-default" : viaDevice ? "device-voice" : "character" });
      }
    };
    playPart(0);
    };
    // Some browsers (Chrome on Android) fill the voice list a moment after load. Speaking before then would
    // silently use the engine's default voice, so wait for the list (briefly) instead.
    if (out.listVoices().length === 0) {
      setQueued(true);
      void out.whenVoicesReady(VOICES_WAIT_MS).then(go);
    } else {
      go();
    }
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
    deviceRef.current = null; // choosing a character replaces a directly chosen device voice
    setDeviceVoiceId(null);
    try {
      window.localStorage.removeItem(DEVICE_VOICE_KEY);
      window.localStorage.setItem(CHARACTER_PREF_KEY, next);
    } catch {
      // storage unavailable: lasts for this visit
    }
  }, []);

  /** Plays the standard preview sentence in a character's voice, selected or not, whether or not automatic voice is on. */
  const preview = useCallback(
    (id: string) => {
      if (playingRef.current === `char:${id}`) return stop(); // tapping the playing preview stops it
      speakNow(PREVIEW_SENTENCE[langRef.current], { characterId: id, tag: `char:${id}` });
    },
    [speakNow, stop]
  );

  /** Chooses one specific device voice (e.g. a particular British or Mexican voice) for all speech in its language. */
  const selectDeviceVoice = useCallback((id: string) => {
    deviceRef.current = id;
    setDeviceVoiceId(id);
    try {
      window.localStorage.setItem(DEVICE_VOICE_KEY, id);
    } catch {
      // storage unavailable: lasts for this visit
    }
  }, []);

  const previewDevice = useCallback(
    (id: string) => {
      if (playingRef.current === `dev:${id}`) return stop();
      speakNow(PREVIEW_SENTENCE[langRef.current], { deviceVoiceId: id, tag: `dev:${id}` });
    },
    [speakNow, stop]
  );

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
    deviceVoiceId,
    selectDeviceVoice,
    previewDevice,
    playing,
    lastPlayback,
    wordEvent,
  };
}
