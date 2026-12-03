"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

export type TranscriptMessage = { id: number; role: "user" | "stan" | "error"; text: string; extras?: ReactNode };

/** Scrolling conversation transcript: the user's words and Stan's replies in order, always scrolled to the latest. */
export default function VoiceTranscript({ messages, interim }: { messages: TranscriptMessage[]; interim: string }) {
  const { t } = useLanguage();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, interim]);

  return (
    <div className="assistant-orb-transcript" ref={box} role="log" aria-live="polite" aria-label={t("assistant.voiceMode.transcript")} data-testid="voice-transcript">
      {messages.map((m) => (
        <div key={m.id} className={`vt-msg vt-msg--${m.role}`} data-role={m.role}>
          <div className="vt-bubble">{m.text}</div>
          {m.extras}
        </div>
      ))}
      {interim && (
        <div className="vt-msg vt-msg--user vt-msg--interim" data-role="interim">
          <div className="vt-bubble">{interim}</div>
        </div>
      )}
    </div>
  );
}
