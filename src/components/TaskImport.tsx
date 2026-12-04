"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ArrowDown, ArrowUp, Camera, ImageUp, Plus, ScanText, X } from "lucide-react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import type { TranslationKey } from "@/lib/i18n/en";
import { scanListImage } from "@/lib/scanListImage";
import { importTasks, loadImportDay, TaskImportError, type ImportDay, type ImportRequest, type ImportResult } from "@/lib/taskImport";
import { SCAN_MAX_ITEMS, SCAN_MAX_ITEM_LENGTH } from "@/lib/assistant/scanList";
import { addDays, toISODate } from "@/lib/supabase/db";

type Line = { key: number; text: string; keep: boolean };
type Step = "pick" | "reading" | "review" | "destination" | "done";
type Mode = ImportRequest["mode"];

const ERRORS: Record<TaskImportError["code"], TranslationKey> = {
  empty: "taskImport.error.empty",
  tooMany: "taskImport.error.tooMany",
  title: "taskImport.error.title",
  past: "taskImport.error.past",
  locked: "taskImport.error.locked",
  closed: "taskImport.error.closed",
  limit: "taskImport.error.limit",
  missing: "taskImport.error.missing",
  busy: "taskImport.error.busy",
  checklist: "taskImport.error.checklist",
  cleanup: "taskImport.error.cleanup",
};

const pageFor = (dateISO: string) => {
  const today = new Date();
  if (dateISO === toISODate(today)) return "/standup/today";
  return dateISO === toISODate(addDays(today, 1)) ? "/standup/tomorrow" : `/standup/date/${dateISO}`;
};

/**
 * TASK-IMPORT-01C: photo or image -> extract -> review -> choose where -> create. Nothing is saved before Create.
 * The button and its pop-up; the page supplies its own date, flushes any unsaved draft first, and reloads afterwards.
 */
export default function TaskImport({
  pageDateISO,
  disabled = false,
  onBeforeOpen,
  onImported,
}: {
  pageDateISO: string;
  disabled?: boolean;
  /** Save anything the page still holds. Returning false keeps the pop-up closed. */
  onBeforeOpen?: () => Promise<boolean>;
  onImported: (result: ImportResult) => void;
}) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState(false);

  async function handleOpen() {
    if (opening) return;
    setOpening(true);
    setOpenError(false);
    try {
      if (onBeforeOpen && !(await onBeforeOpen())) setOpenError(true);
      else setOpen(true);
    } catch {
      setOpenError(true);
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="task-import-entry">
      <button type="button" className="btn standup-metal-btn task-import-open" onClick={handleOpen} disabled={disabled || opening}>
        <ScanText size={15} aria-hidden="true" />
        {t("taskImport.open")}
      </button>
      {openError && (
        <p role="alert" className="task-import-error">
          {t("taskImport.error.unsaved")}
        </p>
      )}
      {open && <ImportDialog key={pageDateISO} pageDateISO={pageDateISO} language={language} onClose={() => setOpen(false)} onImported={onImported} />}
    </div>
  );
}

function ImportDialog({ pageDateISO, language, onClose, onImported }: { pageDateISO: string; language: string; onClose: () => void; onImported: (r: ImportResult) => void }) {
  const { t } = useLanguage();
  const titleId = useId();
  const todayISO = toISODate(new Date());
  const [step, setStep] = useState<Step>("pick");
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("tasks");
  const [dateISO, setDateISO] = useState(pageDateISO < todayISO ? todayISO : pageDateISO);
  const [listTitle, setListTitle] = useState("");
  const [goalId, setGoalId] = useState("");
  const [day, setDay] = useState<{ date: string; value: ImportDay | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const savingRef = useRef(false);
  const alive = useRef(true);
  const scanToken = useRef(0);
  const nextKey = useRef(0);

  const kept = lines.filter((l) => l.keep && l.text.trim());
  const shown = day?.date === dateISO ? day.value : null;
  const needed = mode === "tasks" ? kept.length : mode === "checklist" ? 1 : 0;
  const dayFailed = day?.date === dateISO && !day.value;

  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    alive.current = true;
    const returnTo = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !savingRef.current) closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      alive.current = false;
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      returnTo?.focus?.();
    };
  }, []);

  // What the chosen date allows. Read again after a failed save, since that is when it is likely to have changed.
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (step !== "destination" || !dateISO) return;
    let current = true;
    loadImportDay(dateISO, todayISO)
      .then((value) => current && setDay({ date: dateISO, value }))
      .catch(() => current && setDay({ date: dateISO, value: null }));
    return () => {
      current = false;
    };
  }, [step, dateISO, todayISO, reload]);

  async function handleFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = ""; // the same image can be chosen again
    if (!file) return;
    const token = ++scanToken.current;
    setError(null);
    setStep("reading");
    try {
      const found = await scanListImage(file, { failed: t("checklist.scanFailed"), timeout: t("checklist.scanTimeout") });
      if (!alive.current || token !== scanToken.current) return;
      if (found.length === 0) {
        setError(t("checklist.scanNothingFound"));
        setStep("pick");
        return;
      }
      setLines(found.map((text) => ({ key: ++nextKey.current, text, keep: true })));
      setStep("review");
    } catch (e) {
      if (!alive.current || token !== scanToken.current) return;
      setError(e instanceof Error && e.message ? e.message : t("checklist.scanFailed"));
      setStep("pick");
    }
  }

  const change = (key: number, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const move = (index: number, by: -1 | 1) =>
    setLines((all) => {
      const next = [...all];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });

  const overLimit = !!shown && !shown.blocked && needed > shown.remaining;
  const ready =
    !!shown && !shown.blocked && !overLimit && kept.length > 0 && (mode !== "checklist" || !!listTitle.trim()) && (mode !== "append" || shown.tasks.some((x) => x.id === goalId));

  async function handleCreate() {
    if (savingRef.current || !ready) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    const items = kept.map((l) => l.text);
    try {
      const saved = await importTasks(
        mode === "tasks" ? { mode, dateISO, items } : mode === "checklist" ? { mode, dateISO, items, title: listTitle } : { mode, dateISO, items, goalId },
        todayISO
      );
      onImported(saved);
      if (!alive.current) return;
      setResult(saved);
      setStep("done");
    } catch (e) {
      if (!alive.current) return;
      // The list stays as it was, so nothing has to be read or typed again.
      setError(e instanceof TaskImportError ? t(ERRORS[e.code], { count: e.remaining ?? 0 }) : t("taskImport.error.save"));
      setReload((n) => n + 1);
    } finally {
      savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  }

  const dateText = (iso: string) => new Intl.DateTimeFormat(language, { weekday: "short", month: "short", day: "numeric" }).format(new Date(`${iso}T00:00:00`));
  const picker = (label: string, icon: React.ReactNode, testid: string, capture?: "environment") => (
    <label className="btn standup-metal-btn standup-metal-btn--accent task-import-pick">
      {icon}
      {label}
      <input type="file" accept="image/*" capture={capture} className="sr-only" data-testid={testid} onChange={(e) => handleFile(e.currentTarget)} />
    </label>
  );
  const createLabel =
    mode === "tasks" ? t("taskImport.createTasks", { count: kept.length }) : mode === "checklist" ? t("taskImport.createList", { count: kept.length }) : t("taskImport.addToTask", { count: kept.length });

  return createPortal(
    <div className="add-flow-backdrop" onClick={() => step === "pick" && onClose()}>
      <div className="add-flow-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <div className="add-flow-header">
          <h2 id={titleId} className="add-flow-title">
            {t("taskImport.title")}
          </h2>
          <button type="button" className="add-flow-close" onClick={onClose} disabled={saving} aria-label={t("addModal.close")} title={t("addModal.close")}>
            <X size={16} />
          </button>
        </div>

        <div className="add-flow-body task-import-body">
          {error && (
            <p role="alert" className="task-import-error">
              {error}
            </p>
          )}

          {step === "pick" && (
            <>
              <p className="task-import-note">{t("taskImport.intro")}</p>
              {picker(t("taskImport.takePhoto"), <Camera size={16} aria-hidden="true" />, "task-import-camera", "environment")}
              {picker(t("taskImport.upload"), <ImageUp size={16} aria-hidden="true" />, "task-import-upload")}
              <p className="task-import-note">
                {t("taskImport.privacy")} <Link href="/privacy">{t("privacy.title")}</Link>
              </p>
              {lines.length > 0 && (
                <button type="button" className="btn standup-metal-btn" onClick={() => (setError(null), setStep("review"))}>
                  {t("taskImport.backToList")}
                </button>
              )}
            </>
          )}

          {step === "reading" && (
            <>
              <div className="task-import-reading" role="status">
                <span className="task-import-spinner" data-testid="task-import-spinner" aria-hidden="true" />
                <p className="task-import-reading-title">{t("taskImport.reading")}</p>
                <p className="task-import-note">{t("taskImport.readingHint")}</p>
                {/* Indeterminate on purpose: nothing reports how far the reading has got. */}
                <span className="task-import-progress" data-testid="task-import-progress" aria-hidden="true">
                  <span />
                </span>
              </div>
              <button type="button" className="btn standup-metal-btn" autoFocus onClick={() => (scanToken.current++, setStep("pick"))}>
                {t("assistant.cancel")}
              </button>
            </>
          )}

          {step === "review" && (
            <>
              <p className="task-import-note">{t("taskImport.reviewHint")}</p>
              <label className="task-import-check">
                <input type="checkbox" checked={lines.length > 0 && lines.every((l) => l.keep)} onChange={(e) => setLines((all) => all.map((l) => ({ ...l, keep: e.target.checked })))} />
                {t("taskImport.selectAll", { count: lines.filter((l) => l.keep).length, total: lines.length })}
              </label>
              <ul className="task-import-lines">
                {lines.map((l, i) => (
                  <li key={l.key}>
                    <input type="checkbox" checked={l.keep} onChange={(e) => change(l.key, { keep: e.target.checked })} aria-label={t("checklist.scanKeepAria", { text: l.text })} />
                    <input
                      type="text"
                      className="task-import-input"
                      value={l.text}
                      maxLength={SCAN_MAX_ITEM_LENGTH}
                      aria-label={t("taskImport.itemAria", { number: i + 1 })}
                      onChange={(e) => change(l.key, { text: e.target.value })}
                    />
                    <button type="button" className="task-import-icon" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t("taskImport.moveUp", { number: i + 1 })}>
                      <ArrowUp size={14} />
                    </button>
                    <button type="button" className="task-import-icon" disabled={i === lines.length - 1} onClick={() => move(i, 1)} aria-label={t("taskImport.moveDown", { number: i + 1 })}>
                      <ArrowDown size={14} />
                    </button>
                    <button type="button" className="task-import-icon" onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))} aria-label={t("taskImport.remove", { number: i + 1 })}>
                      <X size={14} />
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn standup-metal-btn" disabled={lines.length >= SCAN_MAX_ITEMS} onClick={() => setLines((all) => [...all, { key: ++nextKey.current, text: "", keep: true }])}>
                <Plus size={14} aria-hidden="true" /> {t("taskImport.addLine")}
              </button>
              <div className="task-import-actions">
                <button type="button" className="btn standup-metal-btn" onClick={() => (setError(null), setStep("pick"))}>
                  {t("taskImport.otherImage")}
                </button>
                <button type="button" className="btn standup-metal-btn standup-metal-btn--accent" disabled={kept.length === 0} onClick={() => (setError(null), setStep("destination"))}>
                  {t("taskImport.next", { count: kept.length })}
                </button>
              </div>
            </>
          )}

          {step === "destination" && (
            <>
              <fieldset className="task-import-modes" disabled={saving}>
                <legend>{t("taskImport.how")}</legend>
                {(["tasks", "checklist", "append"] as const).map((m) => (
                  <label key={m} className="task-import-check">
                    <input type="radio" name={`${titleId}-mode`} checked={mode === m} onChange={() => (setMode(m), setError(null))} />
                    {t(`taskImport.mode.${m}`)}
                  </label>
                ))}
              </fieldset>
              <label className="task-import-field">
                {t("taskImport.date")}
                <input type="date" className="task-import-input" value={dateISO} min={todayISO} disabled={saving} onChange={(e) => (setDateISO(e.target.value), setGoalId(""), setError(null))} />
              </label>
              {mode === "checklist" && (
                <label className="task-import-field">
                  {t("taskImport.taskTitle")}
                  <input type="text" className="task-import-input" value={listTitle} maxLength={SCAN_MAX_ITEM_LENGTH} disabled={saving} placeholder={t("taskImport.taskTitlePlaceholder")} onChange={(e) => setListTitle(e.target.value)} />
                </label>
              )}
              {mode === "append" && shown && !shown.blocked && (
                shown.tasks.length === 0 ? (
                  <p className="task-import-note">{t("taskImport.noTasks")}</p>
                ) : (
                  <label className="task-import-field">
                    {t("taskImport.existingTask")}
                    <select className="task-import-input" value={goalId} disabled={saving} onChange={(e) => setGoalId(e.target.value)}>
                      <option value="">{t("taskImport.chooseTask")}</option>
                      {shown.tasks.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )
              )}
              <p className="task-import-note" role="status">
                {!dateISO
                  ? t("taskImport.error.past")
                  : dayFailed
                    ? t("taskImport.error.day")
                    : !shown
                      ? t("taskImport.checking")
                      : shown.blocked
                        ? t(ERRORS[shown.blocked])
                        : overLimit
                          ? t("taskImport.error.limit", { count: shown.remaining })
                          : mode === "append"
                            ? ""
                            : t("taskImport.room", { count: shown.remaining })}
              </p>
              <div className="task-import-actions">
                <button type="button" className="btn standup-metal-btn" disabled={saving} onClick={() => (setError(null), setStep("review"))}>
                  {t("taskImport.back")}
                </button>
                <button type="button" className="btn standup-metal-btn standup-metal-btn--accent" disabled={saving || !ready} onClick={handleCreate}>
                  {saving ? t("taskImport.saving") : createLabel}
                </button>
              </div>
            </>
          )}

          {step === "done" && result && (
            <>
              <p role="status">{t(`taskImport.done.${result.mode}`, { count: result.count, date: dateText(result.dateISO) })}</p>
              <div className="task-import-actions">
                {result.dateISO !== pageDateISO && (
                  <Link href={pageFor(result.dateISO)} className="btn standup-metal-btn" onClick={onClose}>
                    {t("taskImport.viewDate", { date: dateText(result.dateISO) })}
                  </Link>
                )}
                <button type="button" className="btn standup-metal-btn standup-metal-btn--accent" onClick={onClose}>
                  {t("taskImport.finish")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
