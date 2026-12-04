"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { CheckCircle2 } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

export type TranscriptMessage = { id: number; role: "user" | "stan" | "error"; text: string; done?: boolean; extras?: ReactNode };

/** Closer than this to the end counts as "reading the latest": new content keeps the view there. */
export const NEAR_BOTTOM_PX = 40;

type Props = {
  messages: TranscriptMessage[];
  interim?: string;
  /** The scrolling element's class: it decides where the history sits in each view's layout. */
  className?: string;
  testId?: string;
  /** Lines below the history (a notice, the usage count). `footerKey` changes when their content does. */
  footer?: ReactNode;
  footerKey?: string;
};

/**
 * The conversation history, shared by the typing and voice views: the user's words and Stan's replies in order.
 * It follows new content while the reader is at the end, and stays put while they read older messages; sending a message
 * of their own always brings them back to the end.
 */
export default function VoiceTranscript({ messages, interim = "", className = "assistant-orb-transcript", testId = "voice-transcript", footer, footerKey = "" }: Props) {
  const { t } = useLanguage();
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const seenUserId = useRef(0);
  const toEnd = () => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  const lastId = messages.length ? messages[messages.length - 1].id : 0;
  const lastUserId = messages.reduce((n, m) => (m.role === "user" ? m.id : n), 0);
  const hasExtras = messages.some((m) => !!m.extras);

  // Keyed on what is actually shown, not on the array identity: the panel re-renders often while Stan talks.
  useLayoutEffect(() => {
    if (lastUserId > seenUserId.current) pinned.current = true;
    seenUserId.current = lastUserId;
    if (pinned.current) toEnd();
  }, [lastId, lastUserId, interim, hasExtras, footerKey]);

  // The area itself changes size (Stan easing smaller, the keyboard opening): keep the end in view if that is where we were.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (pinned.current) toEnd();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  function onScroll() {
    const el = box.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX;
  }

  return (
    <div className={className} ref={box} onScroll={onScroll} tabIndex={0} role="log" aria-live="polite" aria-label={t("assistant.voiceMode.transcript")} data-testid={testId}>
      {messages.map((m) => (
        <div key={m.id} className={`vt-msg vt-msg--${m.role}`} data-role={m.role}>
          <div className="vt-bubble">
            {m.done && <CheckCircle2 className="inline-block text-emerald-400 mr-1 align-text-bottom" size={14} />}
            {m.text}
          </div>
          {m.extras}
        </div>
      ))}
      {interim && (
        <div className="vt-msg vt-msg--user vt-msg--interim" data-role="interim">
          <div className="vt-bubble">{interim}</div>
        </div>
      )}
      {footer}
    </div>
  );
}
