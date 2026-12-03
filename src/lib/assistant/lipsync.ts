"use client";

import { useEffect, useRef, useState } from "react";
import type { MouthShape, MouthSource } from "@/components/StanMascot";

// Mouth animation for Stan, tied to the real speech lifecycle.
//
// WHAT THE BROWSER GIVES US: `speechSynthesis` plays audio on its own; the page cannot read its amplitude, so true
// amplitude-based lip-sync is impossible with this engine. What it can give is *word boundary events*
// (SpeechSynthesisUtterance.onboundary) on many local voices. When they arrive we use them: every word starts a
// short mouth sequence chosen from the word's vowels, timed from the real boundary. This is word-timed, not
// phoneme-accurate lip-sync, and the shapes are inferred from spelling. When an engine sends no boundary events
// (several network and mobile voices), the mouth uses a clearly identified APPROXIMATION: a looping open/close
// cycle that runs only while audio is really playing. Neither is presented as accurate lip-sync.

export type Viseme = Exclude<MouthShape, "closed">;
export type WordEvent = { n: number; word: string };

/** The word starting at `charIndex` (uses the engine's length when it gives one). */
export function wordAt(text: string, charIndex: number, charLength?: number): string {
  if (charIndex < 0 || charIndex >= text.length) return "";
  if (charLength && charLength > 0) return text.slice(charIndex, charIndex + charLength);
  const rest = text.slice(charIndex);
  return rest.split(/[\s,.!?;:]/, 1)[0] ?? "";
}

/** Open-mouth shapes for a word, from its vowels in order ("hello" -> small, round). At most three. */
export function visemesForWord(word: string): Viseme[] {
  const seq: Viseme[] = [];
  for (const ch of word.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")) {
    const v: Viseme | null = "a".includes(ch) ? "wide" : "eiy".includes(ch) ? "small" : "ou".includes(ch) ? "round" : null;
    if (v && seq[seq.length - 1] !== v) seq.push(v);
  }
  if (seq.length === 0 && /[a-z0-9]/i.test(word)) seq.push("small"); // consonant-only ("TV", "Mr"): a small opening
  return seq.slice(0, 3);
}

/** How long a word's mouth sequence lasts, from its length (a typical speaking pace, not a measurement). */
export const wordWindowMs = (word: string) => Math.min(520, Math.max(140, word.length * 70));

/**
 * The mouth for the current playback.
 * - `source` is "none" unless audio is really playing, "words" once the engine has sent a word boundary for this
 *   playback, and "approx" while playing without any boundary timing.
 * - `shape` follows boundary events only; it is forced closed the moment playback stops.
 */
export function useMouth(speaking: boolean, wordEvent: WordEvent | null): { shape: MouthShape; source: MouthSource } {
  const [shape, setShape] = useState<MouthShape>("closed");
  const [seen, setSeen] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const lastN = useRef(0);

  const clear = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  useEffect(() => {
    if (!speaking) {
      clear();
      setShape("closed");
      setSeen(false);
      lastN.current = 0;
    }
  }, [speaking]);

  useEffect(() => {
    if (!speaking || !wordEvent || wordEvent.n === lastN.current) return;
    lastN.current = wordEvent.n;
    setSeen(true);
    clear();
    const seq = visemesForWord(wordEvent.word);
    const window = wordWindowMs(wordEvent.word);
    const step = window / (seq.length + 1);
    seq.forEach((v, i) => timers.current.push(setTimeout(() => setShape(v), i * step)));
    timers.current.push(setTimeout(() => setShape("closed"), seq.length * step));
  }, [speaking, wordEvent]);

  useEffect(() => clear, []);

  return { shape: speaking && seen ? shape : "closed", source: !speaking ? "none" : seen ? "words" : "approx" };
}
