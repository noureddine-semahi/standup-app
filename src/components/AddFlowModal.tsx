"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Target, X } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

export type AddFlowModalStep = "task" | "goal";

// The shared shell for Today's and Tomorrow's "+ Add Task" flow: a centred
// pop-up that STAYS OPEN after a Task is created, so several can be added in
// a row. It only closes on an explicit dismissal -- the X, Done, Escape or
// the backdrop (all routed to `onClose`, which the page wires to its own
// resetAddFlow). The page keeps owning the forms and the creation logic; this
// is presentation + dismissal only, rendered once at page level and portaled
// to <body> (the pages' fixed action bars are containing blocks and would
// otherwise trap a position:fixed modal).
export default function AddFlowModal({
  open,
  onClose,
  step,
  onStepChange,
  busy = false,
  suspendEscape = false,
  addedTitles = [],
  children,
}: {
  open: boolean;
  onClose: () => void;
  step: AddFlowModalStep;
  onStepChange: (step: AddFlowModalStep) => void;
  // A create is in flight: dismissal is blocked so it can't be abandoned mid-save.
  busy?: boolean;
  // A nested dialog (e.g. the goal-type info modal) owns Escape right now.
  suspendEscape?: boolean;
  // Titles created since the modal opened, shown as a running confirmation.
  addedTitles?: string[];
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const titleId = useId();
  const busyRef = useRef(busy);
  const suspendRef = useRef(suspendEscape);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    busyRef.current = busy;
    suspendRef.current = suspendEscape;
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const returnTo = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busyRef.current && !suspendRef.current) onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      returnTo?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const newestFirst = [...addedTitles].reverse();

  return createPortal(
    <div
      className="add-flow-backdrop"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="add-flow-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="add-flow-header">
          <h2 id={titleId} className="add-flow-title">
            {t("addModal.title")}
          </h2>
          <button
            type="button"
            className="add-flow-close"
            onClick={onClose}
            disabled={busy}
            aria-label={t("addModal.close")}
            title={t("addModal.close")}
          >
            <X size={16} />
          </button>
        </div>

        <div className="add-flow-tabs" role="group" aria-label={t("addModal.title")}>
          <button
            type="button"
            className="add-flow-tab"
            aria-pressed={step === "task"}
            disabled={busy}
            onClick={() => onStepChange("task")}
          >
            {t("tomorrow.addChoiceTask")}
          </button>
          <button
            type="button"
            className="add-flow-tab"
            aria-pressed={step === "goal"}
            disabled={busy}
            onClick={() => onStepChange("goal")}
          >
            <Target size={13} aria-hidden="true" />
            {t("tomorrow.addChoiceGoal")}
          </button>
        </div>

        <div className="add-flow-body">{children}</div>

        {newestFirst.length > 0 && (
          <div className="add-flow-added" aria-live="polite">
            <div className="add-flow-added-label">{t("addModal.addedCount", { count: newestFirst.length })}</div>
            <ul className="add-flow-added-list">
              {newestFirst.map((title, i) => (
                <li key={`${newestFirst.length - i}-${title}`}>
                  <Check size={12} aria-hidden="true" />
                  <span>{title}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
