"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { statusChipColors, statusLabel } from "@/lib/goalStatus";
import { formatTimeOfDay } from "@/lib/supabase/db";
import type { PresentedTask } from "@/lib/assistant/todayTasks";

export type PresentationStatus = "loading" | "ready" | "error";

/** Pause automatic scrolling this long after the user last scrolled the list themselves. */
export const MANUAL_SCROLL_HOLD_MS = 4000;

/**
 * The Assistant's presentation area: today's real tasks next to a smaller Stan. It only displays; reading aloud is
 * driven by the parent from the real speech lifecycle, which passes the item being spoken as `activeIndex`.
 */
export default function TaskPresentation({
  status,
  tasks,
  activeIndex,
  onRetry,
  lead,
  statusText,
}: {
  status: PresentationStatus;
  tasks: PresentedTask[];
  activeIndex: number | null;
  onRetry: () => void;
  /** Stan, shown at the side of the heading. */
  lead: ReactNode;
  /** What Stan is doing right now, shown under the heading. */
  statusText: string;
}) {
  const { t } = useLanguage();
  const listRef = useRef<HTMLUListElement>(null);
  const manualUntil = useRef(0);

  // Wheel, touch, pointer and keyboard scrolling are the user's: hold auto-scroll while they browse.
  const holdAutoScroll = () => {
    manualUntil.current = Date.now() + MANUAL_SCROLL_HOLD_MS;
  };

  useEffect(() => {
    const list = listRef.current;
    if (activeIndex === null || !list || Date.now() < manualUntil.current) return;
    const item = list.children[activeIndex] as HTMLElement | undefined;
    if (!item) return;
    const top = item.offsetTop; // the list is the items' offset parent (position: relative)
    const bottom = top + item.offsetHeight;
    if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(0, top - (list.clientHeight - item.offsetHeight) / 2);
    }
  }, [activeIndex]);

  return (
    <section className="assistant-tasks" aria-label={t("assistant.tasks.title")} data-testid="task-presentation">
      <header className="assistant-tasks-head">
        {lead}
        <div className="assistant-tasks-headtext">
          <h3 className="assistant-tasks-title">
            {t("assistant.tasks.title")}
            {status === "ready" && tasks.length > 0 && <span className="assistant-tasks-count">{tasks.length}</span>}
          </h3>
          <p className="assistant-orb-status assistant-tasks-status" role="status" aria-live="polite">
            {statusText}
          </p>
        </div>
      </header>

      {status === "loading" && (
        <p className="assistant-tasks-note" role="status">
          {t("assistant.tasks.loading")}
        </p>
      )}
      {status === "error" && (
        <div className="assistant-tasks-note" role="alert">
          <p>{t("assistant.tasks.error")}</p>
          <button type="button" className="assistant-tasks-btn" onClick={onRetry} data-testid="tasks-retry">
            <RotateCcw size={13} /> {t("assistant.tasks.retry")}
          </button>
        </div>
      )}
      {status === "ready" && tasks.length === 0 && (
        <p className="assistant-tasks-note" data-testid="tasks-empty">
          {t("assistant.tasks.empty")}
        </p>
      )}
      {status === "ready" && tasks.length > 0 && (
        <ul
          ref={listRef}
          className="assistant-tasks-list"
          aria-label={t("assistant.tasks.listLabel")}
          tabIndex={0}
          onWheel={holdAutoScroll}
          onTouchStart={holdAutoScroll}
          onTouchMove={holdAutoScroll}
          onPointerDown={holdAutoScroll}
          onKeyDown={holdAutoScroll}
          data-testid="tasks-list"
        >
          {tasks.map((task, i) => {
            const c = statusChipColors(task.status);
            return (
              <li key={task.id} className="assistant-tasks-item" data-active={activeIndex === i ? "true" : undefined} aria-current={activeIndex === i ? "true" : undefined}>
                <span className="assistant-tasks-name">
                  {task.timeOfDay && <span className="assistant-tasks-time">{formatTimeOfDay(task.timeOfDay)}</span>}
                  {task.title}
                </span>
                <span className="assistant-tasks-chip" style={{ backgroundColor: c.bg, borderColor: c.border, color: c.color }}>
                  {statusLabel(task.status, t)}
                </span>
              </li>
            );
          })}
        </ul>
      )}

    </section>
  );
}
