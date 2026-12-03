"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Hands-free listening for the Voice Conversation mode: the browser's built-in Speech Recognition only.
// One `start()` (which must come from a user gesture) opens ONE listening turn: it gathers what the user
// says, lets natural pauses pass, and delivers the finished utterance once, by itself, when they stop.
// It never restarts itself endlessly: silence or an error ends the turn and the caller decides what is next.

/** How long the user must stay quiet after their last word before the utterance counts as finished. */
export const END_OF_SPEECH_MS = 1600;
/** Consecutive turns with nothing heard before listening gives up (so a quiet room never loops forever). */
export const MAX_SILENT_TURNS = 2;

export type ListenIssue = "denied" | "silence" | "error";

type Options = {
  lang: string;
  /** The user finished an utterance. Called at most once per turn, never with empty text. */
  onUtterance: (text: string) => void;
  onIssue: (issue: ListenIssue, detail?: string) => void;
};

export function recognitionCtor(): any {
  if (typeof window === "undefined") return null;
  return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;
}

export function useVoiceListener({ lang, onUtterance, onIssue }: Options) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [hearing, setHearing] = useState(false); // real "speech detected" events from the engine
  const [interim, setInterim] = useState("");

  const recRef = useRef<any>(null);
  const finalsRef = useRef("");
  const interimRef = useRef("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deliveredRef = useRef(false);
  const silentTurnsRef = useRef(0);
  const cb = useRef({ onUtterance, onIssue, lang });
  cb.current = { onUtterance, onIssue, lang };

  useEffect(() => setSupported(!!recognitionCtor()), []);

  const clearTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const reset = () => {
    clearTimer();
    finalsRef.current = "";
    interimRef.current = "";
    setInterim("");
    setHearing(false);
  };

  // Delivers whatever has been heard, once.
  const deliver = useCallback(() => {
    if (deliveredRef.current) return;
    const text = `${finalsRef.current} ${interimRef.current}`.replace(/\s+/g, " ").trim();
    if (!text) return;
    deliveredRef.current = true;
    silentTurnsRef.current = 0;
    clearTimer();
    const rec = recRef.current;
    recRef.current = null;
    try {
      rec?.stop?.();
    } catch {
      // already stopped
    }
    setListening(false);
    setHearing(false);
    setInterim("");
    finalsRef.current = "";
    interimRef.current = "";
    cb.current.onUtterance(text);
  }, []);

  const stop = useCallback(() => {
    const rec = recRef.current;
    recRef.current = null;
    deliveredRef.current = true; // anything still in flight from this turn is discarded
    reset();
    setListening(false);
    try {
      rec?.abort?.();
    } catch {
      // already stopped
    }
  }, []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor || recRef.current) return;
    deliveredRef.current = false;
    reset();
    const rec = new Ctor();
    rec.lang = cb.current.lang;
    rec.continuous = true; // keep going through natural pauses; WE decide when the user is done
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    const arm = () => {
      clearTimer();
      timerRef.current = setTimeout(deliver, END_OF_SPEECH_MS);
    };

    rec.onspeechstart = () => setHearing(true);
    rec.onspeechend = () => setHearing(false);
    rec.onresult = (event: any) => {
      if (recRef.current !== rec) return;
      let fin = "";
      let part = "";
      for (let i = 0; i < event.results.length; i++) {
        const r = event.results[i];
        const text = r[0]?.transcript ?? "";
        if (r.isFinal) fin += `${text} `;
        else part += text;
      }
      finalsRef.current = fin.trim();
      interimRef.current = part.trim();
      setInterim(`${finalsRef.current} ${interimRef.current}`.trim());
      if (finalsRef.current || interimRef.current) {
        silentTurnsRef.current = 0;
        arm(); // more words (even partial ones) keep the turn open
      }
    };
    rec.onerror = (e: any) => {
      if (recRef.current !== rec) return;
      const code = String(e?.error ?? "");
      if (code === "aborted") return;
      if (code === "no-speech") return; // handled in onend as a silent turn
      recRef.current = null;
      clearTimer();
      setListening(false);
      setHearing(false);
      deliveredRef.current = true;
      cb.current.onIssue(code === "not-allowed" || code === "service-not-allowed" ? "denied" : "error", code);
    };
    rec.onend = () => {
      if (recRef.current !== rec) return; // we ended it ourselves (delivered, stopped, or errored)
      if (finalsRef.current || interimRef.current) {
        deliver(); // the engine closed on its own after the user finished: submit what was said
        return;
      }
      recRef.current = null;
      clearTimer();
      setListening(false);
      setHearing(false);
      deliveredRef.current = true;
      silentTurnsRef.current += 1;
      if (silentTurnsRef.current >= MAX_SILENT_TURNS) {
        silentTurnsRef.current = 0;
        cb.current.onIssue("silence");
      } else {
        // One quiet turn is normal; the caller starts the next one (a second quiet turn pauses the conversation).
        cb.current.onIssue("silence", "retry");
      }
    };

    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch (err) {
      recRef.current = null;
      setListening(false);
      cb.current.onIssue("error", String(err));
    }
  }, [deliver]);

  useEffect(() => () => stop(), [stop]);

  return { supported, listening, hearing, interim, start, stop };
}
