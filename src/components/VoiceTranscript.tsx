"use client";

import { useEffect, useLayoutEffect, useRef, type MutableRefObject, type ReactNode } from "react";
import { CheckCircle2 } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

export type TranscriptMessage = { id: number; role: "user" | "stan" | "error"; text: string; done?: boolean; confirm?: boolean; extras?: ReactNode };

/** Closer than this to the end counts as "reading the latest": new content keeps the view there. */
export const NEAR_BOTTOM_PX = 40;
/** Room left above a reply shown from its beginning, so its first line is clear of the voice view's top fade. */
export const REPLY_TOP_CLEAR_PX = 14;

/** Where the reader is: at the end, at the start of a long reply, or somewhere of their own choosing. */
type Place = { kind: "end" } | { kind: "reply"; id: number } | { kind: "own"; id: number; fraction: number };
export type ScrollMemory = { place: Place; seenUserId: number; seenLastId: number };
export const newScrollMemory = (): ScrollMemory => ({ place: { kind: "end" }, seenUserId: 0, seenLastId: 0 });

type Props = {
  messages: TranscriptMessage[];
  interim?: string;
  /** The scrolling element's class: it decides where the history sits in each view's layout. */
  className?: string;
  testId?: string;
  /** Lines below the history (a notice, the usage count). `footerKey` changes when their content does. */
  footer?: ReactNode;
  footerKey?: string;
  /** Owned by the caller so the reading place survives switching between the typing and voice views. */
  memory?: MutableRefObject<ScrollMemory>;
};

/**
 * The conversation history, shared by the typing and voice views: the user's words and Stan's replies in order.
 * While the reader is at the end it follows new content, except that a reply too tall to fit is shown from its beginning.
 * A reader on older messages is left there; sending a message of their own always brings them to it.
 */
export default function VoiceTranscript({ messages, interim = "", className = "assistant-orb-transcript", testId = "voice-transcript", footer, footerKey = "", memory }: Props) {
  const { t } = useLanguage();
  const box = useRef<HTMLDivElement>(null);
  const ownMemory = useRef<ScrollMemory>(newScrollMemory());
  const mem = memory ?? ownMemory;
  const mounted = useRef(false);
  /** The position this component last set or saw, to tell the reader's scrolling from its own. */
  const placed = useRef(0);

  const node = (id: number) => box.current?.querySelector<HTMLElement>(`[data-id="${id}"]`) ?? null;
  /** A waiting delete confirmation gets the whole window: nothing is reserved above it. */
  const clearAbove = (m: HTMLElement) => (m.classList.contains("vt-msg--confirm") ? 0 : REPLY_TOP_CLEAR_PX);
  /** A message's top in the scrolling area's own coordinates. */
  const topOf = (el: HTMLElement, m: HTMLElement) => m.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
  function go(place: Place) {
    const el = box.current;
    if (!el) return;
    const m = place.kind === "end" ? null : node(place.id);
    if (!m) el.scrollTop = el.scrollHeight;
    else if (place.kind === "reply") el.scrollTop = Math.max(0, topOf(el, m) - clearAbove(m));
    else if (place.kind === "own") el.scrollTop = Math.max(0, topOf(el, m) + place.fraction * m.getBoundingClientRect().height);
    placed.current = el.scrollTop;
  }

  const last = messages[messages.length - 1];
  const lastId = last?.id ?? 0;
  const lastUserId = messages.reduce((n, m) => (m.role === "user" ? m.id : n), 0);
  const hasExtras = messages.some((m) => !!m.extras);

  // Keyed on what is actually shown, not on the array identity: the panel re-renders often while Stan talks.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const mounting = !mounted.current;
    mounted.current = true;
    const before = mem.current.place;
    let place: Place = lastUserId > mem.current.seenUserId ? { kind: "end" } : before;
    if (lastId > mem.current.seenLastId && place.kind === "end" && last && last.role !== "user") {
      const m = node(lastId);
      // Going to the end would push the reply's first line out of view: start at its beginning instead.
      if (m && topOf(el, m) - clearAbove(m) < el.scrollHeight - el.clientHeight) place = { kind: "reply", id: lastId };
    }
    mem.current = { place, seenUserId: lastUserId, seenLastId: lastId };
    if (mounting || place.kind === "end" || place !== before) go(place);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId, lastUserId, interim, hasExtras, footerKey]);

  // The area itself changes size (Stan easing smaller, the keyboard opening): hold the end, or the start of the reply.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (mem.current.place.kind !== "own") go(mem.current.place);
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onScroll() {
    const el = box.current;
    if (!el || Math.abs(el.scrollTop - placed.current) < 2) return;
    placed.current = el.scrollTop;
    let place: Place = { kind: "end" };
    if (el.scrollHeight - el.scrollTop - el.clientHeight > NEAR_BOTTOM_PX) {
      const top = el.getBoundingClientRect().top;
      const first = [...el.querySelectorAll<HTMLElement>("[data-id]")].find((m) => m.getBoundingClientRect().bottom > top);
      if (first) {
        const r = first.getBoundingClientRect();
        place = { kind: "own", id: Number(first.dataset.id), fraction: r.height ? (top - r.top) / r.height : 0 };
      }
    }
    mem.current = { ...mem.current, place };
  }

  return (
    <div className={className} ref={box} onScroll={onScroll} tabIndex={0} role="log" aria-live="polite" aria-label={t("assistant.voiceMode.transcript")} data-testid={testId}>
      {messages.map((m) => (
        <div key={m.id} className={`vt-msg vt-msg--${m.role}${m.confirm ? " vt-msg--confirm" : ""}`} data-role={m.role} data-id={m.id}>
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
