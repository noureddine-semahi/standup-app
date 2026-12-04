"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { getTaskExecutionDestination } from "@/lib/taskNavigation";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  addDays,
  addGoalNote,
  awardPlanningPoints,
  getAttachmentsForGoals,
  getChecklistItemsForGoals,
  getNotesForGoals,
  getPlanWithGoals,
  getCurrentUserId,
  isYesterdayReviewed,
  submitPlan,
  markPlanSaved,
  toISODate,
  formatDateDisplay,
  formatDateTimeDisplay,
  upsertGoals,
  resolveTaskCycleId,
  reassignTaskOutcomeGoal,
  deleteGoal,
  getSuggestedTemplatesForDate,
  addGoalFromTemplate,
  ensurePaymentReminderGoals,
  listConnections,
  connectionDisplayName,
  createGoalAssignment,
  getMyGoalAssignmentsWithLiveTasks,
  buildAssignmentTaskMaps,
  getStreakPassBalance,
  getStreakPassCoveredDates,
  useStreakPass,
  rescheduleGoalToDate,
  getOutcomeGoals,
  createOutcomeGoal,
  setOutcomeGoalQuickAddHidden,
  isOutcomeGoalQuickAddEligible,
  findOrphanedContinuationIds,
  getConceptualTasksByOutcomeGoalIds,
  getConceptualTaskById,
  type ChecklistItem,
  type GoalAttachment,
  type RecurringGoalTemplate,
  type Connection,
  type GoalAssignmentWithLiveTasks,
  type GoalAssignmentType,
  type Goal,
  type StreakPassBalance,
  type OutcomeGoal,
  type OutcomeGoalType,
  type ArchivedGoal,
  type ConceptualTask,
} from "@/lib/supabase/db";
import { addGoalFromBill, billGoalTitle, getSuggestedBillReminders } from "@/lib/supabase/bills";
import { billSuggestionKey, type BillSuggestion } from "@/lib/bills";
import { addGoalFromSubscription, getSuggestedSubscriptionReminders, subscriptionGoalTitle } from "@/lib/supabase/subscriptions";
import { subscriptionSuggestionKey, type SubscriptionSuggestion } from "@/lib/subscriptions";
import type { RecurrenceFrequency } from "@/lib/recurringGoalCycle";
import { supabase } from "@/lib/supabase/client";
import { movedAwayIds, withoutMovedRows } from "@/lib/movedTasks";
import { notifyPointsUpdated } from "@/lib/pointsBus";
import { notifyNotificationsUpdated } from "@/lib/notificationsBus";
import {
  applyPriorityChange,
  compactForSave,
  compactForUI,
  normalizeGoals,
  sortGoalsForDisplay,
  DEFAULT_PRIORITY,
  MAX_GOALS,
  type DraftGoal,
} from "@/lib/goalLogic";
import { getPriorityMeta } from "@/lib/priorityStyles";
import GoalTimeline from "@/components/GoalTimeline";
import GoalChecklist from "@/components/GoalChecklist";
import AssigneeChecklist from "@/components/AssigneeChecklist";
import { useAssigneeChecklists } from "@/lib/useAssigneeChecklists";
import GoalAttachments from "@/components/GoalAttachments";
import GoalNumberOrb from "@/components/GoalNumberOrb";
import PageLoadingState from "@/components/PageLoadingState";
import PortalDropdownMenu from "@/components/PortalDropdownMenu";
import GoalTypeSelect from "@/components/GoalTypeSelect";
import GoalTypeInfoModal from "@/components/GoalTypeInfoModal";
import GlassSlider, { type SliderTone } from "@/components/GlassSlider";
import GoalCardControls, { closeGoalCardPills } from "@/components/GoalCardControls";
import ConfirmRemoveModal from "@/components/ConfirmRemoveModal";
import AddFlowModal from "@/components/AddFlowModal";
import TaskImport from "@/components/TaskImport";
import { useAssistant, useOnAssistantAction } from "@/components/AssistantProvider";
import { loadCardPresentation, saveCardPresentation } from "@/lib/cardPresentationStorage";
import { buildGoalTimeline } from "@/lib/goalTimeline";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { useLimitReachedText } from "@/lib/useFeatureFlags";
import { FREE_LIMITS } from "@/lib/entitlements";
import { isGoalLimitError } from "@/lib/goalLimit";
import { statusLabel } from "@/lib/goalStatus";
import StatusIcon from "@/components/StatusIcon";
import { Link2, Plus, Sun, X, MessageCircle, Redo2, Lock, Unlock, Ticket, CheckCircle2, Check, ChevronDown, ChevronUp, ChevronRight, UserPlus, Target, Trash2, ArrowRightLeft, Clock, EyeOff, CalendarDays, LayoutDashboard, Wrench, Sparkles } from "lucide-react";

export default function TomorrowGoalsPage() {
  const { t } = useLanguage();
  const limitText = useLimitReachedText();
  const tomorrowISO = useMemo(() => toISODate(addDays(new Date(), 1)), []);
  const todayISO = useMemo(() => toISODate(new Date()), []);
  // Deep-linking in from Dashboard's tappable goal rows (?goal=<id>) —
  // scrolls to and briefly highlights that goal once loaded, same
  // guarded-ref one-shot pattern as Today's own page/Social's ?post=.
  //
  // Goal Engine Phase 2C-2: ?root=<rootId> is a NEW, optional companion
  // param (Dashboard/Goal Detail Task links, not yet wired -- 2C-3).
  // Captured ONCE at mount (useRef's initializer) and never re-synced
  // from the live URL -- same reasoning as Today's own page: query
  // cleanup below rewrites the URL without feeding back into this
  // state, so the temporary highlight survives its full animation even
  // after the URL has already been cleaned up.
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const initialGoalParamRef = useRef(searchParams.get("goal"));
  const initialRootParamRef = useRef(searchParams.get("root"));
  const [highlightGoalId, setHighlightGoalId] = useState<string | null>(initialGoalParamRef.current);
  const rootParam = initialRootParamRef.current;
  const scrolledToHighlightRef = useRef(false);
  const fallbackAttemptedRef = useRef(false);

  // Removes only ?goal=/?root= from the URL, preserving any other
  // existing query params -- router.replace (not push), so this never
  // becomes its own back-button stop and never reloads/refetches.
  function cleanupFocusParams() {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("goal");
    next.delete("root");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }
  const [loading, setLoading] = useState(true);
  // Drafting/saving tomorrow's plan is always available. Submitting
  // (finalizing) it is gated separately — only once today has been
  // reviewed — so this no longer blocks the whole page.
  const [submitEligible, setSubmitEligible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // True only while a debounced autosave (scheduleAutoSave) is actually
  // writing -- drives the passive "Saving…" status next to the submit
  // slider; never set for any other persistGoals() caller.
  const [draftSaving, setDraftSaving] = useState(false);
  // Explicit "Save plan" checkpoint (the physical press that precedes the
  // submit slider). explicitSavedHash is the persisted-state hash at the
  // moment an EXPLICIT press succeeded -- autosave never sets it, so
  // autosave can never unlock submission. See planLatched below.
  const [explicitSaving, setExplicitSaving] = useState(false);
  // Persisted checkpoint (daily_plans.saved_hash), written only by an
  // explicit Save plan press -- autosave never touches it. Loaded by
  // refresh(), so ✓ Plan saved survives navigation, reloads and devices.
  const [savedHash, setSavedHash] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  // Canonical hash (computeHashForSave) of the exact plan most recently
  // EXPLICITLY submitted, loaded from daily_plans.submitted_hash -- so
  // "submitted plan changed" survives reloads/devices. null = not
  // submitted under this tracking, which includes plans submitted before
  // the column existed: those are never assumed to match the current
  // goals and simply go through Save -> Submit once to establish it.
  const [submittedHash, setSubmittedHash] = useState<string | null>(null);
  // Brief premium green shimmer after a successful submit; purely visual.
  const [submitFlash, setSubmitFlash] = useState(false);
  // Real submit failure only (never set by normal state changes).
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Phase 8A.1: gates the mobile action bar's createPortal(document.body)
  // call until after hydration (same pattern RescheduleModal/other modals
  // in this app already use for their own portals) -- document doesn't
  // exist during SSR.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // The fixed action bar (below) is now always fixed/always visible on
  // every viewport, not just mobile -- explicit user call -- so it also
  // gets a collapse toggle, remembered per device, so it doesn't have to
  // permanently claim screen space on desktop. Defaults to expanded
  // (true) until localStorage says otherwise, read only after mount
  // since localStorage doesn't exist during SSR.
  const [barExpanded, setBarExpanded] = useState(true);
  // The Assistant pop-up, opened from the pill on the bottom bar.
  const { openAssistant } = useAssistant();
  useOnAssistantAction(() => {
    refresh({ silent: true });
  });
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem("standup-tomorrow-bar-expanded");
      if (stored === "false") setBarExpanded(false);
    } catch {
      // Private browsing / storage disabled -- fall back to the default.
    }
  }, []);
  function toggleBarExpanded() {
    setBarExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("standup-tomorrow-bar-expanded", String(next));
      } catch {
        // Non-fatal -- the toggle still works for this session either way.
      }
      return next;
    });
  }
  // The page card's own bottom padding has to clear the bar's REAL
  // rendered height, which a static guessed px value kept getting
  // wrong on real devices (once for forgetting the toggle tab's own
  // height, once more after that) -- ResizeObserver measures the bar's
  // actual height directly instead, so this can't silently drift out
  // of sync again regardless of font size, locale, or future content
  // changes to the bar.
  const barRef = useRef<HTMLDivElement>(null);
  const [barHeight, setBarHeight] = useState(0);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      setBarHeight(entries[0]?.contentRect.height ?? 0);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [mounted]);

  const [planId, setPlanId] = useState<string | null>(null);
  const [planStatus, setPlanStatus] = useState<string>("draft");
  const [passBalance, setPassBalance] = useState<StreakPassBalance | null>(null);
  const [coveredByPass, setCoveredByPass] = useState(false);
  const [usingPass, setUsingPass] = useState(false);

  const [goals, setGoals] = useState<DraftGoal[]>([
    { title: "", sort_order: 0, priority: DEFAULT_PRIORITY },
    { title: "", sort_order: 1, priority: DEFAULT_PRIORITY },
    { title: "", sort_order: 2, priority: DEFAULT_PRIORITY },
  ]);

  const [msg, setMsg] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);

  // Card PRESENTATION state only -- which cards are collapsed rows, which one
  // is full screen, and which one the red chamber asked to remove. None of it
  // touches goals, saves, Submit or the saved/submitted hashes. Keyed by goal
  // id, so a draft row that has no id yet simply has no collapse / full screen.
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(new Set());
  // Collapsed cards are remembered on this device (per user), separately from
  // Today's, so they survive refresh and logging out / in. Presentation only:
  // this never touches the plan, its hashes, Save or Submit.
  const [presentationUserId, setPresentationUserId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getCurrentUserId()
      .then((uid) => {
        if (cancelled) return;
        const uidKey = `tomorrow:${uid}`;
        setCollapsedKeys(new Set(loadCardPresentation(uidKey).collapsedPending));
        setPresentationUserId(uidKey);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  // Only the SET of goal ids matters here (for pruning), not every keystroke.
  const goalIdsKey = goals.map((g) => g.id ?? "").join(",");
  useEffect(() => {
    if (!presentationUserId) return;
    saveCardPresentation(
      presentationUserId,
      { collapsedPending: [...collapsedKeys], expandedDone: [] },
      new Set(goalIdsKey.split(",").filter(Boolean))
    );
  }, [presentationUserId, collapsedKeys, goalIdsKey]);
  const [fullScreenKey, setFullScreenKey] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ idx: number; title: string } | null>(null);
  const fsSpacerPxRef = useRef(0);
  const fsScrollYRef = useRef(0);
  function toggleCollapsedCard(key: string) {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  function openFullScreen(key: string) {
    const slot = document.querySelector(`[data-goal-id="${key}"]`) as HTMLElement | null;
    fsSpacerPxRef.current = slot ? slot.offsetHeight : 0;
    fsScrollYRef.current = window.scrollY;
    setFullScreenKey(key);
  }
  function closeFullScreen() {
    setFullScreenKey(null);
    const y = fsScrollYRef.current;
    window.requestAnimationFrame(() => window.scrollTo(0, y));
  }
  useEffect(() => {
    if (!fullScreenKey) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") closeFullScreen();
    }
    window.addEventListener("keydown", onKey);
    const html = document.documentElement;
    const prevBody = document.body.style.overflow;
    const prevHtml = html.style.overflow;
    document.body.style.overflow = "hidden";
    html.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevBody;
      html.style.overflow = prevHtml;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullScreenKey]);
  const [suggestedTemplates, setSuggestedTemplates] = useState<RecurringGoalTemplate[]>([]);
  const [addingTemplateId, setAddingTemplateId] = useState<string | null>(null);
  // Bill reminders: tap-to-add suggestions only (see getSuggestedBillReminders).
  const [suggestedBills, setSuggestedBills] = useState<BillSuggestion[]>([]);
  const [addingBillKey, setAddingBillKey] = useState<string | null>(null);
  // Subscription renewals / trial endings: tap-to-add suggestions only (see getSuggestedSubscriptionReminders).
  const [suggestedSubs, setSuggestedSubs] = useState<SubscriptionSuggestion[]>([]);
  const [addingSubKey, setAddingSubKey] = useState<string | null>(null);
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [goalComments, setGoalComments] = useState<Record<string, any[]>>({});
  const [checklistItems, setChecklistItems] = useState<Record<string, ChecklistItem[]>>({});
  const [attachments, setAttachments] = useState<Record<string, GoalAttachment[]>>({});

  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});
  const [savingNote, setSavingNote] = useState<Record<string, boolean>>({});
  // Per-goal "Add Note" input, toggled from next to the priority/remove controls.
  const [showNoteInput, setShowNoteInput] = useState<Record<string, boolean>>({});
  // Keyed by array index (not goal id) since a link can be set before the
  // goal has been saved at all, unlike checklist/attachments which require
  // a real id.
  const [showLinkInput, setShowLinkInput] = useState<Record<number, boolean>>({});

  const [acceptedConnections, setAcceptedConnections] = useState<Connection[]>([]);
  const [goalAssignments, setGoalAssignments] = useState<GoalAssignmentWithLiveTasks[]>([]);
  const [assigningGoalIds, setAssigningGoalIds] = useState<Set<string>>(new Set());
  const [assignError, setAssignError] = useState<string | null>(null);
  // Which type the "Assign to" picker will use for a row's NEXT assignment
  // — chosen via the Lock/Unlock toggle before a recipient is picked.
  const [assignTypeByGoalId, setAssignTypeByGoalId] = useState<Record<string, GoalAssignmentType>>({});
  // At most one goal's Exclusive/Shared dropdown open at a time -- same
  // single-ref click-outside pattern as Social's connection-card menu.
  const [openPrivacyMenuId, setOpenPrivacyMenuId] = useState<string | null>(null);
  const privacyMenuRef = useRef<HTMLDivElement | null>(null);
  // Assign control, same pattern as Exclusive/Shared above -- replaces the
  // old native <select> (whose own rendered text couldn't be kept from
  // truncating/colliding with its overlaid icon) with a button + dropdown
  // menu listing connections, so the button's own label is just the
  // short, never-truncated word "Assign".
  const [openAssignMenuId, setOpenAssignMenuId] = useState<string | null>(null);
  const assignMenuRef = useRef<HTMLDivElement | null>(null);

  // Goal Engine Phase 3 — optional Task -> Outcome Goal link. Loaded once
  // (all statuses, so an already-linked Task can still show a Goal that's
  // since gone completed/abandoned); the picker's own option list filters
  // to active only, per spec. Same single-ref click-outside pattern as the
  // Exclusive/Shared menu above.
  const [outcomeGoals, setOutcomeGoals] = useState<OutcomeGoal[]>([]);
  const [openGoalPickerId, setOpenGoalPickerId] = useState<string | null>(null);
  const goalPickerMenuRef = useRef<HTMLDivElement | null>(null);

  // Quick Add from Goals — clicking an existing active Goal must never
  // recreate the Goal itself or blindly spawn a new blank Task when an
  // existing, still-open Task under that Goal (from another day) is what
  // the user actually meant to bring onto tomorrow. Same single-ref
  // click-outside pattern as the pickers above; `quickAddTasksByGoalId` is
  // fetched lazily (once per Goal, per the open page) the first time its
  // picker opens, same as GoalChecklist's "Load from a list" cache.
  const [openQuickAddGoalId, setOpenQuickAddGoalId] = useState<string | null>(null);
  const quickAddMenuRef = useRef<HTMLDivElement | null>(null);
  const [quickAddTasksByGoalId, setQuickAddTasksByGoalId] = useState<
    Record<string, ConceptualTask<ArchivedGoal>[]>
  >({});
  const [quickAddLoadingGoalId, setQuickAddLoadingGoalId] = useState<string | null>(null);
  const [addingExistingTaskId, setAddingExistingTaskId] = useState<string | null>(null);

  // Goal Engine Phase 4C — "+ Add" is now a type-first, structured flow:
  // tap it, pick Standalone Task or Major Goal, THEN fill a small
  // validated form (title [+ tasks for a Goal]) before anything gets
  // created. One state machine instead of Phase 4's two booleans, same
  // "plain conditional render, no ref-based floating menu" reasoning as
  // before -- this whole action row still renders twice (desktop inline +
  // mobile portal), and a shared ref would get fought over by both
  // physical mounts.
  type AddFlowStep = "closed" | "task" | "goal";
  const [addFlowStep, setAddFlowStep] = useState<AddFlowStep>("closed");

  // Standalone Task form.
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState(DEFAULT_PRIORITY);
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskCreateError, setTaskCreateError] = useState<string | null>(null);
  // The add flow is a pop-up that stays open across creations (see AddFlowModal):
  // titles created since it opened, and the title input so focus can return to it.
  const [addedTitles, setAddedTitles] = useState<string[]>([]);
  const newTaskInputRef = useRef<HTMLInputElement | null>(null);

  // Major Goal form — goal title + >=2 task rows (title + priority each).
  const [newGoalTitle, setNewGoalTitle] = useState("");
  const [newGoalType, setNewGoalType] = useState<OutcomeGoalType>("one_time");
  const [goalTypeInfo, setGoalTypeInfo] = useState<OutcomeGoalType | null>(null);
  // Goal Engine Phase 2D-3A: same Target Setup fields/semantics as
  // Today's own creation flow -- raw strings, only visibility gated on
  // newGoalType === "target", never cleared just by switching types
  // away (only resetAddFlow clears them).
  const [newGoalTargetValue, setNewGoalTargetValue] = useState("");
  const [newGoalCurrentValue, setNewGoalCurrentValue] = useState("");
  const [newGoalTargetUnit, setNewGoalTargetUnit] = useState("");
  // Goal Engine Phase 2D-5C: same Recurring Setup fields/semantics as
  // Today's own creation flow -- see its own comment for why switching
  // types never clears this state. Start date defaults to tomorrowISO
  // (this page's own fixed plan date) for the same reason Today
  // defaults to todayISO: the required child Tasks must never fall
  // before the Goal's own configured recurrence start.
  const [newGoalRecurrenceFrequency, setNewGoalRecurrenceFrequency] = useState<RecurrenceFrequency>("weekly");
  const [newGoalRecurrenceStartDate, setNewGoalRecurrenceStartDate] = useState(tomorrowISO);
  const [newGoalRecurrenceTargetCount, setNewGoalRecurrenceTargetCount] = useState("");
  const [newGoalTasks, setNewGoalTasks] = useState<{ title: string; priority: number }[]>([
    { title: "", priority: DEFAULT_PRIORITY },
    { title: "", priority: DEFAULT_PRIORITY },
  ]);
  const [creatingGoal, setCreatingGoal] = useState(false);
  const [goalCreateError, setGoalCreateError] = useState<string | null>(null);

  // Keeps the pop-up ready for the next Task: refocus the title once a create settles (and when it opens).
  useEffect(() => {
    if (addFlowStep === "task" && !creatingTask) newTaskInputRef.current?.focus();
  }, [addFlowStep, creatingTask]);

  function resetAddFlow() {
    setAddFlowStep("closed");
    setAddedTitles([]);
    setNewTaskTitle("");
    setNewTaskPriority(DEFAULT_PRIORITY);
    setTaskCreateError(null);
    setNewGoalTitle("");
    setNewGoalType("one_time");
    setNewGoalTargetValue("");
    setNewGoalCurrentValue("");
    setNewGoalTargetUnit("");
    setNewGoalRecurrenceFrequency("weekly");
    setNewGoalRecurrenceStartDate(tomorrowISO);
    setNewGoalRecurrenceTargetCount("");
    setNewGoalTasks([
      { title: "", priority: DEFAULT_PRIORITY },
      { title: "", priority: DEFAULT_PRIORITY },
    ]);
    setGoalCreateError(null);
  }

  // Appends a new draft row directly via goalsRef (not just setGoals) so
  // the immediate persistGoals(true) call right after actually sees it --
  // persistGoals always reads goalsRef.current, which otherwise only
  // catches up to a same-tick setGoals one render later (see goalsRef's
  // own sync effect below). Returns false (and sets the shared "max
  // goals" message) if it wouldn't fit.
  function appendDraftRow(row: {
    title: string;
    priority: number;
    outcome_goal_id: string | null;
    outcome_goal_cycle_id?: string | null;
  }): boolean {
    if (goalsRef.current.length >= MAX_GOALS) {
      setMsg(t("tomorrow.maxGoals", { max: MAX_GOALS }));
      return false;
    }
    const next = [...goalsRef.current, { ...row, sort_order: goalsRef.current.length }];
    goalsRef.current = next;
    setGoals(next);
    return true;
  }

  async function handleCreateStandaloneTask() {
    const title = newTaskTitle.trim();
    if (!title || creatingTask) return;
    setCreatingTask(true);
    setTaskCreateError(null);
    try {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      if (!appendDraftRow({ title, priority: newTaskPriority, outcome_goal_id: null })) {
        setTaskCreateError(t("tomorrow.maxGoals", { max: MAX_GOALS }));
        return;
      }
      await persistGoals(true);
      // The pop-up stays open so several Tasks can be added in a row: log this one and clear the form.
      setAddedTitles((prev) => [...prev, title]);
      setNewTaskTitle("");
      setNewTaskPriority(DEFAULT_PRIORITY);
    } catch (e: any) {
      setTaskCreateError(e?.message ?? t("tomorrow.taskCreateFailed"));
    } finally {
      setCreatingTask(false);
    }
  }

  // Blank -> null; a valid (possibly decimal) number -> that number;
  // anything else -> undefined ("invalid, never silently coerced to 0"),
  // same semantics as Goal Detail's own parseNullableNumber.
  function parseNullableNumber(raw: string): number | null | undefined {
    const trimmed = raw.trim();
    if (trimmed === "") return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : undefined;
  }

  const validGoalTaskCount = newGoalTasks.filter((tk) => tk.title.trim().length > 0).length;
  const parsedNewGoalTargetValue = parseNullableNumber(newGoalTargetValue);
  const parsedNewGoalCurrentValue = parseNullableNumber(newGoalCurrentValue);
  // Target value is REQUIRED (and must be > 0) only when creating a
  // Target Goal; Current value stays optional but must still be a real
  // number if non-blank.
  const targetSetupValid =
    newGoalType !== "target"
      ? true
      : parsedNewGoalTargetValue !== undefined &&
        parsedNewGoalTargetValue !== null &&
        parsedNewGoalTargetValue > 0 &&
        parsedNewGoalCurrentValue !== undefined;
  // Goal Engine Phase 2D-5C: same semantics as Today's own validation --
  // see its own comment for why. Start date is compared against
  // tomorrowISO (this page's own fixed plan date) instead of todayISO.
  const parseNullablePositiveInteger = (raw: string): number | null | undefined => {
    const trimmed = raw.trim();
    if (trimmed === "") return null;
    const n = Number(trimmed);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };
  const parsedNewGoalRecurrenceTargetCount = parseNullablePositiveInteger(newGoalRecurrenceTargetCount);
  const recurringSetupValid =
    newGoalType !== "recurring"
      ? true
      : !!newGoalRecurrenceFrequency &&
        !!newGoalRecurrenceStartDate &&
        newGoalRecurrenceStartDate <= tomorrowISO &&
        parsedNewGoalRecurrenceTargetCount !== undefined;
  const canCreateMajorGoal =
    newGoalTitle.trim().length > 0 &&
    validGoalTaskCount >= 2 &&
    targetSetupValid &&
    recurringSetupValid &&
    !creatingGoal;

  async function handleCreateMajorGoal() {
    const title = newGoalTitle.trim();
    const validTasks = newGoalTasks
      .map((tk) => ({ title: tk.title.trim(), priority: tk.priority }))
      .filter((tk) => tk.title.length > 0);
    if (!title || validTasks.length < 2 || creatingGoal || !targetSetupValid || !recurringSetupValid) return;
    setCreatingGoal(true);
    setGoalCreateError(null);
    try {
      if (goalsRef.current.length + validTasks.length > MAX_GOALS) {
        setGoalCreateError(t("tomorrow.maxGoals", { max: MAX_GOALS }));
        return;
      }
      const created = await createOutcomeGoal(
        title,
        null,
        3,
        newGoalType,
        newGoalType === "target"
          ? {
              target_value: parsedNewGoalTargetValue as number,
              current_value: parsedNewGoalCurrentValue ?? null,
              target_unit: newGoalTargetUnit.trim() || null,
            }
          : undefined,
        newGoalType === "recurring"
          ? {
              recurrence_frequency: newGoalRecurrenceFrequency,
              recurrence_start_date: newGoalRecurrenceStartDate,
              recurrence_target_count: parsedNewGoalRecurrenceTargetCount ?? null,
            }
          : undefined
      );
      setOutcomeGoals((prev) => [created, ...prev]);

      // Goal Engine Phase 2D-5B: resolves to null unless created is a
      // configured Recurring Goal; throws clearly (surfaced via the
      // catch below as goalCreateError) for a Recurring Goal missing
      // recurrence config. Resolved once and reused for every child
      // Task in this batch -- they all share tomorrow's plan date.
      const cycleId = await resolveTaskCycleId(created.id, tomorrowISO);

      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      for (const tk of validTasks) {
        appendDraftRow({
          title: tk.title,
          priority: tk.priority,
          outcome_goal_id: created.id,
          outcome_goal_cycle_id: cycleId,
        });
      }
      await persistGoals(true);
      resetAddFlow();
    } catch (e: any) {
      setGoalCreateError(isGoalLimitError(e) ? limitText("goals", FREE_LIMITS.structuredGoals) : e?.message ?? t("tomorrow.goalCreateFailed"));
    } finally {
      setCreatingGoal(false);
    }
  }

  const inputRefs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const [pendingFocusIndex, setPendingFocusIndex] = useState<number | null>(null);

  const originalIdsRef = useRef<Set<string>>(new Set());
  // Rows on this plan that are history only (rescheduled away, canceled): a save returns them, the list must not.
  const hiddenIdsRef = useRef<Set<string>>(new Set());
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autosaveInFlightRef = useRef(false);
  const lastSavedHashRef = useRef<string>("");
  const skipNextBlurAutosaveRef = useRef(false);
  const priorityChangeInProgressRef = useRef(false);
  // Latest onSubmitPlan/canSubmit for the submit slider's async path (see
  // submitViaSlider) -- it awaits an in-flight autosave first, so a
  // closure captured when the gesture began could hold a goals snapshot
  // that predates the id-bearing rows that autosave just committed.
  const onSubmitPlanRef = useRef<() => Promise<void>>(async () => {});
  const canSubmitRef = useRef(false);
  const sliderSubmitInFlightRef = useRef(false);

  // Debounced autosave is triggered from setTimeout callbacks that may have
  // been created several renders ago (stale closures). Reading `goals`
  // directly in persistGoals() would silently save an outdated snapshot —
  // this ref always holds the latest value regardless of which render's
  // closure ends up invoking the save.
  const goalsRef = useRef<DraftGoal[]>(goals);
  useEffect(() => {
    goalsRef.current = goals;
  }, [goals]);

  useEffect(() => {
    listConnections()
      .then((cs) => setAcceptedConnections(cs.filter((c) => c.status === "accepted")))
      .catch(() => {});
  }, []);

  useEffect(() => {
    getOutcomeGoals()
      .then(setOutcomeGoals)
      .catch(() => {});
  }, []);

  // Goal Engine Phase 2C-2 fast path + root fallback -- same shape as
  // Today's own page, minus the group-collapse step: Tomorrow's Major
  // Goal groups have no collapse toggle at all (always fully rendered),
  // so there's nothing to expand before querying the DOM.
  useEffect(() => {
    if (scrolledToHighlightRef.current || loading || !highlightGoalId) return;

    const el = document.querySelector(`[data-goal-id="${highlightGoalId}"]`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      scrolledToHighlightRef.current = true;
      cleanupFocusParams();
      return;
    }

    if (fallbackAttemptedRef.current || !rootParam) {
      scrolledToHighlightRef.current = true;
      cleanupFocusParams();
      return;
    }
    fallbackAttemptedRef.current = true;

    (async () => {
      let resolved: Awaited<ReturnType<typeof getConceptualTaskById>> = null;
      try {
        resolved = await getConceptualTaskById(rootParam);
      } catch {
        resolved = null;
      }
      if (!resolved) {
        scrolledToHighlightRef.current = true;
        cleanupFocusParams();
        return;
      }

      const newTerminalId = resolved.task.terminal.id;
      const newPlanDate = resolved.task.terminal.plan_date;
      const destination = getTaskExecutionDestination({
        planDate: newPlanDate,
        todayISO,
        tomorrowISO,
        terminalId: newTerminalId,
        rootId: rootParam,
      });

      if (!destination) {
        scrolledToHighlightRef.current = true;
        cleanupFocusParams();
        return;
      }

      const [destPath] = destination.split("?");
      if (destPath === pathname) {
        // Still belongs on Tomorrow -- point the existing mechanism at
        // the freshly-resolved id; this effect naturally retries for it.
        setHighlightGoalId(newTerminalId);
      } else {
        router.replace(destination, { scroll: false });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, highlightGoalId]);

  // openPrivacyMenuId's own click-outside/scroll-close handling now lives
  // inside PortalDropdownMenu (its panel is portaled to document.body, no
  // longer a DOM descendant of the trigger wrapper this ref points to, so
  // a plain .contains() check here would immediately close it on every
  // click inside the panel itself).

  // openGoalPickerId's and openAssignMenuId's own click-outside/scroll-
  // close handling now lives inside PortalDropdownMenu, same reasoning as
  // openPrivacyMenuId above.

  // Assigned -> Goals lineage safety fix: lineage-resolved reader instead
  // of the old getMyGoalAssignments(), same reasoning as today/page.tsx.
  function refreshGoalAssignments() {
    return getMyGoalAssignmentsWithLiveTasks()
      .then(setGoalAssignments)
      .catch(() => {});
  }

  useEffect(() => {
    refreshGoalAssignments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Goals assigned out to a connection (declined ones excluded -- a
  // decline voids the delegation and the goal reverts to fully normal),
  // keyed by EVERY physical id in the assignment's current conceptual
  // chain (not just the stored, write-once assignerGoalId) so a row
  // rescheduled after being assigned still looks itself up correctly --
  // see buildAssignmentTaskMaps' own comment (db.ts) for the full
  // reasoning. receivedByGoalId is the mirror for the recipient side.
  const { assignedOutByTaskId: assignedOutByGoalId, receivedByTaskId: receivedByGoalId } = useMemo(
    () => buildAssignmentTaskMaps(goalAssignments),
    [goalAssignments]
  );
  // The assignee's checklist for every accepted assigned-out Task (read-only, one batched request).
  const assigneeChecklistFor = useAssigneeChecklists(goalAssignments);

  useEffect(() => {
    if (pendingFocusIndex == null) return;

    const raf = requestAnimationFrame(() => {
      const el = inputRefs.current[pendingFocusIndex];
      if (el) {
        el.focus();
        const v = el.value ?? "";
        el.setSelectionRange(v.length, v.length);
      }
      setPendingFocusIndex(null);
    });

    return () => cancelAnimationFrame(raf);
  }, [goals.length, pendingFocusIndex]);

  // Fires the debounced autosave AFTER a priority change has actually been
  // applied to `goals`. Doing this in an effect (rather than a setTimeout
  // inside the select's onChange) matters: a setTimeout callback created
  // inside the onChange closes over that render's stale `goals`/`persistGoals`,
  // so it would silently save the OLD priority even though the UI shows the
  // new one. An effect keyed on `goals` always runs with a fresh closure.
  useEffect(() => {
    if (!priorityChangeInProgressRef.current) return;
    priorityChangeInProgressRef.current = false;
    scheduleAutoSave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goals]);

  function computeHashForSave(currentGoals: DraftGoal[]) {
    const normalized = normalizeGoals(currentGoals).map((g) => ({
      id: g.id ?? null,
      sort_order: g.sort_order,
      title: (g.title ?? "").trim(),
      priority:
        typeof g.priority === "number" && Number.isFinite(g.priority)
          ? g.priority
          : DEFAULT_PRIORITY,
      // Left out of this comparison, a time-only edit produced the exact
      // same hash as before it — autosave and the manual Save button both
      // saw "no changes" and silently skipped saving it entirely. is_all_day
      // and link_url are new fields with the exact same failure mode, so
      // both go in here too from the start rather than after hitting it again.
      time_of_day: g.time_of_day || null,
      is_all_day: !!(g as any).is_all_day,
      link_url: (g as any).link_url || null,
      outcome_goal_id: (g as any).outcome_goal_id || null,
    }));
    return JSON.stringify(normalized);
  }

  // Drag-drop handlers for reordering
  function handleDragStart(idx: number) {
    setDraggedIdx(idx);
  }

  function handleDragOver(e: React.DragEvent, idx: number) {
    e.preventDefault();
    if (draggedIdx === null || draggedIdx === idx) return;
    
    setGoals(prev => {
      const newGoals = [...prev];
      const [dragged] = newGoals.splice(draggedIdx, 1);
      newGoals.splice(idx, 0, dragged);
      return newGoals.map((g, i) => ({ ...g, sort_order: i }));
    });
    
    setDraggedIdx(idx);
  }

  function handleDragEnd() {
    setDraggedIdx(null);
    scheduleAutoSave();
  }

  // silent: true for refetches after an action (e.g. submitting the plan) —
  // the page already has content on screen, so re-showing the full-page
  // loading state would blank everything out and read as a full reload.
  // Only the initial mount load should show it.
  async function refresh(opts: { silent?: boolean } = {}) {
    const { silent = false } = opts;
    if (!silent) setLoading(true);
    if (!silent) setMsg(null);

    // Independent of each other, so they run together.
    const [eligible, { plan, goals: dbGoals }, balance, coveredDates] = await Promise.all([
      isYesterdayReviewed(),
      getPlanWithGoals(tomorrowISO),
      getStreakPassBalance(),
      getStreakPassCoveredDates(tomorrowISO, tomorrowISO),
    ]);
    setSubmitEligible(eligible);
    setPlanId(plan.id);
    setPlanStatus(plan.status);
    setSubmittedHash(plan.status === "submitted" ? plan.submitted_hash ?? null : null);
    setSavedHash(plan.saved_hash ?? null);
    setPassBalance(balance);
    setCoveredByPass(coveredDates.has(tomorrowISO));

    // Fetch reschedule origin data, previous actions/comments, checklist
    // items, and attachments for all goals together — none of these four
    // depend on each other, only on goalIds. Checklist/attachments keep
    // their own error isolation (a missing/misconfigured table there
    // shouldn't take down the whole goals list).
    const goalIds = dbGoals.map(g => g.id).filter(Boolean) as string[];
    let rescheduleOrigins: Record<string, { from_date: string; reason: string | null }> = {};
    let notesMap: Record<string, any[]> = {};
    let orphanIds = new Set<string>();
    let movedIds = new Set<string>();

    if (goalIds.length > 0) {
      const [reschedulesResult, notesResult, checklistResult, attachmentsResult, moved] = await Promise.all([
        supabase
          .from("goal_reschedules")
          .select("from_goal_id, materialized_goal_id, from_date, reason")
          .in("materialized_goal_id", goalIds)
          .eq("materialized", true),
        // Goes through getNotesForGoals (get_goal_notes RPC), not a plain
        // table query, so an assigned-out goal's timeline also includes the
        // recipient's own logged actions on their separate copy.
        getNotesForGoals(goalIds).catch((e) => {
          console.error("Failed to load goal notes", e);
          return {} as Record<string, any[]>;
        }),
        getChecklistItemsForGoals(goalIds).catch((e) => {
          console.error("Failed to load checklist items", e);
          return {} as Record<string, ChecklistItem[]>;
        }),
        getAttachmentsForGoals(goalIds).catch((e) => {
          console.error("Failed to load attachments", e);
          return {} as Record<string, GoalAttachment[]>;
        }),
        movedAwayIds(supabase, dbGoals),
      ]);
      movedIds = moved;

      reschedulesResult.data?.forEach((item) => {
        if (item.materialized_goal_id) {
          rescheduleOrigins[item.materialized_goal_id] = {
            from_date: item.from_date,
            reason: item.reason,
          };
        }
      });

      // A materialized continuation whose own source has since been
      // resolved (completed/canceled) gets auto-canceled by
      // cancelOrphanedReschedules -- it must stay in the database for
      // history, but never show as active, actionable work on the future
      // day it was materialized onto. Re-derives the same structural
      // signal cancelOrphanedReschedules itself used to cancel it
      // (lineage + source status), rather than tracking a separate flag;
      // an ordinary, independently user-canceled Task never matches an
      // edge here and is untouched.
      const canceledIds = new Set(dbGoals.filter((g) => g.status === "canceled").map((g) => g.id));
      const candidateEdges = (reschedulesResult.data ?? []).filter(
        (e) => e.materialized_goal_id && canceledIds.has(e.materialized_goal_id)
      );
      if (candidateEdges.length > 0) {
        const sourceIds = [...new Set(candidateEdges.map((e) => e.from_goal_id))];
        const { data: sourceRows } = await supabase.from("goals").select("id, status").in("id", sourceIds);
        const sourceStatusById = new Map((sourceRows ?? []).map((g) => [g.id, g.status as string]));
        orphanIds = findOrphanedContinuationIds(candidateEdges, sourceStatusById);
      }

      notesMap = notesResult;
      setGoalComments(notesMap);
      setChecklistItems(checklistResult);
      setAttachments(attachmentsResult);
    }

    // Attach reschedule origin to goals -- excluding auto-canceled orphan
    // continuations entirely, AND any row that is already canceled in its
    // own right (e.g. the recipient's current continuation canceled
    // directly via cancel_goal_assignment, which has nothing to do with
    // this row's own reschedule SOURCE being resolved, so orphanIds never
    // catches it). Both cases stay in the database (and Calendar/history
    // views) but never render as an active Commitment here, and never
    // count toward totals/validation/submission below, all of which are
    // derived from this `goals` state.
    const goalsWithOrigin = dbGoals
      .filter((g) => !orphanIds.has(g.id) && !movedIds.has(g.id) && g.status !== "canceled")
      .map(g => ({
        ...g,
        rescheduled_from_date: rescheduleOrigins[g.id]?.from_date || null,
        reschedule_reason: rescheduleOrigins[g.id]?.reason || null,
      }));

    // Attach comments to goals using notesMap (not state which is stale)
    const goalsWithData = goalsWithOrigin.map(g => ({
      ...g,
      previous_actions: notesMap[g.id] || [],
    }));

    // Excluded orphans (and now already-canceled rows, same reasoning) are
    // left out of the tracked id set too, so the next autosave's
    // delete-diff (toDelete in persistGoals) never mistakes their absence
    // from `goals` state for the user having deleted them -- they must
    // never be deleted, only hidden. Derived from goalsWithOrigin's own
    // ids rather than re-filtering goalIds a second time, since that list
    // already applied both exclusions above.
    originalIdsRef.current = new Set(goalsWithOrigin.map((g) => g.id).filter(Boolean) as string[]);
    const shown = originalIdsRef.current;
    hiddenIdsRef.current = new Set(goalIds.filter((id) => !shown.has(id)));

    const rows = compactForUI(goalsWithData);
    setGoals(rows);
    lastSavedHashRef.current = computeHashForSave(rows);

    if (!silent) setLoading(false);
  }

  useEffect(() => {
    refresh().catch((e) => {
      setMsg(e?.message ?? t("tomorrow.failedLoad"));
      setLoading(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tomorrowISO]);

  // Today's closed/reviewed state can change in another tab or on the Today
  // page; re-read the canonical eligibility whenever this page comes back
  // into view so Submit unlocks without recreating the plan.
  useEffect(() => {
    function recheck() {
      if (document.visibilityState === "hidden") return;
      isYesterdayReviewed()
        .then(setSubmitEligible)
        .catch(() => {});
    }
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, []);

  useEffect(() => {
    getSuggestedTemplatesForDate(tomorrowISO)
      .then(setSuggestedTemplates)
      .catch(() => {});
    // Silent if the bills tables don't exist yet -- no suggestions, no error.
    getSuggestedBillReminders(tomorrowISO)
      .then(setSuggestedBills)
      .catch(() => {});
    // Same: silent if the subscriptions tables don't exist yet.
    getSuggestedSubscriptionReminders(tomorrowISO)
      .then(setSuggestedSubs)
      .catch(() => {});
    // Payment reminders are auto-created (not a tap-to-add suggestion like
    // templates) -- explicit user call. Silently creates whatever's due,
    // then refreshes so it shows up in the goal list, with a one-line
    // notice so a goal appearing unprompted doesn't look like a bug.
    ensurePaymentReminderGoals(tomorrowISO)
      .then((created) => {
        if (created.length > 0) {
          refresh({ silent: true });
          setMsg(t("tomorrow.paymentGoalsAdded", { names: created.map((a) => a.name).join(", ") }));
        }
      })
      .catch(() => {});
  }, [tomorrowISO]);

  async function handleAddSuggestedBill(s: BillSuggestion) {
    const key = billSuggestionKey(s.bill.id, s.dueDate);
    if (addingBillKey) return;
    setAddingBillKey(key);
    try {
      await addGoalFromBill(s, tomorrowISO);
      setSuggestedBills((prev) => prev.filter((x) => billSuggestionKey(x.bill.id, x.dueDate) !== key));
      await refresh({ silent: true });
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      setMsg(typeof message === "string" && message ? message : t("tomorrow.failedAddSuggestedTask"));
    } finally {
      setAddingBillKey(null);
    }
  }

  async function handleAddSuggestedSubscription(s: SubscriptionSuggestion) {
    const key = subscriptionSuggestionKey(s.subscription.id, s.event, s.date);
    if (addingSubKey) return;
    setAddingSubKey(key);
    try {
      await addGoalFromSubscription(s, tomorrowISO);
      setSuggestedSubs((prev) => prev.filter((x) => subscriptionSuggestionKey(x.subscription.id, x.event, x.date) !== key));
      await refresh({ silent: true });
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      setMsg(typeof message === "string" && message ? message : t("tomorrow.failedAddSuggestedTask"));
    } finally {
      setAddingSubKey(null);
    }
  }

  async function handleAddSuggestedTemplate(template: RecurringGoalTemplate) {
    if (addingTemplateId) return;
    setAddingTemplateId(template.id);
    try {
      await addGoalFromTemplate(template, tomorrowISO);
      setSuggestedTemplates((prev) => prev.filter((t2) => t2.id !== template.id));
      await refresh({ silent: true });
    } catch (e: any) {
      setMsg(e?.message ?? t("tomorrow.failedAddSuggestedTask"));
    } finally {
      setAddingTemplateId(null);
    }
  }

  /**
   * "Cover this day in advance" — same use_streak_pass RPC as the past-day
   * flow on /standup/date/[date]. Covering the day means it'll never
   * actually be reviewed, so any content already drafted for it is
   * automatically rescheduled to the day after (via the same
   * rescheduleGoalToDate/goal_reschedules mechanism a manual reschedule
   * uses) before the pass itself is spent — nothing is left silently
   * stranded on a day that'll auto-close with no review.
   */
  async function handleUseStreakPass() {
    if (!planId || usingPass || coveredByPass) return;

    const savedRows = await persistGoals(true);
    const draftGoalsWithContent = savedRows.filter(
      (g): g is DraftGoal & { id: string } => !!g.id && (g.title ?? "").trim().length > 0
    );
    const dayAfterISO = toISODate(addDays(new Date(`${tomorrowISO}T00:00:00`), 1));

    const confirmKey =
      draftGoalsWithContent.length > 0 ? "datePage.confirmUseStreakPassAdvanceWithDrafts" : "datePage.confirmUseStreakPassAdvance";
    if (
      !window.confirm(
        t(confirmKey, {
          count: passBalance?.available ?? 0,
          date: formatDateDisplay(tomorrowISO),
          goalCount: draftGoalsWithContent.length,
          nextDate: formatDateDisplay(dayAfterISO),
        })
      )
    ) {
      return;
    }

    setUsingPass(true);
    setMsg(null);
    try {
      // Sequential, not Promise.all — each call inserts into
      // goal_reschedules and can trigger materialization (see
      // rescheduleGoalToDate), so keeping these one-at-a-time avoids
      // racing that against itself for more than one drafted goal.
      for (const g of draftGoalsWithContent) {
        await rescheduleGoalToDate({
          goal: g as unknown as Goal,
          toDateISO: dayAfterISO,
          reason: t("tomorrow.autoRescheduledForPassReason"),
        });
      }

      await useStreakPass(planId);
      await refresh({ silent: true });
      setMsg(t("datePage.streakPassUsed"));
    } catch (e: any) {
      setMsg(e?.message ?? t("datePage.failedUseStreakPass"));
    } finally {
      setUsingPass(false);
    }
  }

  async function handleAssignGoal(goalId: string, recipientId: string) {
    if (assigningGoalIds.has(goalId)) return;
    setAssigningGoalIds((prev) => new Set(prev).add(goalId));
    setAssignError(null);
    try {
      await createGoalAssignment(goalId, recipientId, assignTypeByGoalId[goalId] ?? "exclusive");
      await refreshGoalAssignments();
      notifyNotificationsUpdated();
    } catch (e: any) {
      setAssignError(e?.message ?? t("goalAssign.failed"));
    } finally {
      setAssigningGoalIds((prev) => {
        const next = new Set(prev);
        next.delete(goalId);
        return next;
      });
    }
  }

  function addMoreGoal() {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    setGoals((prev) => {
      if (prev.length >= MAX_GOALS) {
        setMsg(t("tomorrow.maxGoals", { max: MAX_GOALS }));
        return prev;
      }
      const nextIndex = prev.length;
      const next = [
        ...prev,
        { title: "", sort_order: nextIndex, priority: DEFAULT_PRIORITY },
      ];
      setPendingFocusIndex(nextIndex);
      return next;
    });
  }

  // Goal Engine Phase 4B — "+ Add Task" nested inside a Goal card. Exact
  // mirror of addMoreGoal() above, the only difference is the new row
  // starts pre-linked to that Goal. inputRefs/pendingFocusIndex are plain
  // index-keyed arrays/state, not tied to DOM position, so the usual
  // focus-the-new-row behavior works identically even though this row
  // renders inside a Goal card instead of the flat list.
  function addTaskLinkedToGoal(outcomeGoalId: string) {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    setGoals((prev) => {
      if (prev.length >= MAX_GOALS) {
        setMsg(t("tomorrow.maxGoals", { max: MAX_GOALS }));
        return prev;
      }
      const nextIndex = prev.length;
      const next = [
        ...prev,
        { title: "", sort_order: nextIndex, priority: DEFAULT_PRIORITY, outcome_goal_id: outcomeGoalId },
      ];
      setPendingFocusIndex(nextIndex);
      return next;
    });
  }

  // Quick Add from Goals' Task picker — lazily loads every still-open
  // conceptual Task under this Goal (across every day, reschedule chains
  // already collapsed to one entry each by getConceptualTasksByOutcomeGoalIds)
  // the first time its dropdown opens, same one-fetch-then-cache pattern
  // GoalChecklist's "Load from a list" uses. Re-fetched on every open
  // rather than once globally, so a Task added/rescheduled elsewhere while
  // this page is open is reflected next time the picker is reopened.
  async function openQuickAddPicker(outcomeGoalId: string) {
    const next = openQuickAddGoalId === outcomeGoalId ? null : outcomeGoalId;
    setOpenQuickAddGoalId(next);
    if (!next) return;

    setQuickAddLoadingGoalId(outcomeGoalId);
    try {
      const tasks = await getConceptualTasksByOutcomeGoalIds([outcomeGoalId]);
      // "Eligible/open" — not resolved. completed/canceled/attempted Tasks
      // are done; everything else (not_started/in_progress/blocked, or a
      // postponed terminal whose reschedule hasn't materialized yet) still
      // needs doing somewhere and is worth offering here.
      const open = tasks.filter(
        (ct) => !["completed", "canceled", "attempted"].includes(ct.terminal.status)
      );
      setQuickAddTasksByGoalId((prev) => ({ ...prev, [outcomeGoalId]: open }));
    } catch {
      setQuickAddTasksByGoalId((prev) => ({ ...prev, [outcomeGoalId]: [] }));
    } finally {
      setQuickAddLoadingGoalId(null);
    }
  }

  // Brings an existing open Task (currently live on some OTHER day) onto
  // tomorrow's plan without duplicating it — reuses rescheduleGoalToDate,
  // the exact same goal_reschedules/materialize path a manual reschedule
  // or the streak-pass advance-use flow already uses elsewhere in this
  // file, rather than a second, parallel scheduling mechanism. The
  // original row is marked postponed and a new continuation row is
  // materialized for tomorrow, preserving the Task's identity/history —
  // never a blind clone of the existing row.
  async function addExistingTaskToTomorrow(task: ArchivedGoal) {
    if (addingExistingTaskId) return;
    setAddingExistingTaskId(task.id);
    try {
      await rescheduleGoalToDate({
        goal: task,
        toDateISO: tomorrowISO,
        reason: t("tomorrow.quickAddPickerRescheduleReason"),
      });
      await refresh({ silent: true });
      setOpenQuickAddGoalId(null);
    } catch (e: any) {
      setMsg(e?.message ?? t("tomorrow.quickAddPickerAddFailed"));
    } finally {
      setAddingExistingTaskId(null);
    }
  }

  // Tools -> Goals Phase 1: "Hide from Quick Add" -- a pure display
  // preference (see hidden_from_quick_add's own type comment), never a
  // status/type change and never touches this Goal's Tasks. Persists via
  // setOutcomeGoalQuickAddHidden, then updates local state directly
  // (rather than a full refetch) so the Goal's chip disappears from this
  // render immediately -- same optimistic-local-update shape as the rest
  // of this page's own outcomeGoals mutations.
  async function handleHideGoalFromQuickAdd(goalId: string) {
    setOpenQuickAddGoalId(null);
    try {
      await setOutcomeGoalQuickAddHidden(goalId, true);
      setOutcomeGoals((prev) =>
        prev.map((g) => (g.id === goalId ? { ...g, hidden_from_quick_add: true } : g))
      );
    } catch (e: any) {
      setMsg(e?.message ?? t("tomorrow.quickAddHideFailed"));
    }
  }

  // Goal titles are editable textareas, not inputs, so a long auto-generated
  // title (e.g. a payment reminder's "Pay X — $Y min due Z") wraps instead
  // of silently scrolling off the visible width. Grows to fit its content
  // on every keystroke (onChange) and whenever a title changes from outside
  // typing too, e.g. a goal arriving via refresh() (the effect below).
  function autoResizeTextarea(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }

  useEffect(() => {
    inputRefs.current.forEach(autoResizeTextarea);
  }, [goals]);

  function onGoalKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>, idx: number) {
    const isEnter = e.key === "Enter" || e.key === "NumpadEnter";
    if (!isEnter) return;
    if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
    if (submitting) return;
    if (planStatus === "locked") return;

    e.preventDefault();
    skipNextBlurAutosaveRef.current = true;

    const isLast = idx === goals.length - 1;
    if (isLast) {
      if (goals.length >= MAX_GOALS) {
        setMsg(t("tomorrow.maxGoals", { max: MAX_GOALS }));
        return;
      }
      addMoreGoal();
    } else {
      setPendingFocusIndex(idx + 1);
    }
  }

  // Returns the authoritative, id-bearing goal rows -- callers that need to
  // know for certain every typed title has a real id (e.g. before deciding
  // whether a whole-day reschedule is needed) should use this return value
  // rather than the `goals` state var, which may still be a render behind
  // regardless of the await above it.
  async function persistGoals(silent?: boolean): Promise<DraftGoal[]> {
    if (!planId) return goalsRef.current;
    if (planStatus === "locked") return goalsRef.current;
    if (autosaveInFlightRef.current) return goalsRef.current;

    const compacted = compactForSave(goalsRef.current);

    const currentHash = computeHashForSave(compacted);
    if (currentHash === lastSavedHashRef.current) {
      if (!silent) setMsg(t("tomorrow.noChanges"));
      return goalsRef.current;
    }

    autosaveInFlightRef.current = true;
    if (!silent) setSubmitting(true);

    try {
      const toSave = compacted
        .map((g) => ({
          ...g,
          title: (g.title ?? "").trim(),
          priority:
            typeof g.priority === "number" && Number.isFinite(g.priority)
              ? g.priority
              : DEFAULT_PRIORITY,
        }))
        .filter((g) => g.title.length > 0);

      const currentIds = new Set(
        toSave.map((g) => g.id).filter(Boolean) as string[]
      );

      const toDelete: string[] = [];
      for (const id of originalIdsRef.current) {
        if (!currentIds.has(id)) toDelete.push(id);
      }

      if (toDelete.length > 0) {
        await Promise.all(
          toDelete.map(async (id) => {
            try {
              await deleteGoal(id);
            } catch {}
          })
        );
      }

      const saved = await withoutMovedRows(supabase, await upsertGoals(planId, toSave), hiddenIdsRef.current);

      originalIdsRef.current = new Set(
        saved.map((g) => g.id).filter(Boolean) as string[]
      );

      const rows = compactForUI(saved);
      setGoals(rows);
      lastSavedHashRef.current = computeHashForSave(rows);

      if (!silent) {
        setMsg(planStatus === "submitted" ? t("tomorrow.changesSaved") : t("tomorrow.saved"));
      } else {
        const savedCheck = t("tomorrow.savedCheck");
        setMsg(savedCheck);
        window.setTimeout(
          () => setMsg((m) => (m === savedCheck ? null : m)),
          900
        );
      }
      return rows;
    } catch (e: any) {
      setMsg(e?.message ?? t("tomorrow.saveFailed"));
      return goalsRef.current;
    } finally {
      autosaveInFlightRef.current = false;
      if (!silent) setSubmitting(false);
    }
  }

  // TASK-IMPORT-01C: whatever is still waiting to autosave is saved before the import pop-up opens.
  async function flushDraftForImport(): Promise<boolean> {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    for (let i = 0; i < 80 && autosaveInFlightRef.current; i++) await new Promise((r) => setTimeout(r, 100));
    if (!planId || planStatus === "locked") return true;
    const rows = await persistGoals(true); // on failure it keeps the draft and returns it unsaved
    // The saved hash covers the rows as shown (blank boxes included) after a save, and only the filled ones when nothing needed saving.
    return [rows, compactForSave(rows)].some((x) => computeHashForSave(x) === lastSavedHashRef.current);
  }

  function scheduleAutoSave() {
    if (!planId) return;
    if (planStatus === "locked") return;
    if (submitting) return;
    if (priorityChangeInProgressRef.current) return;

    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      setDraftSaving(true);
      persistGoals(true)
        .catch(() => {})
        .finally(() => setDraftSaving(false));
    }, 450);
  }

  // Goal Engine Final V1 integration fix: Link to Goal / Move / Make
  // Standalone all change an EXISTING Task's outcome_goal_id -- that can
  // no longer go through plain setGoals()+scheduleAutoSave() (which
  // defers to persistGoals()'s generic upsertGoals() UPDATE branch,
  // deliberately never touching outcome_goal_cycle_id -- see
  // reassignTaskOutcomeGoal's own doc comment in db.ts for why that
  // protection must stay intact for ordinary edits). This writes both
  // columns together immediately, and only updates local state once
  // that write actually succeeds -- never leaving the picker's local
  // selection showing a new Goal the database rejected (e.g. a Recurring
  // Goal missing its own recurrence config, which fails clearly instead
  // of silently attaching with no cycle). Uses tomorrowISO directly --
  // this page's own fixed plan date, never inferred from recurrence
  // configuration.
  async function handleReassignGoal(idx: number, taskId: string, newOutcomeGoalId: string | null) {
    setOpenGoalPickerId(null);
    try {
      const result = await reassignTaskOutcomeGoal({ taskId, newOutcomeGoalId, planDateISO: tomorrowISO });
      setGoals((prev) =>
        prev.map((x, i) =>
          i === idx
            ? { ...x, outcome_goal_id: result.outcome_goal_id, outcome_goal_cycle_id: result.outcome_goal_cycle_id }
            : x
        )
      );
      scheduleAutoSave();
    } catch (e: any) {
      setMsg(e?.message ?? t("tomorrow.saveFailed"));
    }
  }

  async function saveDraftOrChanges() {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    await persistGoals(false);
  }

  async function onSubmitPlan() {
    if (!planId) {
      setMsg(t("tomorrow.missingPlanId"));
      return;
    }
    if (planStatus === "locked") return;
    // Re-submission after edits is allowed; only the EXACT already-submitted
    // plan is refused.
    if (
      submittedHash !== null &&
      computeHashForSave(compactForSave(goalsRef.current)) === submittedHash &&
      lastSavedHashRef.current === submittedHash
    ) {
      setMsg(t("tomorrow.alreadySubmitted"));
      return;
    }

    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    autosaveInFlightRef.current = false;

    setMsg(null);
    setSubmitError(null);

    // compactForSave is position-agnostic now -- its length IS the total
    // non-empty Commitment count, regardless of which slots they sit in.
    const compacted = compactForSave(goals);
    if (compacted.length < 3) {
      setMsg(t("tomorrow.needThreeGoals"));
      return;
    }

    setSubmitting(true);

    try {
      const toSave = compacted
        .map((g) => ({
          ...g,
          title: (g.title ?? "").trim(),
          priority:
            typeof g.priority === "number" && Number.isFinite(g.priority)
              ? g.priority
              : DEFAULT_PRIORITY,
        }))
        .filter((g) => g.title.length > 0);

      // The hash recorded as "submitted" must describe exactly what is
      // persisted: it has to equal the last saved state (every row already
      // carries its real id), or a not-yet-saved row would be certified.
      const submitHash = computeHashForSave(compacted);
      if (submitHash !== lastSavedHashRef.current) {
        setMsg(t("tomorrow.pressSaveFirst"));
        return;
      }

      await upsertGoals(planId, toSave);
      await submitPlan(planId, submitHash);

      const planningResult = await awardPlanningPoints(planId, 5);
      if (planningResult?.success) notifyPointsUpdated();

      await refresh({ silent: true });
      // No success banner: the Submit control itself turns green.
      setSubmitFlash(true);
      window.setTimeout(() => setSubmitFlash(false), 1600);
    } catch (e: any) {
      setMsg(e?.message ?? t("tomorrow.submitFailed"));
      setSubmitError(e?.message ?? t("tomorrow.submitFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  // Submit slider's completion handler -- the ONLY thing it adds to
  // onSubmitPlan() is ordering: it lets an in-flight autosave finish (and
  // its saved rows commit to state) before calling the canonical submit,
  // so the two never overlap, and ignores a second completion while one
  // is already running. Eligibility/3-10 rules stay entirely inside
  // onSubmitPlan() and the slider's own disabled gate (canSubmit).
  async function submitViaSlider() {
    if (sliderSubmitInFlightRef.current || !canSubmitRef.current) return;
    sliderSubmitInFlightRef.current = true;
    try {
      const deadline = Date.now() + 8000;
      let waited = false;
      while (autosaveInFlightRef.current && Date.now() < deadline) {
        waited = true;
        await new Promise((r) => setTimeout(r, 50));
      }
      if (waited) await new Promise((r) => setTimeout(r, 120));
      await onSubmitPlanRef.current();
    } finally {
      sliderSubmitInFlightRef.current = false;
    }
  }

  // Explicit "Save plan" press -- the first stage of the Tomorrow control.
  // Persistence is entirely the canonical saveDraftOrChanges() (which
  // clears the autosave timer and runs persistGoals(false)); this only
  // (1) lets any in-flight autosave finish first so persistGoals() doesn't
  // bail on its own in-flight guard, and (2) decides afterwards whether the
  // save really persisted, since persistGoals() swallows its own errors:
  // it did if the plan was already clean beforehand (nothing to write) or
  // if lastSavedHashRef actually moved. Only then is the explicit latch set.
  async function explicitSavePlan() {
    if (explicitSaving || submitting || totalGoalsFilled < 3) return;
    setExplicitSaving(true);
    setSaveFailed(false);
    try {
      const deadline = Date.now() + 8000;
      while (autosaveInFlightRef.current && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const wasClean = computeHashForSave(compactForSave(goalsRef.current)) === lastSavedHashRef.current;
      const before = lastSavedHashRef.current;
      await saveDraftOrChanges();
      if (planId && (wasClean || lastSavedHashRef.current !== before)) {
        // Persist the acceptance checkpoint for the exact persisted state.
        const hashToRecord = lastSavedHashRef.current;
        await markPlanSaved(planId, hashToRecord);
        setSavedHash(hashToRecord);
      } else {
        setSaveFailed(true);
      }
    } catch {
      setSaveFailed(true);
    } finally {
      setExplicitSaving(false);
    }
  }

  async function removeGoal(idx: number) {
    const g = goals[idx];

    // deleteGoal() (db.ts) now blocks a hard delete that would destroy
    // reschedule/assignment history (GoalDeleteBlockedError). Checked
    // BEFORE touching UI state (was previously removed from `goals`
    // optimistically, then deleted with the result silently swallowed)
    // specifically so a blocked delete leaves the card visible with a
    // clear reason instead of vanishing from the screen while the row
    // actually survives untouched in the database.
    if (g.id) {
      try {
        await deleteGoal(g.id);
      } catch (e: any) {
        setMsg(e?.message ?? t("today.failedDeleteGoal"));
        return;
      }
    }

    // Every position uses the same removal semantics -- no slot is
    // structurally protected. Deletes the row outright (and its DB
    // record, if it has one). If this drops the plan below 3 real
    // Commitments, removal still proceeds; the plan just becomes
    // temporarily unsubmittable until another Commitment is added --
    // canSubmit (count-based) enforces that, not removeGoal.
    setGoals((prev) =>
      prev
        .filter((_, i) => i !== idx)
        .map((x, i) => ({ ...x, sort_order: i }))
    );

    scheduleAutoSave();
  }

  async function submitNote(goalId: string, idx: number) {
    const text = (noteDraft[goalId] ?? "").trim();
    if (!text) return;
    setSavingNote((prev) => ({ ...prev, [goalId]: true }));
    try {
      await addGoalNote(goalId, text);
      const byGoal = await getNotesForGoals([goalId]);
      setGoals((prev) =>
        prev.map((g, i) => (i === idx ? { ...g, previous_actions: byGoal[goalId] ?? [] } : g))
      );
      setNoteDraft((prev) => ({ ...prev, [goalId]: "" }));
    } catch (e: any) {
      setMsg(e?.message ?? t("tomorrow.failedAddNote"));
    } finally {
      setSavingNote((prev) => ({ ...prev, [goalId]: false }));
    }
  }

  if (loading) {
    return <PageLoadingState label={t("tomorrow.loading")} />;
  }

  const locked = planStatus === "locked";

  const normalized = normalizeGoals(goals);

  // Display order only — P1 always sorts to the top, then P2, etc. No
  // position in the underlying `goals` array is structurally special;
  // every handler below still receives originalIdx, a true index into
  // `goals`, so dragging, priority changes, and removal all keep working
  // exactly as before — only where each row visually renders changes.
  // See goalLogic.test.ts for the sort behavior itself.
  const sortedForDisplay = sortGoalsForDisplay(goals);

  // A Commitment is any non-empty Task, regardless of priority or
  // position — the locked 3-10 model. Priority (P1-P5) is ranking
  // metadata only and never gates submission.
  const totalGoalsFilled = normalized.filter((g) => (g.title ?? "").trim().length > 0).length;

  const canSubmit =
    !!planId && !locked && totalGoalsFilled >= 3 && !submitting && submitEligible;

  const canAddMore = !locked && !submitting && goals.length < MAX_GOALS;

  // Mirrors persistGoals()'s own "anything to save?" check so the Save
  // button's state always matches what a click on it would actually do --
  // computed at render time (not a ref) so typing immediately flips it
  // active instead of waiting for the debounced autosave to catch up.
  const isDirty = computeHashForSave(compactForSave(goals)) !== lastSavedHashRef.current;

  // The explicit save is only valid for the exact plan state it saved:
  // any later edit makes the plan dirty (or, once autosave catches up,
  // moves lastSavedHashRef off savedHash), which drops the latch
  // and re-locks the slider until Save plan is pressed again.
  const planLatched =
    totalGoalsFilled >= 3 && savedHash !== null && !isDirty && savedHash === lastSavedHashRef.current;
  const glassState: "locked" | "save" | "saving" | "saved" = explicitSaving
    ? "saving"
    : totalGoalsFilled < 3
    ? "locked"
    : planLatched
    ? "saved"
    : "save";
  const sliderReady = planLatched && canSubmit && !(submittedHash !== null && computeHashForSave(compactForSave(goals)) === submittedHash);

  // Acceptance model. submittedHash (persisted) is the one source of truth
  // for "what was last explicitly submitted"; autosave never touches it.
  //  - exactSubmitted: the plan on screen AND in the database is exactly
  //    the submitted plan -> Submit shows green.
  //  - changedSinceSubmit: a plan was submitted, and the current one is
  //    different (added / edited / removed / reordered) -> needs
  //    Save -> Submit again. A plan with no recorded hash (never submitted,
  //    or submitted before tracking existed) is NOT "changed"; it is just
  //    an ordinary draft.
  const exactSubmitted =
    submittedHash !== null &&
    computeHashForSave(compactForSave(goals)) === submittedHash &&
    lastSavedHashRef.current === submittedHash;
  const changedSinceSubmit = submittedHash !== null && !exactSubmitted;
  // Presentation tones handed to GlassSlider (it only renders them).
  const saveTone: SliderTone =
    explicitSaving
      ? "yellow"
      : totalGoalsFilled < 3
      ? "red"
      : planLatched
      ? "latched"
      : changedSinceSubmit
      ? "pulse"
      : "yellow";
  // Saved and complete, but the canonical eligibility gate
  // (submitEligible = Today closed/reviewed, from isYesterdayReviewed) is
  // the only thing still locking Submit.
  const waitingOnToday = !submitEligible && planLatched && totalGoalsFilled >= 3 && !exactSubmitted && !locked;
  const submitTone: SliderTone =
    exactSubmitted && totalGoalsFilled >= 3
      ? "green"
      : sliderReady
      ? "yellow"
      : waitingOnToday
      ? "standby"
      : changedSinceSubmit && totalGoalsFilled >= 3 && !planLatched
      ? "pulse"
      : "dimRed";

  onSubmitPlanRef.current = onSubmitPlan;
  canSubmitRef.current = sliderReady;

  const goalsProgressPercent = Math.min(100, Math.round((totalGoalsFilled / MAX_GOALS) * 100));

  // Goal Engine Phase 4B — the per-task card, extracted verbatim out of
  // what used to be a single inline .map() callback so it can be called
  // from three places (the unchanged flat/editMode list, each active
  // Goal's nested task list, and the standalone-tasks list) without a
  // second copy of this markup ever existing. `cardNumber` replaces the
  // old `displayIdx + 1` (now computed per-section instead of globally --
  // a continuous 1..N badge across multiple Goal cards plus a standalone
  // section wouldn't read sensibly once the list is grouped).
  function renderTaskCard(args: { g: DraftGoal; originalIdx: number }, cardNumber: number) {
    const key = args.g.id ?? null;
    // Collapsed row (presentation only).
    if (key && collapsedKeys.has(key) && fullScreenKey !== key) {
      return renderCollapsedCard(args, cardNumber, key);
    }
    const card = renderTaskCardInner(args, cardNumber);
    if (!key || fullScreenKey !== key) return card;
    // Full screen: the card moves into the overlay; its slot keeps its height
    // so nothing behind it reflows. Exit is the card's own purple chamber.
    return (
      <Fragment key={key}>
        <div aria-hidden="true" style={{ height: fsSpacerPxRef.current }} />
        {createPortal(
          <div className="goal-fs-overlay" data-goal-fs>
            <div className="goal-fs-inner">{card}</div>
          </div>,
          document.body
        )}
      </Fragment>
    );
  }

  function renderCollapsedCard(
    { g, originalIdx }: { g: DraftGoal; originalIdx: number },
    cardNumber: number,
    key: string
  ) {
    const p =
      typeof g.priority === "number" && Number.isFinite(g.priority) ? g.priority : DEFAULT_PRIORITY;
    const opt = getPriorityMeta(p);
    const assignment = assignedOutByGoalId.get(key);
    const isExclusive = assignment?.assignmentType === "exclusive" && assignment.status === "accepted";
    const removable = !locked && !isExclusive;
    return (
      <div key={key} className="goal-row-done-collapsed-wrap" data-goal-id={key}>
        <GoalNumberOrb number={cardNumber} />
        <GoalCardControls
          groupLabel={t("goalCard.controls")}
          collapsed
          expand={{ label: t("today.openFullScreen") }}
          collapse={{ label: t("today.restoreCard"), onClick: () => toggleCollapsedCard(key) }}
          close={{
            label: (p >= 1 && p <= 3) ? t("tomorrow.clearPriorityTask") : t("tomorrow.removeTask"),
            onClick: removable ? () => setRemoveTarget({ idx: originalIdx, title: g.title ?? "" }) : undefined,
            disabled: submitting,
          }}
        />
        <div
          className="goal-row goal-row-done-collapsed"
          style={{ "--p-color": opt.color, position: "relative", cursor: "default" } as React.CSSProperties}
        >
          <div className="flex flex-col goal-collapsed-title-wrap" style={{ minWidth: 0, paddingLeft: "30px" }}>
            <div className="goal-done-title flex-1 text-left text-white/70 text-base truncate" style={{ minWidth: 0 }}>
              {(g.title ?? "").trim() || "—"}
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderTaskCardInner(
    { g, originalIdx }: { g: DraftGoal; originalIdx: number },
    cardNumber: number
  ) {
    const idx = originalIdx;
    const cardKey = g.id ?? null;
    const isFullScreen = !!cardKey && fullScreenKey === cardKey;
    const p =
      typeof g.priority === "number" && Number.isFinite(g.priority)
        ? g.priority
        : DEFAULT_PRIORITY;
    const opt = getPriorityMeta(p);
    // Set once this goal has been assigned out to a connection
    // (and they haven't declined) — shows the recipient's live
    // status either way. "shared" always stays fully editable.
    // "exclusive" only locks these still-being-drafted fields once
    // the recipient has actually accepted — while pending, nothing
    // has been handed off yet. Locking title/time/priority for
    // exclusive here (unlike Today, which only locks checklist/
    // attachments/link/priority) matters because these fields are
    // still live-editable up until submission -- continuing to
    // edit them after acceptance would silently diverge from the
    // frozen snapshot the recipient already has, since assignment
    // never re-syncs.
    const assignment = g.id ? assignedOutByGoalId.get(g.id) : undefined;
    const received = g.id ? receivedByGoalId.get(g.id) : undefined;
    const isExclusive = assignment?.assignmentType === "exclusive" && assignment.status === "accepted";

    return (
      <div key={g.id ?? `row-${idx}`}>
        {/* Goal row with drag-drop support */}
        <div
          draggable={editMode && !locked && !submitting}
          onDragStart={() => handleDragStart(idx)}
          onDragOver={(e) => handleDragOver(e, idx)}
          onDragEnd={handleDragEnd}
          data-goal-id={g.id}
          className={`goal-row${g.id === highlightGoalId ? " post-card-highlight" : ""}`}
          // Phase 8B: reuses the exact "quiet" edge-weight tier
          // Phase 7B already built for Today's P3 cards (see
          // globals.css) -- P3/amber reads louder than every other
          // priority at the shared border-mix ratio purely because
          // its hue has much higher perceived luminance, not
          // because P3 is meant to outweigh P1/P2. Tomorrow never
          // had this attribute wired in, so its P3 cards had the
          // same un-corrected imbalance Today's did before Phase
          // 7B. No new CSS -- same tier, same class, just applied
          // here too.
          data-edge-weight={p === 3 ? "quiet" : undefined}
          style={{
            "--p-color": (p >= 1 && p <= 3) ? opt.color : "rgba(var(--tint-rgb),0.2)",
            cursor: editMode ? "move" : "default",
            opacity: draggedIdx === idx ? 0.5 : 1,
          } as React.CSSProperties}
        >
          {/* Drag handle */}
          {editMode && (
            <div
              className="absolute left-2 top-1/2 -translate-y-1/2 text-3xl pointer-events-none"
              style={{ color: "rgba(var(--tint-rgb),0.3)" }}
            >
              ⋮⋮
            </div>
          )}

          {/* Number badge — a small corner tag flush with the card's
              own top-left border/radius, instead of a free-floating
              circle competing with the goal title for horizontal space. */}
          <GoalNumberOrb number={cardNumber} />
          {/* Mirrors the number badge on the opposite corner —
              moved here from an inline button next to the priority
              select, same as Today's goal-delete-corner-btn. */}
          {/* The shared window controls: purple full screen, green collapse
              (both presentation only), red -> confirmation -> the existing
              removeGoal, with its existing eligibility. */}
          <GoalCardControls
            groupLabel={t("goalCard.controls")}
            fullScreen={isFullScreen}
            pinned={isFullScreen}
            expand={{
              label: isFullScreen ? t("today.exitFullScreenTitle") : t("today.openFullScreen"),
              onClick: cardKey ? (isFullScreen ? closeFullScreen : () => openFullScreen(cardKey)) : undefined,
            }}
            collapse={{
              label: t("today.collapseCard"),
              onClick: cardKey && !isFullScreen ? () => toggleCollapsedCard(cardKey) : undefined,
            }}
            close={{
              label: (p >= 1 && p <= 3) ? t("tomorrow.clearPriorityTask") : t("tomorrow.removeTask"),
              onClick: !locked && !isExclusive ? () => setRemoveTarget({ idx, title: g.title ?? "" }) : undefined,
              disabled: submitting,
            }}
          />

          <div className="goal-row-body">
          <div className="goal-row-cols">
            {/* Goal — static, ~45% */}
            <div className="goal-row-title-col" style={{ flex: "1 1 40%", minWidth: "200px" }}>
              {/* Priority leads the title row as a compact tag directly
                  attached to the task — moved ahead of the (flexible,
                  stretching) title textarea instead of trailing after
                  it, so it reads as "this task's priority" rather than
                  a control stranded at the far edge of a wide row
                  (explicit user call, nested-card layout cleanup). Same
                  select/handler, only its position changed. */}
              <div className="flex items-start gap-2">
                <select
                  value={p}
                  disabled={locked || submitting || isExclusive}
                  onChange={(e) => {
                    priorityChangeInProgressRef.current = true;
                    const v = Number(e.target.value);
                    setGoals((prev) => applyPriorityChange(prev, idx, v));
                  }}
                  className="priority-select"
                  style={{
                    "--p-bg": opt.bg,
                    "--p-border": opt.border,
                    "--p-color": opt.color,
                    flexShrink: 0,
                    marginTop: "2px",
                  } as React.CSSProperties}
                >
                  {[1, 2, 3, 4, 5].map((v) => (
                    <option key={v} value={v}>
                      P{v}
                    </option>
                  ))}
                </select>
                <textarea
                  ref={(el) => {
                    inputRefs.current[idx] = el;
                    autoResizeTextarea(el);
                  }}
                  rows={1}
                  value={g.title ?? ""}
                  disabled={locked || submitting || isExclusive}
                  onKeyDown={(e) => onGoalKeyDown(e, idx)}
                  onBlur={() => {
                    if (skipNextBlurAutosaveRef.current) {
                      skipNextBlurAutosaveRef.current = false;
                      return;
                    }
                    if (priorityChangeInProgressRef.current) {
                      return;
                    }
                    scheduleAutoSave();
                  }}
                  onChange={(e) => {
                    setGoals((prev) =>
                      prev.map((x, i) =>
                        i === idx ? { ...x, title: e.target.value } : x
                      )
                    );
                    autoResizeTextarea(e.target);
                  }}
                  placeholder={t("tomorrow.taskPlaceholder", { p })}
                  className="goal-title-input flex-1 min-w-0 bg-transparent border-0 text-white text-xl font-medium placeholder:text-white/40 outline-none focus:placeholder:text-white/60 resize-none"
                  style={{ overflow: "hidden", lineHeight: 1.3 }}
                />
              </div>

              {/* Goal toolbar — Checklist/Files/Link/Exclusive-or-
                  Shared/Assign, redesigned into one integrated row
                  (was two separate rows of plain gray buttons).
                  Visual/layout only: every control below still
                  calls the exact same handlers as before. */}
              <div className="goal-toolbar">
                {g.id && (
                  <>
                    {assignment?.status === "accepted" && assigneeChecklistFor(assignment.id).state !== "unavailable" ? (
                      <AssigneeChecklist assigneeName={assignment.recipientDisplayName} entry={assigneeChecklistFor(assignment.id)} />
                    ) : (
                      <GoalChecklist
                        compact
                        goalId={g.id}
                        items={checklistItems[g.id] ?? []}
                        onItemsChange={(items) =>
                          setChecklistItems((prev) => ({ ...prev, [g.id as string]: items }))
                        }
                        readOnly={locked || isExclusive || assignment?.status === "accepted"}
                      />
                    )}
                    <GoalAttachments
                      compact
                      goalId={g.id}
                      items={attachments[g.id] ?? []}
                      onItemsChange={(items) =>
                        setAttachments((prev) => ({ ...prev, [g.id as string]: items }))
                      }
                      readOnly={locked || isExclusive}
                    />
                  </>
                )}
                {((g as any).link_url || !isExclusive) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isExclusive) {
                        if ((g as any).link_url) window.open((g as any).link_url, "_blank", "noopener,noreferrer");
                        return;
                      }
                      setShowLinkInput((prev) => ({ ...prev, [idx]: !prev[idx] }));
                    }}
                    className="btn btn-tint btn-teal goal-toolbar-btn"
                    title={(g as any).link_url ? (g as any).link_url : t("tomorrow.attachLink")}
                  >
                    {(g as any).link_url ? <Link2 size={13} /> : <Plus size={13} />}
                    <span className="goal-toolbar-label">{t("tomorrow.link")}</span>
                  </button>
                )}

                {/* Goal Engine Phase 3 — optional link to an
                    Outcome Goal. Same conn-card-menu dropdown
                    pattern as the Exclusive/Shared picker below,
                    single-select over active Outcome Goals plus a
                    "No Goal" clear option.
                    4C follow-up: only shown for a standalone Task
                    (no outcome_goal_id) -- once linked, the Task
                    renders inside its Goal card instead (Phase 4B),
                    where re-showing this same picker would be
                    redundant.
                    Goal Engine Final V1 fix: both options now go
                    through handleReassignGoal (resolves/clears
                    outcome_goal_cycle_id alongside outcome_goal_id in
                    one explicit write) instead of plain
                    setGoals()+scheduleAutoSave() -- see its own doc
                    comment above. */}
                {g.id && !(g as any).outcome_goal_id && (
                  <PortalDropdownMenu
                    open={openGoalPickerId === g.id}
                    onClose={() => setOpenGoalPickerId(null)}
                    anchorRef={goalPickerMenuRef}
                    panelClassName="conn-card-menu"
                    panelStyle={{ minWidth: "200px", maxWidth: "260px" }}
                    panel={
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            void handleReassignGoal(idx, g.id as string, null);
                          }}
                          className="conn-card-menu-item"
                          style={{ flexDirection: "column", alignItems: "flex-start", gap: "1px" }}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {t("tomorrow.goalPickerNoGoal")}
                            {!(g as any).outcome_goal_id && <Check size={12} className="text-emerald-400" />}
                          </span>
                          <span className="text-[10px] text-white/45">{t("tomorrow.goalPickerNoGoalDesc")}</span>
                        </button>
                        {outcomeGoals
                          .filter((o) => o.status === "active")
                          .map((o) => (
                            <button
                              key={o.id}
                              type="button"
                              onClick={() => {
                                void handleReassignGoal(idx, g.id as string, o.id);
                              }}
                              className="conn-card-menu-item"
                            >
                              <span className="truncate min-w-0 flex-1">{o.title}</span>
                              {(g as any).outcome_goal_id === o.id && (
                                <Check size={12} className="text-emerald-400 flex-shrink-0" />
                              )}
                            </button>
                          ))}
                      </>
                    }
                  >
                    <div className="relative" ref={openGoalPickerId === g.id ? goalPickerMenuRef : undefined}>
                      <button
                        type="button"
                        disabled={locked || isExclusive}
                        onClick={() => setOpenGoalPickerId((prev) => (prev === g.id ? null : (g.id as string)))}
                        className="btn goal-toolbar-btn"
                        title={t("tomorrow.linkToGoal")}
                      >
                        <Target size={13} />
                        <span
                          className="goal-toolbar-label truncate"
                          style={{ maxWidth: "110px", display: "inline-block" }}
                        >
                          {t("tomorrow.linkToGoal")}
                        </span>
                        <ChevronDown size={12} className="text-white/40" />
                      </button>
                    </div>
                  </PortalDropdownMenu>
                )}

                {/* Goal Engine Phase 4E — compact reassignment for a
                    Task already linked (rendered inside its Goal card,
                    Phase 4B). Same conn-card-menu + openGoalPickerId
                    state as the Link to Goal picker above (mutually
                    exclusive with it, never both shown for one Task),
                    just a different trigger and option list: Make
                    Standalone + every OTHER active Goal -- the Task's
                    current Goal is excluded rather than shown
                    disabled, so there's nothing to select that
                    wouldn't actually change anything.
                    Goal Engine Final V1 fix: both options now go
                    through handleReassignGoal, same as the Link to
                    Goal picker above -- see its own doc comment. */}
                {g.id && (g as any).outcome_goal_id && (
                  <PortalDropdownMenu
                    open={openGoalPickerId === g.id}
                    onClose={() => setOpenGoalPickerId(null)}
                    anchorRef={goalPickerMenuRef}
                    panelClassName="conn-card-menu"
                    panelStyle={{ minWidth: "200px", maxWidth: "260px" }}
                    panel={
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            void handleReassignGoal(idx, g.id as string, null);
                          }}
                          className="conn-card-menu-item"
                          style={{ flexDirection: "column", alignItems: "flex-start", gap: "1px" }}
                        >
                          <span>{t("tomorrow.makeStandalone")}</span>
                          <span className="text-[10px] text-white/45">{t("tomorrow.goalPickerNoGoalDesc")}</span>
                        </button>
                        {outcomeGoals
                          .filter((o) => o.status === "active" && o.id !== (g as any).outcome_goal_id)
                          .map((o) => (
                            <button
                              key={o.id}
                              type="button"
                              onClick={() => {
                                void handleReassignGoal(idx, g.id as string, o.id);
                              }}
                              className="conn-card-menu-item"
                            >
                              <span className="truncate min-w-0 flex-1">{o.title}</span>
                            </button>
                          ))}
                      </>
                    }
                  >
                    <div className="relative" ref={openGoalPickerId === g.id ? goalPickerMenuRef : undefined}>
                      <button
                        type="button"
                        disabled={locked || isExclusive}
                        onClick={() => setOpenGoalPickerId((prev) => (prev === g.id ? null : (g.id as string)))}
                        className="btn goal-toolbar-btn"
                        title={t("tomorrow.moveTask")}
                      >
                        <ArrowRightLeft size={13} />
                        <span className="goal-toolbar-label goal-toolbar-label-keep">{t("tomorrow.moveTask")}</span>
                        <ChevronDown size={12} className="text-white/40" />
                      </button>
                    </div>
                  </PortalDropdownMenu>
                )}

                {/* Assign — merged back into this same toolbar (was
                    split out into its own "scheduling row" alongside
                    Time/All day below; explicit user call to put it back
                    here instead). Same condition as Exclusive/Shared
                    right after it: only shows pre-assignment. */}
                {!assignment && !received && g.id && acceptedConnections.length > 0 && (
                  <PortalDropdownMenu
                    open={openAssignMenuId === g.id}
                    onClose={() => setOpenAssignMenuId(null)}
                    anchorRef={assignMenuRef}
                    align="left"
                    panelClassName="conn-card-menu"
                    panelStyle={{ minWidth: "180px", maxWidth: "min(240px, calc(100vw - 4rem))" }}
                    panel={
                      <>
                        {acceptedConnections.map((c) => (
                          <button
                            key={c.otherUserId}
                            type="button"
                            onClick={() => {
                              handleAssignGoal(g.id as string, c.otherUserId);
                              setOpenAssignMenuId(null);
                            }}
                            className="conn-card-menu-item"
                            title={connectionDisplayName(c, t)}
                          >
                            <span className="truncate min-w-0 flex-1">{connectionDisplayName(c, t)}</span>
                          </button>
                        ))}
                      </>
                    }
                  >
                    <div
                      className="relative inline-flex items-center flex-shrink-0"
                      ref={openAssignMenuId === g.id ? assignMenuRef : undefined}
                    >
                      <button
                        type="button"
                        disabled={assigningGoalIds.has(g.id as string) || locked}
                        onClick={() => setOpenAssignMenuId((prev) => (prev === g.id ? null : (g.id as string)))}
                        className="btn btn-tint btn-amber-tint goal-toolbar-btn goal-toolbar-btn-assign"
                      >
                        <UserPlus size={13} className="flex-shrink-0" />
                        <span className="goal-toolbar-label goal-toolbar-label-keep">{t("goalAssign.assignShort")}</span>
                        <ChevronDown size={12} className="text-white/40 flex-shrink-0" />
                      </button>
                    </div>
                  </PortalDropdownMenu>
                )}

                {/* Time — a compact clock-icon trigger instead of the
                    wide native "--:--" box. The real <input type="time">
                    is still here with its exact original value/onChange/
                    onBlur/autosave; it's just layered invisibly
                    (opacity:0, absolutely filling this wrapper) over the
                    icon, so tapping anywhere on it opens the browser's
                    native time picker exactly as before -- no new
                    trigger logic, same element, same handlers. Hidden
                    when all-day, same condition as before. */}
                {!(g as any).is_all_day && (
                  <div
                    className={`btn goal-toolbar-btn relative${g.time_of_day ? " btn-tint btn-amber-tint" : ""}`}
                    style={{
                      opacity: locked || submitting || isExclusive ? 0.5 : 1,
                    }}
                  >
                    <Clock size={13} className="flex-shrink-0" />
                    <input
                      type="time"
                      value={g.time_of_day?.slice(0, 5) ?? ""}
                      disabled={locked || submitting || isExclusive}
                      onBlur={() => {
                        if (skipNextBlurAutosaveRef.current) {
                          skipNextBlurAutosaveRef.current = false;
                          return;
                        }
                        if (priorityChangeInProgressRef.current) {
                          return;
                        }
                        scheduleAutoSave();
                      }}
                      onChange={(e) =>
                        setGoals((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, time_of_day: e.target.value || null } : x
                          )
                        )
                      }
                      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0 }}
                      title={t("tomorrow.optionalTimeTitle")}
                    />
                  </div>
                )}

                <button
                  type="button"
                  disabled={locked || submitting || isExclusive}
                  onClick={() => {
                    setGoals((prev) =>
                      prev.map((x, i) =>
                        i === idx ? { ...x, is_all_day: !(x as any).is_all_day, time_of_day: null } : x
                      )
                    );
                    scheduleAutoSave();
                  }}
                  // Phase 8B: was a plain .btn with an inline
                  // background/borderColor override for the
                  // selected state -- the exact "bypasses the
                  // shared system" pattern found and fixed on
                  // Today's buttons in earlier phases. Reuses the
                  // existing .btn-tint/.btn-amber-tint combo (the
                  // same amber accent the Assign control already
                  // uses) instead of a one-off inline color, so
                  // Time + All Day read as the same family of
                  // scheduling control.
                  className={`btn goal-toolbar-btn${(g as any).is_all_day ? " btn-tint btn-amber-tint" : ""}`}
                  title={t("tomorrow.allDayTitleTask")}
                >
                  {(g as any).is_all_day && <Sun size={12} className="flex-shrink-0" />} {t("tomorrow.allDay")}
                </button>

                {/* Exclusive/Shared — this control only shows
                    pre-assignment, same as before (assignment/received
                    replace it with the status line underneath). */}
                {!assignment && !received && g.id && acceptedConnections.length > 0 && (
                  <PortalDropdownMenu
                    open={openPrivacyMenuId === g.id}
                    onClose={() => setOpenPrivacyMenuId(null)}
                    anchorRef={privacyMenuRef}
                    panelClassName="conn-card-menu"
                    panelStyle={{ minWidth: "210px" }}
                    panel={
                      <>
                        {(["exclusive", "shared"] as GoalAssignmentType[]).map((option) => (
                          <button
                            key={option}
                            type="button"
                            onClick={() => {
                              setAssignTypeByGoalId((prev) => ({ ...prev, [g.id as string]: option }));
                              setOpenPrivacyMenuId(null);
                            }}
                            className="conn-card-menu-item"
                            style={{ flexDirection: "column", alignItems: "flex-start", gap: "1px" }}
                          >
                            <span className="inline-flex items-center gap-1.5">
                              {option === "exclusive" ? <Lock size={12} /> : <Unlock size={12} />}
                              {option === "exclusive" ? t("goalAssign.exclusiveShort") : t("goalAssign.sharedShort")}
                              {(assignTypeByGoalId[g.id as string] ?? "exclusive") === option && (
                                <Check size={12} className="text-emerald-400" />
                              )}
                            </span>
                            <span className="text-[10px] text-white/45">
                              {option === "exclusive" ? t("goalAssign.exclusiveDesc") : t("goalAssign.sharedDesc")}
                            </span>
                          </button>
                        ))}
                      </>
                    }
                  >
                    <div className="relative" ref={openPrivacyMenuId === g.id ? privacyMenuRef : undefined}>
                      <button
                        type="button"
                        onClick={() => setOpenPrivacyMenuId((prev) => (prev === g.id ? null : (g.id as string)))}
                        className="btn goal-toolbar-btn"
                      >
                        {(assignTypeByGoalId[g.id as string] ?? "exclusive") === "exclusive" ? (
                          <Lock size={13} />
                        ) : (
                          <Unlock size={13} />
                        )}
                        <span className="goal-toolbar-label">
                          {(assignTypeByGoalId[g.id as string] ?? "exclusive") === "exclusive"
                            ? t("goalAssign.exclusiveShort")
                            : t("goalAssign.sharedShort")}
                        </span>
                        <ChevronDown size={12} className="text-white/40" />
                      </button>
                    </div>
                  </PortalDropdownMenu>
                )}
              </div>

              {/* Assignment status — once assigned (either
                  direction), replaces the Exclusive/Shared control
                  above with a read-only status line. */}
              {(assignment || received) && (
                <div className="mt-1.5 flex items-center gap-1" style={{ flexWrap: "nowrap", overflowX: "auto" }}>
                  {assignment ? (
                    <span className="text-[11px] text-white/50 whitespace-nowrap flex-shrink-0 inline-flex items-center gap-1">
                      {assignment.assignmentType === "exclusive" ? <Lock size={11} /> : <Unlock size={11} />}
                      {t("goalAssign.assignedToLabel", {
                        name: assignment.recipientDisplayName ?? t("social.anonymousUser"),
                      })}
                      {assignment.status === "pending" && <span>· {t("social.assignmentPending")}</span>}
                      {assignment.status === "accepted" && (() => {
                        // Assigned -> Goals lineage safety fix:
                        // recipientCurrentTask (lineage-resolved) over
                        // the raw recipientGoalStatus field, same as
                        // today/page.tsx.
                        const liveStatus = assignment.recipientCurrentTask?.terminal.status ?? assignment.recipientGoalStatus;
                        return (
                          liveStatus && (
                            <span className="inline-flex items-center gap-1">
                              · <StatusIcon status={liveStatus} size={12} />{" "}
                              {statusLabel(liveStatus, t)}
                            </span>
                          )
                        );
                      })()}
                    </span>
                  ) : (
                    // A goal that's itself the product of an
                    // assignment I received -- locked from being
                    // re-assigned onward (see receivedByGoalId above).
                    <span className="text-[11px] text-white/50 whitespace-nowrap flex-shrink-0 inline-flex items-center gap-1">
                      <Lock size={11} />
                      {t("social.assignedByLabel", {
                        name: received!.assignerDisplayName ?? t("social.anonymousUser"),
                      })}
                    </span>
                  )}
                </div>
              )}
              {assignError && <div className="mt-1 text-[11px] text-red-400">{assignError}</div>}

              {!isExclusive && showLinkInput[idx] && (
                <input
                  type="url"
                  value={(g as any).link_url ?? ""}
                  disabled={locked || submitting}
                  onChange={(e) =>
                    setGoals((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, link_url: e.target.value || null } : x))
                    )
                  }
                  onBlur={() => {
                    if (skipNextBlurAutosaveRef.current) {
                      skipNextBlurAutosaveRef.current = false;
                      return;
                    }
                    scheduleAutoSave();
                  }}
                  placeholder={t("tomorrow.urlPlaceholder")}
                  className="mt-2 w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white placeholder:text-white/40 outline-none focus:border-white/25 disabled:opacity-50"
                />
              )}

              {g.rescheduled_from_date && (
                <div className="mt-2 flex items-start gap-2">
                  <Redo2 className="text-yellow-400 mt-0.5" size={13} />
                  <div>
                    <div className="text-xs text-yellow-300/90 font-medium">
                      {t("tomorrow.rescheduledFrom", { date: formatDateDisplay(g.rescheduled_from_date) })}
                    </div>
                    {g.reschedule_reason && (
                      <div className="text-xs text-white/60 italic mt-0.5">
                        "{g.reschedule_reason}"
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* History & notes — merged chronological timeline, same
                component as Review Today and the Calendar archive
                view, instead of separate Notes/History tabs. The
                comment/note toggle now renders as GoalTimeline's own
                `trailing` content (sharing its "Actions & notes" row)
                instead of a separate stacked column -- on mobile,
                .goal-row-cols wraps each column onto its own line, so
                that extra column was previously an almost-empty row of
                its own (just one small icon, full width, pushed to the
                end) plus another inter-column gap above it. */}
            <div style={{ flex: "1 1 40%", minWidth: "220px" }} className="tomorrow-task-notes-col">
              {!g.id ? (
                <div className="text-xs text-white/30 italic">{t("tomorrow.saveToAddNotes")}</div>
              ) : (
                <>
                  <GoalTimeline
                    entries={buildGoalTimeline(g, g.previous_actions ?? [], t)}
                    trailing={
                      <button
                        type="button"
                        onClick={() => setShowNoteInput((prev) => ({ ...prev, [g.id as string]: !prev[g.id as string] }))}
                        className="actions-toggle"
                        data-open={!!showNoteInput[g.id]}
                        title={t("tomorrow.addNoteTitle")}
                      >
                        <MessageCircle size={14} />
                      </button>
                    }
                  />
                  {showNoteInput[g.id] && (
                    <div className="mt-3 flex gap-2">
                      <input
                        type="text"
                        value={noteDraft[g.id] ?? ""}
                        onChange={(e) => setNoteDraft((prev) => ({ ...prev, [g.id as string]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") submitNote(g.id as string, idx);
                        }}
                        placeholder={t("tomorrow.addNotePlaceholder")}
                        disabled={!!savingNote[g.id]}
                        autoFocus
                        className="flex-1 min-w-0 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white placeholder:text-white/40 outline-none focus:border-white/25 disabled:opacity-50"
                      />
                      <button
                        type="button"
                        onClick={() => submitNote(g.id as string, idx)}
                        disabled={!!savingNote[g.id] || !(noteDraft[g.id] ?? "").trim()}
                        className="btn standup-metal-btn"
                        style={{ padding: "0.375rem 1rem" }}
                      >
                        {savingNote[g.id] ? t("tomorrow.adding") : t("tomorrow.add")}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="card card-highlight tomorrow-page-card"
      style={barHeight > 0 ? { paddingBottom: barHeight + 10 } : undefined}
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
          <div className="flex-1">
            <h1 className="text-3xl font-bold mb-2">{t("tomorrow.title")}</h1>
            <p className="text-white/70 mb-2">
              {t("tomorrow.commitmentRuleSummary", { min: 3, max: MAX_GOALS })}
            </p>

            {/* Planning progress — moved up here from a plain text line at
                the very bottom of the page, so it's visible without
                scrolling. Total non-empty Commitments, any priority --
                see totalGoalsFilled/canSubmit above. */}
            <div className="mt-3" style={{ maxWidth: "260px" }}>
              <div className="flex items-center justify-between text-xs text-white/50 mb-1">
                <span>{t("tomorrow.goalsProgressLabel", { count: totalGoalsFilled, max: MAX_GOALS })}</span>
                <span>{goalsProgressPercent}%</span>
              </div>
              <div className="goal-progress-track">
                <div className="goal-progress-fill" style={{ "--progress": goalsProgressPercent / 100 } as React.CSSProperties} />
              </div>
            </div>

            {coveredByPass && (
              <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-teal-400">
                <Ticket size={13} /> {t("datePage.streakPassCoveredAdvance")}
              </p>
            )}
          </div>

          {/* Use a Pass / Reorder moved into the fixed bottom command
              area below (same handlers/labels/behavior, see the
              .tomorrow-toolbar block inside the action-row content
              function) -- this top area no longer carries that block at
              all, giving the actual planning content more room. */}
        </div>

        {(suggestedTemplates.length > 0 || suggestedBills.length > 0 || suggestedSubs.length > 0) && (
          <div className="mb-6">
            <div className="text-xs uppercase tracking-wide text-white/40 font-semibold mb-2">
              {t("tomorrow.suggestedTitle")}
            </div>
            <div className="flex flex-wrap gap-2">
              {suggestedTemplates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => handleAddSuggestedTemplate(template)}
                  disabled={addingTemplateId === template.id}
                  className="btn standup-metal-btn"
                  style={{ padding: "0.35rem 0.75rem", fontSize: "0.8rem" }}
                >
                  {addingTemplateId === template.id ? t("tomorrow.addingSuggested") : `+ ${template.title}`}
                </button>
              ))}
              {suggestedBills.map((s) => {
                const key = billSuggestionKey(s.bill.id, s.dueDate);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleAddSuggestedBill(s)}
                    disabled={addingBillKey === key}
                    className="btn standup-metal-btn"
                    style={{ padding: "0.35rem 0.75rem", fontSize: "0.8rem" }}
                  >
                    {addingBillKey === key ? t("tomorrow.addingSuggested") : `+ ${billGoalTitle(s)}`}
                  </button>
                );
              })}
              {suggestedSubs.map((s) => {
                const key = subscriptionSuggestionKey(s.subscription.id, s.event, s.date);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleAddSuggestedSubscription(s)}
                    disabled={addingSubKey === key}
                    className="btn standup-metal-btn"
                    style={{ padding: "0.35rem 0.75rem", fontSize: "0.8rem" }}
                  >
                    {addingSubKey === key ? t("tomorrow.addingSuggested") : `+ ${subscriptionGoalTitle(s)}`}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {!locked && (
        <TaskImport
          pageDateISO={tomorrowISO}
          disabled={submitting || creatingTask}
          onBeforeOpen={flushDraftForImport}
          onImported={() => void refresh({ silent: true })}
        />
        )}

        {editMode ? (
          // Reorder mode — unchanged flat list. handleDragOver splices the
          // real `goals` array by raw index and has no concept of Goal
          // grouping, so reordering stays on the simple view it already
          // works correctly against rather than inventing cross-card drag
          // semantics Phase 4B never asked for.
          <div className="space-y-4">
            {sortedForDisplay.map(({ g, originalIdx }, displayIdx) =>
              renderTaskCard({ g, originalIdx }, displayIdx + 1)
            )}
          </div>
        ) : (() => {
          // Goal Engine — placement adjustment: a Goal only earns a full
          // card in the plan once it has >=1 Task actually committed to
          // tomorrow. An active Goal with zero tomorrow Tasks moves to
          // the compact Quick Add from Goals row instead (below), so an
          // empty container never eats space in the main plan. This is
          // the SAME activeGoals/items split Phase 4B already computed
          // per-goal, just partitioned once up front instead of
          // rendering every active Goal unconditionally.
          const activeGoals = outcomeGoals.filter(isOutcomeGoalQuickAddEligible);
          const goalsWithItems: { goal: OutcomeGoal; items: typeof sortedForDisplay }[] = [];
          const goalsWithoutItems: OutcomeGoal[] = [];
          for (const goal of activeGoals) {
            const items = sortedForDisplay.filter(({ g }) => (g as any).outcome_goal_id === goal.id);
            if (items.length > 0) goalsWithItems.push({ goal, items });
            else goalsWithoutItems.push(goal);
          }

          return (
            <>
              <div className="space-y-4">
                {/* Goal Engine Phase 4B — every Goal with >=1 tomorrow
                    Task gets its own minimal card: title + its linked
                    Tasks (reusing renderTaskCard exactly, same as the
                    standalone list below) + a Goal-scoped "+ Add Task"
                    that creates a normal Task pre-linked to this Goal
                    (addTaskLinkedToGoal). */}
                {goalsWithItems.map(({ goal, items }) => (
                  <div
                    key={goal.id}
                    className="rounded-2xl tomorrow-goal-group-card"
                    style={{
                      background: "rgba(var(--tint-rgb), 0.03)",
                      border: "1px solid rgba(var(--tint-rgb), 0.08)",
                      padding: "1rem",
                    }}
                  >
                    <div className="flex items-center gap-2 mb-3">
                      <Target size={16} className="text-pink-400 flex-shrink-0" />
                      <h3 className="text-base font-semibold text-white truncate">{goal.title}</h3>
                    </div>
                    <div className="space-y-4 mb-3">
                      {items.map(({ g, originalIdx }, i) => renderTaskCard({ g, originalIdx }, i + 1))}
                    </div>
                    <button
                      type="button"
                      className="btn standup-metal-btn hover-scale inline-flex items-center gap-1.5"
                      style={{ padding: "0.4rem 0.75rem", fontSize: "0.8rem" }}
                      onClick={() => addTaskLinkedToGoal(goal.id)}
                      disabled={!canAddMore}
                      title={goals.length >= MAX_GOALS ? t("tomorrow.maxCommitmentsReached", { max: MAX_GOALS }) : ""}
                    >
                      {t("tomorrow.addTaskToGoal")}
                    </button>
                  </div>
                ))}

                {/* Standalone tasks — the exact same flat list/behavior as
                    before, filtered to whatever isn't linked to a Goal card
                    above. */}
                {(() => {
                  const standalone = sortedForDisplay.filter(({ g }) => !(g as any).outcome_goal_id);
                  return standalone.map(({ g, originalIdx }, i) => renderTaskCard({ g, originalIdx }, i + 1));
                })()}
              </div>

              {/* Quick Add from Goals — active Goals with no tomorrow
                  Task yet. These are EXISTING Goals, never recreated from
                  here: clicking one no longer adds/materializes anything
                  by itself, it only opens a small Task picker scoped to
                  that Goal (same conn-card-menu dropdown pattern as Link
                  to Goal/Move/Assign above). The picker lists every still-
                  open Task already under this Goal (across every day) so
                  an existing, merely-unfinished Task doesn't get a second,
                  parallel blank Task spawned alongside it by mistake —
                  picking one reschedules it onto tomorrow (preserving its
                  identity/history, never a clone); "+ New Task" falls
                  back to the exact same addTaskLinkedToGoal() the full
                  Goal card's own "+ Add Task" uses. Shortcuts only: no
                  goals row exists for these yet, so they already don't
                  touch totalGoalsFilled/MAX_GOALS/canSubmit (all derived
                  from `goals`, never from outcomeGoals) -- nothing extra
                  needed to keep them out of commitment counts, limits,
                  progress, validation, or submission. Once a Task lands
                  in sortedForDisplay, this same goal naturally has
                  items.length > 0 next render and moves itself into the
                  real Goal-card list above; no separate state to sync. */}
              {goalsWithoutItems.length > 0 && (
                <div className="mt-4">
                  <div className="text-[11px] uppercase tracking-wide text-white/40 font-semibold mb-2">
                    {t("tomorrow.quickAddFromGoalsLabel")}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {goalsWithoutItems.map((goal) => {
                      const loadedTasks = quickAddTasksByGoalId[goal.id];
                      const isLoading = quickAddLoadingGoalId === goal.id;
                      return (
                        <PortalDropdownMenu
                          key={goal.id}
                          open={openQuickAddGoalId === goal.id}
                          onClose={() => setOpenQuickAddGoalId(null)}
                          anchorRef={quickAddMenuRef}
                          panelClassName="conn-card-menu"
                          panelStyle={{ minWidth: "240px", maxWidth: "min(300px, calc(100vw - 4rem))" }}
                          panel={
                            <>
                              <div className="px-2 py-1.5 text-[11px] text-white/45 truncate" title={goal.title}>
                                {goal.title}
                              </div>
                              {isLoading ? (
                                <div className="px-2 py-1.5 text-xs text-white/50">
                                  {t("tomorrow.quickAddPickerLoading")}
                                </div>
                              ) : !loadedTasks || loadedTasks.length === 0 ? (
                                <div className="px-2 py-1.5 text-xs text-white/50 italic">
                                  {t("tomorrow.quickAddPickerNoOpenTasks")}
                                </div>
                              ) : (
                                loadedTasks.map((ct) => {
                                  const task = ct.terminal;
                                  const alreadyPlanned = task.plan_date === tomorrowISO;
                                  return (
                                    <button
                                      key={task.id}
                                      type="button"
                                      disabled={alreadyPlanned || !canAddMore || addingExistingTaskId === task.id}
                                      onClick={() => addExistingTaskToTomorrow(task)}
                                      className="conn-card-menu-item"
                                      style={{ flexDirection: "column", alignItems: "flex-start", gap: "1px" }}
                                      title={task.title}
                                    >
                                      <span className="truncate w-full">{task.title}</span>
                                      <span className="text-[10px] text-white/45">
                                        {alreadyPlanned
                                          ? t("tomorrow.quickAddPickerAlreadyPlanned")
                                          : task.plan_date
                                          ? t("tomorrow.quickAddPickerFromDate", { date: formatDateDisplay(task.plan_date) })
                                          : t("tomorrow.quickAddPickerUnscheduled")}
                                      </span>
                                    </button>
                                  );
                                })
                              )}
                              <button
                                type="button"
                                disabled={!canAddMore}
                                onClick={() => {
                                  addTaskLinkedToGoal(goal.id);
                                  setOpenQuickAddGoalId(null);
                                }}
                                className="conn-card-menu-item"
                                title={!canAddMore ? t("tomorrow.maxCommitmentsReached", { max: MAX_GOALS }) : ""}
                              >
                                <span className="inline-flex items-center gap-1.5">
                                  <Plus size={12} /> {t("tomorrow.quickAddPickerNewTask")}
                                </span>
                              </button>
                              {/* Tools -> Goals Phase 1: a pure display
                                  preference, never a status/Task change --
                                  see setOutcomeGoalQuickAddHidden's own
                                  comment. Removes this Goal's chip from
                                  the row immediately (local state update),
                                  restorable later from Tools -> Goals
                                  (Phase 2; no restore UI exists yet). */}
                              <button
                                type="button"
                                onClick={() => handleHideGoalFromQuickAdd(goal.id)}
                                className="conn-card-menu-item"
                              >
                                <span className="inline-flex items-center gap-1.5">
                                  <EyeOff size={12} /> {t("tomorrow.quickAddPickerHide")}
                                </span>
                              </button>
                            </>
                          }
                        >
                          <div className="relative" ref={openQuickAddGoalId === goal.id ? quickAddMenuRef : undefined}>
                            <button
                              type="button"
                              onClick={() => openQuickAddPicker(goal.id)}
                              className="btn hover-scale inline-flex items-center gap-1.5"
                              style={{ padding: "0.35rem 0.7rem", fontSize: "0.78rem" }}
                              title={t("tomorrow.quickAddFromGoalHint", { goal: goal.title })}
                            >
                              <Target size={12} className="text-pink-400 flex-shrink-0" />
                              <span className="truncate" style={{ maxWidth: "140px" }}>
                                {goal.title}
                              </span>
                              <ChevronRight size={12} className="flex-shrink-0 text-white/40" />
                            </button>
                          </div>
                        </PortalDropdownMenu>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          );
        })()}

        {!locked && (() => {
          // Phase 8A.1 originally rendered this bar twice (inline for
          // desktop, portaled for mobile) because .card's backdrop-filter
          // makes it a containing block, which per spec makes any
          // `position: fixed` descendant behave like `position: absolute`
          // relative to the card instead of the viewport. Verified
          // empirically: the bar's getBoundingClientRect().top moved 1:1
          // with window.scrollTo(), which true fixed positioning never
          // does.
          //
          // Now that the bar is fixed+always-visible at every width
          // (explicit user call, not just mobile), there's only one copy
          // left -- always the portaled one, straight to document.body,
          // which escapes the card's containing block the same way the
          // old mobile-only copy did. The portal itself reuses the exact
          // `createPortal(..., document.body)` + `mounted` SSR-guard
          // convention already established by this app's modals (e.g.
          // RescheduleModal).
          const content = (
            <>
              {/* PRIMARY row: the two-stage Tomorrow control -- PRESS Save plan,
                  THEN SLIDE to Submit plan. One physical track with both
                  instructions permanently engraved (aria-hidden, inside
                  the slider); the moving glass lights whichever is under
                  its clear lens. Stage 1 is the transparent
                  .tomorrow-glass-save hit target over the left half, which
                  calls the canonical saveDraftOrChanges() via
                  explicitSavePlan(); the slider underneath stays disabled
                  (and the hit target inert once saved) so the two never
                  compete for the same pointer. Stage 2 completes through
                  submitViaSlider() -> the canonical onSubmitPlan(), and is
                  only enabled while the plan is explicitly saved AND
                  unchanged (planLatched) AND canSubmit. Autosave keeps
                  running for data protection but never sets the latch. */}
              {!locked && (
                  <div className="tomorrow-slider-group">
                    <div className="tomorrow-glass today-day-slider-wrap" data-tstate={glassState} data-ready={sliderReady ? "true" : "false"}>
                      <button
                        type="button"
                        className="tomorrow-glass-save"
                        onClick={explicitSavePlan}
                        disabled={glassState !== "save"}
                        aria-busy={glassState === "saving"}
                        aria-label={
                          glassState === "saving"
                            ? t("tomorrow.saving")
                            : glassState === "saved"
                            ? t("tomorrow.planSaved")
                            : t("tomorrow.savePlan")
                        }
                      />
                      <GlassSlider
                        onComplete={submitViaSlider}
                        atEnd={exactSubmitted && totalGoalsFilled >= 3}
                        disabled={!sliderReady}
                        busy={submitting && !explicitSaving}
                        startTone={saveTone}
                        endTone={submitTone}
                        flash={submitFlash ? "end" : undefined}
                        startLabel={
                          <span className="tomorrow-save-face">
                            {glassState === "saving"
                              ? t("tomorrow.saving")
                              : glassState === "saved"
                              ? t("tomorrow.planSaved")
                              : t("tomorrow.savePlan")}
                          </span>
                        }
                        endLabel={
                          submitting && !explicitSaving ? (
                            t("tomorrow.submitting")
                          ) : (
                            <span className="tomorrow-submit-face">
                              <span className="tomorrow-submit-face-main">
                                {!submitEligible && <Lock size={13} />}
                                {submitTone === "green" ? t("tomorrow.planSubmittedShort") : t("tomorrow.submitPlanShort")}
                              </span>
                              {waitingOnToday && (
                                <span className="tomorrow-submit-face-hint">{t("tomorrow.closeTodayToUnlock")}</span>
                              )}
                            </span>
                          )
                        }
                        ariaLabel={t("tomorrow.submitPlan")}
                        title={
                          !submitEligible
                            ? t("tomorrow.submitUnlocksOnce", { date: formatDateDisplay(todayISO) })
                            : totalGoalsFilled < 3
                            ? t("tomorrow.fillInMore", { count: 3 - totalGoalsFilled, filled: totalGoalsFilled })
                            : !planLatched
                            ? t("tomorrow.pressSaveFirst")
                            : ""
                        }
                      />
                    </div>
                    {submitError && !exactSubmitted && (
                      <div className="tomorrow-draft-status tomorrow-draft-status-error" role="alert">
                        {submitError}
                      </div>
                    )}
                    {saveFailed && glassState === "save" && (
                      <div className="tomorrow-draft-status tomorrow-draft-status-error" role="alert">
                        {t("tomorrow.saveFailed")}
                      </div>
                    )}
                  </div>
              )}

              {/* Planning-tools tier — Use a Pass / Reorder, relocated
                  here verbatim from the top of the page (same
                  handleUseStreakPass/setEditMode handlers, same
                  coveredByPass/locked visibility rules) -- presentation/
                  location only, nothing about the underlying actions
                  changed.

                  Use a Pass / Reorder / Add Task now share ONE three-
                  across row (was a 2x2 grid with Save draft as the 4th
                  cell) -- explicit user call to fit all three on one
                  mobile line instead of Add Task wrapping to its own
                  row underneath. Save draft moved out of this grid
                  entirely; it now shares a row with Submit Plan instead
                  (.tomorrow-command-row-2 below), also an explicit user
                  call. CSS Grid still equalizes each row's height to its
                  tallest cell without extra markup; the addFlowStep
                  "choice" sub-row still spans the full row width
                  (grid-column: 1 / -1) when it appears.

                  Use a Pass's own pass-count caption lives INSIDE the
                  button (.tomorrow-pass-btn, 60/40 split against the
                  label) instead of stacking below it as a separate
                  .date-metal-caption block -- see .tomorrow-pass-btn's
                  own comment in globals.css. */}
              <div className="command-bank">
              <div className="tomorrow-command-grid">
                {/* Review Today replaces Reorder in this fixed-bar slot (navigation
                    only -- Today's review logic is untouched; the page's own
                    editMode/reorder state is left in place). Row order is now
                    Review Today | Add Task | Use a Pass. */}
                <Link
                  href="/standup/today"
                  className="btn standup-metal-btn standup-metal-btn--accent tomorrow-toolbar-btn"
                >
                  <CheckCircle2 size={13} className="flex-shrink-0 mr-1" />
                  {t("nav.reviewToday")}
                </Link>
                <button
                  className="btn standup-metal-btn standup-metal-btn--accent hover-scale tomorrow-toolbar-btn"
                  onClick={() => setAddFlowStep("task")}
                  disabled={!canAddMore}
                  title={
                    goals.length >= MAX_GOALS ? t("tomorrow.maxCommitmentsReached", { max: MAX_GOALS }) : ""
                  }
                >
                  {t("tomorrow.addTaskTrigger")}
                </button>

                {!coveredByPass && (
                  <button
                    className={`btn standup-metal-btn standup-metal-btn--accent tomorrow-toolbar-btn${
                      usingPass ? "" : " tomorrow-pass-btn"
                    }`}
                    onClick={handleUseStreakPass}
                    disabled={usingPass || (passBalance?.available ?? 0) <= 0}
                    title={
                      (passBalance?.available ?? 0) <= 0
                        ? t("datePage.noStreakPasses")
                        : `${t("datePage.useAPassLine1")} ${t("datePage.useAPassLine2")} — ${
                            passBalance?.available ?? 0
                          } ${t(
                            (passBalance?.available ?? 0) === 1
                              ? "datePage.passesLeftAdvanceSuffix.one"
                              : "datePage.passesLeftAdvanceSuffix.other"
                          )}`
                    }
                  >
                    {usingPass ? (
                      <>
                        <Ticket size={13} className="flex-shrink-0" />
                        {t("datePage.usingPass")}
                      </>
                    ) : (
                      <>
                        <Ticket size={13} className="flex-shrink-0" />
                        <span className="tomorrow-pass-btn-text">{t("datePage.useAPassLine1")}</span>
                        <span className="tomorrow-pass-btn-badge" aria-hidden="true">
                          <Ticket size={9} />
                          {passBalance?.available ?? 0}
                        </span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Navigation tier — Calendar/Tools/Dashboard, same shortcuts
                  Today's own fixed command bar already gives (plus Tools,
                  which Today's own bar doesn't carry either but this one
                  now does) -- without these, leaving the planning flow to
                  check the calendar or jump to Tools meant losing this
                  page's own fixed bar entirely until navigating back. Sits
                  at the very bottom of the bar, below Submit Plan -- the
                  lowest-priority tier here, since these are "leave the
                  page" links, not planning actions. Plain nav Links (not
                  state-changing actions), so no canonical handler is
                  involved here at all. */}
              <div className="tomorrow-nav-row">
                <Link href="/standup/dashboard" className="btn standup-metal-btn tomorrow-nav-btn">
                  <LayoutDashboard size={13} />
                  {t("nav.dashboard")}
                </Link>
                <Link href="/standup/tools" className="btn standup-metal-btn tomorrow-nav-btn">
                  <Wrench size={13} />
                  {t("nav.tools")}
                </Link>
                <Link href="/standup/calendar" className="btn standup-metal-btn tomorrow-nav-btn">
                  <CalendarDays size={13} />
                  {t("nav.calendar")}
                </Link>
              </div>
              </div>
            </>
          );

          // Explicit user call: this bar is now fixed and visible on every
          // viewport, not just mobile (previously the desktop copy sat
          // in-flow at the bottom of the card and scrolled away) — so it's
          // ALWAYS the portaled copy now, never the in-flow one. A
          // persistent toggle tab (barExpanded, declared near the top of
          // this component) lets it collapse down to just that tab so it
          // doesn't permanently claim screen space; collapse state is
          // remembered per device via localStorage, default expanded.
          return (
            mounted &&
            createPortal(
              <div ref={barRef} className="fixed-action-bar tomorrow-fixed-bar" data-expanded={barExpanded}>
                <button
                  type="button"
                  onClick={openAssistant}
                  className="bar-assistant-btn"
                  data-testid="bar-assistant-btn"
                >
                  <Sparkles size={14} />
                  <span>{t("assistant.barLabel")}</span>
                </button>
                <button
                  type="button"
                  onClick={toggleBarExpanded}
                  className="fixed-bar-toggle"
                  data-collapsed={!barExpanded}
                  aria-expanded={barExpanded}
                >
                  {barExpanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                  <span>{barExpanded ? t("tomorrow.hideControls") : t("tomorrow.showControls")}</span>
                </button>
                {barExpanded && <div className="tomorrow-action-row fixed-bar-inner">{content}</div>}
              </div>,
              document.body
            )
          );
        })()}

        {!locked && !exactSubmitted && !submitEligible && (
          <div className="mt-3 text-xs text-white/50">
            {t("tomorrow.lockedSubmitMsg", { date: formatDateDisplay(todayISO) })}
          </div>
        )}

        {!locked && !exactSubmitted && submitEligible && totalGoalsFilled < 3 && (
          <div className="mt-3 text-xs text-white/50">
            {t("tomorrow.lockedNeedMore", { count: 3 - totalGoalsFilled, filled: totalGoalsFilled })}
          </div>
        )}

        {locked && (
          <div className="mt-6 text-white/70">
            {t("tomorrow.planIsPart1")}<b>{planStatus}</b>{t("tomorrow.planIsPart2")}
          </div>
        )}

        {/* The add flow: a detached, centred pop-up over everything. It lives here (not in the
            fixed bar, whose contents unmount when the bar is collapsed) and stays open after a
            Task is created so several can be added in a row; it only closes on an explicit
            dismissal (X / Done / Esc / backdrop). */}
      <AddFlowModal
          open={addFlowStep !== "closed" && !locked}
          onClose={resetAddFlow}
          step={addFlowStep === "goal" ? "goal" : "task"}
          onStepChange={setAddFlowStep}
          busy={creatingTask || creatingGoal}
          suspendEscape={!!goalTypeInfo}
          addedTitles={addedTitles}
        >
          {/* Goal Engine Phase 4C — Standalone Task structured form:
              title (required) + the same priority-select control/
              pattern every task card already uses. Saved through the
              normal draft-row + persistGoals/upsertGoals path, not a
              separate insert -- no new save logic. */}
          {addFlowStep === "task" && (
            <div className="mt-2 space-y-2 tomorrow-task-composer">
              {/* Priority leads the title, same as every saved Task
                  card's own header row (see the identical pattern
                  above) -- a compact 34px tag attached to the task
                  instead of a control stranded at the far edge of a
                  wide row. Same select/handler, only its position
                  changed, so the composer reads as a pre-save version
                  of the real card rather than a separate layout. */}
              <div className="flex items-start gap-2">
                <select
                  value={newTaskPriority}
                  disabled={creatingTask}
                  onChange={(e) => setNewTaskPriority(Number(e.target.value))}
                  className="priority-select"
                  style={{
                    "--p-bg": getPriorityMeta(newTaskPriority).bg,
                    "--p-border": getPriorityMeta(newTaskPriority).border,
                    "--p-color": getPriorityMeta(newTaskPriority).color,
                    flexShrink: 0,
                  } as React.CSSProperties}
                >
                  {[1, 2, 3, 4, 5].map((v) => (
                    <option key={v} value={v}>
                      P{v}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  ref={newTaskInputRef}
                  value={newTaskTitle}
                  disabled={creatingTask}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleCreateStandaloneTask();
                    }
                  }}
                  placeholder={t("tomorrow.taskTitlePlaceholder")}
                  autoFocus
                  className="flex-1 min-w-0 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white placeholder:text-white/40 outline-none focus:border-white/25 disabled:opacity-50"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn standup-metal-btn standup-metal-btn--accent hover-scale"
                  style={{ padding: "0.4rem 0.75rem", fontSize: "0.8rem" }}
                  disabled={creatingTask || !newTaskTitle.trim()}
                  onClick={handleCreateStandaloneTask}
                >
                  {creatingTask ? t("tomorrow.creatingTask") : t("tomorrow.createTaskButton")}
                </button>
                <button
                  type="button"
                  className="btn standup-metal-btn hover-scale"
                  style={{ padding: "0.4rem 0.75rem", fontSize: "0.8rem" }}
                  disabled={creatingTask}
                  onClick={resetAddFlow}
                >
                  {t("addModal.done")}
                </button>
              </div>
              <div className="text-[11px] text-white/40">{t("addModal.addAnotherHint")}</div>
              {taskCreateError && <div className="text-[11px] text-red-400">{taskCreateError}</div>}
            </div>
          )}

          {/* Goal Engine Phase 4C — Major Goal structured form: Goal
              title + at least 2 valid Tasks (each title + priority,
              same pattern as above). createOutcomeGoal() first, then
              each valid task is appended as a normal draft row with
              outcome_goal_id already set to the new Goal, saved
              through the same persistGoals/upsertGoals path. Once
              outcomeGoals/goals update, Phase 4B's existing Goal-card
              grouping renders it with its Tasks nested automatically
              -- no separate render path needed here. */}
          {addFlowStep === "goal" && (
            <div className="mt-2 space-y-2">
              <GoalTypeSelect
                value={newGoalType}
                disabled={creatingGoal}
                onChange={(v) => {
                  setNewGoalType(v);
                  setGoalTypeInfo(v);
                }}
              />
              <input
                type="text"
                value={newGoalTitle}
                disabled={creatingGoal}
                onChange={(e) => setNewGoalTitle(e.target.value)}
                placeholder={t("tomorrow.goalTitlePlaceholder")}
                autoFocus
                className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white placeholder:text-white/40 outline-none focus:border-white/25 disabled:opacity-50"
              />

              {/* Goal Engine Phase 2D-3A: same Target Setup as
                  Today's creation flow -- see its own comment for
                  why switching types never clears this state. */}
              {newGoalType === "target" && (
                <div className="space-y-2">
                  <div className="text-[11px] uppercase tracking-wide text-white/40 font-semibold">
                    {t("goalDetail.targetSetupLabel")}
                  </div>
                  <label className="block text-[11px] text-white/40">
                    {t("goalDetail.editTargetValueLabel")} *
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    value={newGoalTargetValue}
                    disabled={creatingGoal}
                    onChange={(e) => setNewGoalTargetValue(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white outline-none focus:border-white/25 disabled:opacity-50"
                  />
                  <label className="block text-[11px] text-white/40">
                    {t("goalDetail.editCurrentValueLabel")}
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    value={newGoalCurrentValue}
                    disabled={creatingGoal}
                    onChange={(e) => setNewGoalCurrentValue(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white outline-none focus:border-white/25 disabled:opacity-50"
                  />
                  <label className="block text-[11px] text-white/40">
                    {t("goalDetail.editTargetUnitLabel")}
                  </label>
                  <input
                    type="text"
                    value={newGoalTargetUnit}
                    disabled={creatingGoal}
                    onChange={(e) => setNewGoalTargetUnit(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white outline-none focus:border-white/25 disabled:opacity-50"
                  />
                </div>
              )}

              {/* Goal Engine Phase 2D-5C: same Recurring Setup as
                  Today's creation flow -- see its own comment for
                  why switching types never clears this state. */}
              {newGoalType === "recurring" && (
                <div className="space-y-2">
                  <div className="text-[11px] uppercase tracking-wide text-white/40 font-semibold">
                    {t("recurringSetup.label")}
                  </div>
                  <label className="block text-[11px] text-white/40">{t("recurringSetup.repeatLabel")}</label>
                  <select
                    value={newGoalRecurrenceFrequency}
                    disabled={creatingGoal}
                    onChange={(e) => setNewGoalRecurrenceFrequency(e.target.value as RecurrenceFrequency)}
                    className="appearance-none w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white font-bold outline-none focus:border-white/25 disabled:opacity-50"
                  >
                    <option value="daily">{t("recurringSetup.frequencyDaily")}</option>
                    <option value="weekly">{t("recurringSetup.frequencyWeekly")}</option>
                    <option value="monthly">{t("recurringSetup.frequencyMonthly")}</option>
                  </select>
                  <label className="block text-[11px] text-white/40">{t("recurringSetup.startsLabel")}</label>
                  <input
                    type="date"
                    value={newGoalRecurrenceStartDate}
                    disabled={creatingGoal}
                    onChange={(e) => setNewGoalRecurrenceStartDate(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white outline-none focus:border-white/25 disabled:opacity-50"
                  />
                  <label className="block text-[11px] text-white/40">
                    {t("recurringSetup.targetPerCycleLabel")} ({t("recurringSetup.optionalHint")})
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    step="1"
                    min="1"
                    value={newGoalRecurrenceTargetCount}
                    disabled={creatingGoal}
                    onChange={(e) => setNewGoalRecurrenceTargetCount(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white outline-none focus:border-white/25 disabled:opacity-50"
                  />
                </div>
              )}

              <div className="text-[11px] uppercase tracking-wide text-white/40 font-semibold">
                {t("tomorrow.goalTasksLabel")}
              </div>
              <div className="space-y-2">
                {newGoalTasks.map((tk, i) => (
                  <div key={i} className="flex items-center gap-2">
                    {/* Priority leads the title, same as every saved
                        Task card and the Standalone Task composer
                        (see their identical pattern). Same select/
                        handler, only its position changed. */}
                    <select
                      value={tk.priority}
                      disabled={creatingGoal}
                      onChange={(e) =>
                        setNewGoalTasks((prev) =>
                          prev.map((x, j) => (j === i ? { ...x, priority: Number(e.target.value) } : x))
                        )
                      }
                      className="priority-select"
                      style={{
                        "--p-bg": getPriorityMeta(tk.priority).bg,
                        "--p-border": getPriorityMeta(tk.priority).border,
                        "--p-color": getPriorityMeta(tk.priority).color,
                        flexShrink: 0,
                      } as React.CSSProperties}
                    >
                      {[1, 2, 3, 4, 5].map((v) => (
                        <option key={v} value={v}>
                          P{v}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={tk.title}
                      disabled={creatingGoal}
                      onChange={(e) =>
                        setNewGoalTasks((prev) =>
                          prev.map((x, j) => (j === i ? { ...x, title: e.target.value } : x))
                        )
                      }
                      placeholder={t("tomorrow.goalTaskPlaceholder", { n: i + 1 })}
                      className="flex-1 min-w-0 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white placeholder:text-white/40 outline-none focus:border-white/25 disabled:opacity-50"
                    />
                    {newGoalTasks.length > 2 && (
                      <button
                        type="button"
                        disabled={creatingGoal}
                        onClick={() => setNewGoalTasks((prev) => prev.filter((_, j) => j !== i))}
                        className="btn flex-shrink-0"
                        style={{ padding: "0.35rem" }}
                        title={t("tomorrow.removeGoalTask")}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={creatingGoal}
                onClick={() => setNewGoalTasks((prev) => [...prev, { title: "", priority: DEFAULT_PRIORITY }])}
                className="btn standup-metal-btn hover-scale inline-flex items-center gap-1.5"
                style={{ padding: "0.3rem 0.6rem", fontSize: "0.75rem" }}
              >
                {t("tomorrow.addAnotherGoalTask")}
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn standup-metal-btn standup-metal-btn--accent hover-scale"
                  style={{ padding: "0.4rem 0.75rem", fontSize: "0.8rem" }}
                  disabled={!canCreateMajorGoal}
                  onClick={handleCreateMajorGoal}
                  title={
                    !newGoalTitle.trim()
                      ? t("tomorrow.goalNeedsTitle")
                      : validGoalTaskCount < 2
                      ? t("tomorrow.goalNeedsTwoTasks")
                      : !recurringSetupValid
                      ? t("recurringSetup.invalidSetup")
                      : ""
                  }
                >
                  {creatingGoal ? t("tomorrow.creatingGoal") : t("tomorrow.createGoalButton")}
                </button>
                <button
                  type="button"
                  className="btn hover-scale"
                  style={{ padding: "0.4rem 0.55rem" }}
                  disabled={creatingGoal}
                  onClick={resetAddFlow}
                  title={t("tomorrow.neverMind")}
                  aria-label={t("tomorrow.neverMind")}
                >
                  <X size={13} />
                </button>
              </div>
              {goalCreateError && <div className="text-[11px] text-red-400">{goalCreateError}</div>}
            </div>
          )}
        </AddFlowModal>

        <ConfirmRemoveModal
          open={!!removeTarget}
          goalTitle={removeTarget?.title ?? ""}
          onCancel={() => {
            setRemoveTarget(null);
            closeGoalCardPills();
          }}
          onConfirm={async () => {
            if (removeTarget) await removeGoal(removeTarget.idx);
            setRemoveTarget(null);
            closeGoalCardPills();
          }}
        />

        {msg && (
          <div className="mt-6 px-4 py-3 rounded-xl text-sm text-white animate-fadeIn" style={{ background: "rgba(var(--tint-rgb),0.1)", backdropFilter: "blur(10px)", border: "1px solid rgba(var(--tint-rgb),0.2)" }}>
            {msg}
          </div>
        )}

        {goalTypeInfo && (
          <GoalTypeInfoModal goalType={goalTypeInfo} onDismiss={() => setGoalTypeInfo(null)} />
        )}
      </div>
  );
}