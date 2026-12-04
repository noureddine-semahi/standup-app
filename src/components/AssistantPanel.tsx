"use client";

import { useState, useEffect, useRef, useTransition } from "react";
import { useRouter, usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import { X, Volume2, VolumeX, RotateCcw, Pause, Play, Keyboard, PhoneOff, Settings2, ArrowLeft } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { toISODate, addDays } from "@/lib/supabase/db";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import type { TranslationKey } from "@/lib/i18n/en";
import StanMascot, { type StanState } from "@/components/StanMascot";
import CompactInput from "@/components/CompactInput";
import { useMouth } from "@/lib/assistant/lipsync";
import { useStanVoice } from "@/lib/assistant/voice";
import { useVoiceListener, type ListenIssue } from "@/lib/assistant/recognition";
import VoiceSettingsPanel from "@/components/VoiceSettingsPanel";
import VoiceTranscript, { newScrollMemory, type TranscriptMessage } from "@/components/VoiceTranscript";
import TaskPresentation, { type PresentationStatus } from "@/components/TaskPresentation";
import { isKnockJokeRequest, startKnockJoke, stepKnockJoke, type KnockState } from "@/lib/assistant/knockJoke";
import { isTodayTasksRequest } from "@/lib/assistant/todayTasksIntent";
import { loadTodaysTasks, type PresentedTask } from "@/lib/assistant/todayTasks";
import { statusLabel } from "@/lib/goalStatus";
import { resolveNavigation, type NavTab, type NavOption, type NavResult } from "@/lib/assistant/navigation";
import { isFarewell } from "@/lib/assistant/farewell";
import ActionConfirmation from "@/components/ActionConfirmation";
import { confirmationFor, type Confirmation } from "@/lib/assistant/actionConfirmation";
import { AFTER_SPEECH_MS, ARRIVAL_RETRY_MS, ARRIVAL_TRIES, BYE_BEAT_MS, FADE_MS, NAV_BEAT_MS, SPEECH_LIMIT_MS, currentPath, hasArrived, type Leaving } from "@/lib/assistant/autoClose";

type ToolCall = { name: string; input: Record<string, any> };

type AssistantResponse = {
  message: string;
  actionTaken?: string;
  actionFailed?: string; // the action was attempted and the server could not complete it
  unchanged?: boolean; // the action ran but there was nothing to change
  remaining?: number;
  requiresConfirmation?: boolean;
  goalId?: string;
  confirmAction?: ToolCall;
  navOptions?: NavOption[]; // "which one?" choices for an ambiguous navigation request
  playful?: boolean; // the Easter-egg punchline: Stan shows his happy pose
};

type AssistantPanelProps = {
  /** The conversation to carry on from, if Stan closed himself last time. */
  history?: ChatMsg[];
  /** `keep` is passed only when Stan closes himself. */
  onClose: (keep?: ChatMsg[]) => void;
  onActionTaken: () => void;
};

/** Which real request is in flight: a message to the model ("thinking"), or the confirmed delete that is applied directly ("acting"). */
type SendingKind = "message" | "confirm";

// Remembered per device: the introduction shows only the first time the Assistant is opened.
const INTRO_SEEN_KEY = "standup.assistant.introSeen";

/** After Stan finishes speaking, wait this long before listening again (so his own voice is never picked up). */
const RESUME_LISTEN_DELAY_MS = 650;
/** Pause between one task and the next while reading aloud. */
const READ_ITEM_GAP_MS = 350;
/** If speech has not started this long after an item was handed over, the reading stops instead of waiting forever. */
const READ_START_TIMEOUT_MS = 3000;

export type ChatMsg = { id: number; role: "user" | "stan" | "error"; text: string; response?: AssistantResponse };

/** Quick-access assistant — add a goal or act on an existing one via a short plain-language request. Free tier, capped monthly (see src/lib/assistant/usage.ts); single-turn per submission, not a persistent chat thread. Shown as a circular pop-up whose outer colour ring rotates while a request is genuinely in flight (see .assistant-orb in globals.css). */
export default function AssistantPanel({ history, onClose, onActionTaken }: AssistantPanelProps) {
  const { t, language } = useLanguage();
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [sendingKind, setSendingKind] = useState<SendingKind | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  // A navigation is "in flight" until Next has actually rendered the destination (useTransition), so the
  // ring reflects real work, not a timer. `navigating` holds the confirmation to show once it lands.
  const [navPending, startNav] = useTransition();
  const [navigating, setNavigating] = useState<string | null>(null);
  const busy = sending || navPending || navigating !== null;
  // The last exchange, kept only while the assistant is waiting on an answer from the user.
  const [pendingQuestion, setPendingQuestion] = useState<{ user: string; assistant: string } | null>(null);
  const [lastResponse, setLastResponse] = useState<AssistantResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [showIntro, setShowIntro] = useState(false);
  // Voice Conversation Mode: hands-free listen -> submit -> reply (shown + spoken) -> listen again.
  const [voiceMode, setVoiceMode] = useState(false);
  const [paused, setPaused] = useState(false);
  const [view, setView] = useState<"chat" | "settings">("chat");
  const [notice, setNotice] = useState<string | null>(null);
  // The whole conversation (typed and spoken), kept while the Assistant is open so switching modes never loses it.
  const [messages, setMessages] = useState<ChatMsg[]>(() => history ?? []);
  const msgId = useRef(history?.at(-1)?.id ?? 0);
  // STAN-UI-10: set while Stan is about to close himself, and `fading` once nothing can stop it.
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const [fading, setFading] = useState(false);
  const fadingRef = useRef(false);
  const departure = useRef<Leaving | null>(null); // a navigation in flight, waiting to land
  const heard = useRef(false);
  const recentGoal = useRef<string | undefined>(undefined); // the task the last request changed ("put it back")
  // STAN-FEEDBACK-13: the confirmation over Stan, at most one: a newer result replaces it and a new request clears it.
  const [confirmation, setConfirmation] = useState<(Confirmation & { id: number }) | null>(null);
  const confirmationId = useRef(0);
  const confirmResult = (r: AssistantResponse) => {
    const next = confirmationFor(r);
    setConfirmation(next && { ...next, id: ++confirmationId.current });
  };
  const scrollMemory = useRef(newScrollMemory()); // the reading place, kept across view switches
  const inFlight = useRef(false); // one request at a time: no duplicate submissions, no repeated task actions
  const lastSubmit = useRef({ text: "", at: 0 });
  const submitRef = useRef<(text: string) => void>(() => {});
  const listeningRef = useRef(false);
  const recLang = language === "es" ? (navigator.language?.toLowerCase().startsWith("es") ? navigator.language : "es-ES") : navigator.language?.toLowerCase().startsWith("en") ? navigator.language : "en-US";
  const listener = useVoiceListener({
    lang: recLang,
    onUtterance: (text) => submitRef.current(text),
    onIssue: (issue: ListenIssue, detail?: string) => {
      if (issue === "denied") {
        setVoiceMode(false);
        setNotice(t("assistant.voiceMode.micDenied"));
      } else if (issue === "error") {
        setPaused(true);
        setNotice(t("assistant.voiceMode.micError"));
      } else if (detail !== "retry") {
        setPaused(true); // nothing heard twice in a row: stop and wait for the user, never loop
        setNotice(t("assistant.voiceMode.noSpeech"));
      }
    },
  });
  const listening = listener.listening;
  listeningRef.current = listening;
  // Spoken replies (browser Speech Synthesis only: no AI request, no credits). Never speaks while the mic is listening.
  const voice = useStanVoice(language, () => listeningRef.current);
  const { announce: announceVoice } = voice;
  const introSpoken = useRef(false);
  // STAN-EGG-01: where the user-invoked knock-knock joke is (null = no joke in progress).
  const jokeRef = useRef<KnockState>(null);

  // --- Presentation stage: today's real tasks beside a smaller Stan, optionally read aloud one item at a time ---
  const [presentation, setPresentation] = useState<{ status: PresentationStatus; tasks: PresentedTask[] } | null>(null);
  const presentToken = useRef(0);
  // Reading queue: item 0 is the spoken summary, items 1.. are the tasks. Advances only on the real end of an utterance.
  const [readIdx, setReadIdx] = useState<number | null>(null);
  const read = useRef({ on: false, idx: 0, spoke: false, queue: [] as string[] });
  const readTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelReading = () => {
    read.current.on = false;
    if (readTimer.current) clearTimeout(readTimer.current);
    readTimer.current = null;
    setReadIdx(null);
  };
  const stopVoice = () => {
    cancelReading();
    voice.stop();
  };
  const speakQueueItem = (i: number) => {
    read.current.idx = i;
    read.current.spoke = false;
    setReadIdx(i);
    announceVoice(read.current.queue[i]);
    // If speech never actually starts (blocked by the browser, no voice), stop waiting rather than sit on an item.
    if (readTimer.current) clearTimeout(readTimer.current);
    readTimer.current = setTimeout(() => {
      if (read.current.on && !read.current.spoke) cancelReading();
    }, READ_START_TIMEOUT_MS);
  };
  const beginReading = (queue: string[]) => {
    if (!voice.supported || !voice.enabled || listeningRef.current) return;
    read.current = { on: true, idx: 0, spoke: false, queue };
    speakQueueItem(0);
  };
  useEffect(() => {
    const r = read.current;
    if (!r.on) return;
    if (voice.active) {
      r.spoke = true;
      if (readTimer.current) clearTimeout(readTimer.current);
      readTimer.current = null;
      return;
    }
    if (!r.spoke) return;
    r.spoke = false;
    const next = r.idx + 1;
    if (next >= r.queue.length) {
      cancelReading(); // finished: the list stays open until the user dismisses it
      return;
    }
    r.idx = next;
    setReadIdx(next);
    readTimer.current = setTimeout(() => {
      if (read.current.on && read.current.idx === next) speakQueueItem(next);
    }, READ_ITEM_GAP_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.active]);
  // Anything that takes the floor from Stan ends the reading: the mic opening, pausing, or turning his voice off.
  useEffect(() => {
    if (read.current.on && (listening || paused || !voice.enabled)) cancelReading();
  }, [listening, paused, voice.enabled]);
  useEffect(() => () => {
    if (readTimer.current) clearTimeout(readTimer.current);
  }, []);

  async function presentTasks() {
    const token = ++presentToken.current;
    stopVoice();
    setNotice(null);
    setPresentation({ status: "loading", tasks: [] });
    try {
      const tasks = await loadTodaysTasks();
      if (token !== presentToken.current) return;
      setPresentation({ status: "ready", tasks });
      if (tasks.length === 0) {
        addMsg("stan", t("assistant.tasks.empty"));
        announceVoice(t("assistant.tasks.empty"));
      } else {
        addMsg("stan", t("assistant.tasks.shown"));
        const intro = tasks.length === 1 ? t("assistant.tasks.introOne") : t("assistant.tasks.intro", { count: tasks.length });
        beginReading([intro, ...tasks.map((k) => `${k.title}. ${statusLabel(k.status, t)}.`)]);
      }
    } catch {
      if (token !== presentToken.current) return;
      setPresentation({ status: "error", tasks: [] });
      addMsg("error", t("assistant.tasks.error"));
      announceVoice(t("assistant.tasks.error"));
    }
  }
  function closePresentation() {
    presentToken.current++;
    stopVoice();
    setPresentation(null);
  }
  const activeTaskIndex = readIdx !== null && readIdx >= 1 ? readIdx - 1 : null;

  useEffect(() => {
    setMounted(true);
    try {
      if (!window.localStorage.getItem(INTRO_SEEN_KEY)) setShowIntro(true);
    } catch {
      // storage unavailable (private mode): just skip the intro
    }
    document.body.style.overflow = "hidden";
    // Mobile keyboards shrink the visual viewport: expose its height so the panel stays above the keyboard.
    const vv = window.visualViewport;
    const syncViewport = () => {
      if (vv) document.documentElement.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
    };
    syncViewport();
    vv?.addEventListener("resize", syncViewport);

    return () => {
      document.body.style.overflow = "unset";
      vv?.removeEventListener("resize", syncViewport);
      document.documentElement.style.removeProperty("--vvh");
    };
  }, []);

  // The microphone is only ever opened by an explicit tap, and never while Stan is talking.
  function enterVoiceMode(force = false) {
    if ((voice.active && !force) || busy) return;
    setNotice(null);
    setPaused(false);
    setView("chat");
    setVoiceMode(true);
    listener.start(); // inside the click, so the browser's permission prompt is allowed
  }

  function exitVoiceMode(stopSpeech: boolean) {
    listener.stop();
    setVoiceMode(false);
    setPaused(false);
    if (stopSpeech) {
      stopVoice();
      jokeRef.current = null; // ending the voice conversation also ends a joke in progress
    }
  }

  // Stan himself is the voice control. Thinking ignores taps; speaking stops the speech and goes straight to listening.
  function handleStanTap() {
    if (busy || showIntro || fading) return;
    stayOpen();
    if (!listener.supported) {
      setNotice(t("assistant.stan.unsupported"));
      return;
    }
    if (voice.speaking) {
      stopVoice();
      enterVoiceMode(true);
    } else if (!voiceMode) {
      enterVoiceMode();
    } else {
      togglePause(); // listening or between turns -> pause; paused -> resume
    }
  }

  function openSettings() {
    stayOpen();
    setView("settings");
  }

  function togglePause() {
    stayOpen();
    if (paused) {
      setNotice(null);
      setPaused(false);
      listener.start();
    } else {
      setPaused(true);
      listener.stop();
    }
  }

  const addMsg = (role: ChatMsg["role"], text: string, response?: AssistantResponse) =>
    setMessages((m) => [...m, { id: ++msgId.current, role, text, response }]);

  async function postToAssistant(payload: Record<string, any>) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const accessToken = session?.access_token;
    if (!accessToken) throw new Error(t("assistant.notSignedIn"));

    const todayISO = toISODate(new Date());
    const tomorrowISO = toISODate(addDays(new Date(), 1));

    const res = await fetch("/api/assistant", {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ todayISO, tomorrowISO, ...payload }),
    });

    const data: AssistantResponse = await res.json();
    confirmResult(data); // the server has answered, so whatever it did is already saved (or has failed)
    if (!res.ok) throw new Error(data.message ?? t("assistant.somethingWentWrong"));
    return data;
  }

  // Intro: when voice is on, Stan introduces himself with the same words shown on screen.
  useEffect(() => {
    if (!showIntro || introSpoken.current) return;
    introSpoken.current = true;
    announceVoice([t("assistant.introHello"), t("assistant.introName"), t("assistant.introRole"), t("assistant.introTagline")].join(" "));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showIntro]);

  // Speak each new response (answers, confirmations, navigation confirmations) from the text already on screen.
  useEffect(() => {
    if (lastResponse?.message) {
      addMsg("stan", lastResponse.message, lastResponse);
      announceVoice(lastResponse.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastResponse]);

  // Shows the confirmation once the route change has finished rendering.
  useEffect(() => {
    if (navigating !== null && !navPending) {
      setLastResponse({ message: navigating });
      setNavigating(null);
      if (departure.current) beginLeaving(departure.current);
      departure.current = null;
    }
  }, [navigating, navPending]);

  const navName = (names: TranslationKey[]) => names.map((k) => t(k)).join(" › ");

  function goTo(path: string, tab: NavTab | undefined, message: string) {
    departure.current = { kind: "nav", from: currentPath(), to: path };
    setError(null);
    setLastResponse(null);
    setPendingQuestion(null);
    setInput("");
    setNavigating(message);
    // Asking for the page already showing must not stack a second copy of it for Back to step through.
    const here = window.location.pathname + window.location.search;
    startNav(() => {
      if (here === path) router.replace(path);
      else router.push(path);
    });
    // Tools / Community only read ?tab= when they first load; tell an already-open one to switch tab.
    if (tab && tab.page === pathname) window.dispatchEvent(new CustomEvent("standup:tab", { detail: tab }));
  }

  function handleNavigation(nav: Exclude<NavResult, { kind: "none" }>) {
    setInput("");
    setError(null);
    setPendingQuestion(null);
    // Today's task list covers the conversation: leave it, so the destination or the reply is seen. "Back" means just that.
    if (presentation) {
      closePresentation();
      if (nav.kind === "back") {
        setLastResponse({ message: t("assistant.nav.back") });
        return;
      }
    }
    if (nav.kind === "back") {
      // Where the browser can tell, it also knows when the only earlier page is outside the app.
      const history = (window as unknown as { navigation?: { canGoBack?: boolean } }).navigation;
      if (window.history.length <= 1 || history?.canGoBack === false) {
        setLastResponse({ message: t("assistant.nav.noHistory") });
        return;
      }
      setLastResponse(null);
      departure.current = { kind: "nav", from: currentPath(), to: null };
      setNavigating(t("assistant.nav.back"));
      startNav(() => {
        router.back();
      });
      return;
    }
    if (nav.kind === "unknown") {
      setLastResponse({ message: t("assistant.nav.unknown") });
      return;
    }
    if (nav.kind === "ambiguous") {
      setLastResponse({ message: t("assistant.nav.which"), navOptions: nav.options });
      return;
    }
    let message: string;
    if (nav.dateISO && nav.names.length === 0) {
      const date = new Intl.DateTimeFormat(language, { weekday: "long", month: "short", day: "numeric" }).format(new Date(`${nav.dateISO}T00:00:00`));
      message = t("assistant.nav.openedDate", { date });
    } else if (nav.note === "teamGoals") {
      message = t("assistant.nav.teamGoals");
    } else {
      message = t("assistant.nav.opened", { name: navName(nav.names) });
    }
    goTo(nav.path, nav.tab, message);
  }

  function handleSend() {
    void submit(input);
  }

  async function submit(raw: string) {
    const message = raw.trim();
    if (!message || busy || inFlight.current || fadingRef.current) return;
    // The same words twice in a row within a moment are one request (a double tap, or an echoed transcript).
    const now = Date.now();
    if (lastSubmit.current.text === message && now - lastSubmit.current.at < 2500) return;
    lastSubmit.current = { text: message, at: now };
    addMsg("user", message);
    stayOpen(); // a new request decides afresh whether Stan leaves
    const recentGoalId = recentGoal.current; // only the very next request may mean it
    recentGoal.current = undefined;
    setConfirmation(null);

    // "Bye Stan": a short farewell, then he closes. Local, no AI request.
    if (isFarewell(message)) {
      if (presentation) closePresentation();
      jokeRef.current = null;
      setInput("");
      setError(null);
      setPendingQuestion(null);
      setLastResponse({ message: t("assistant.bye") });
      beginLeaving({ kind: "bye" });
      return;
    }

    // The knock-knock Easter egg: only when asked for, and only ever advanced by the user's own replies. No AI request.
    const sayJoke = (line: string, playful?: boolean) => {
      if (message === input.trim()) setInput("");
      setError(null);
      setPendingQuestion(null);
      setLastResponse({ message: line, ...(playful ? { playful: true } : {}) });
    };
    // Asking for the joke (again) always starts it from the top, even in the middle of one.
    if (isKnockJokeRequest(message)) {
      const start = startKnockJoke(Date.now());
      jokeRef.current = start.state;
      sayJoke(start.line);
      return;
    }
    const todayISO = toISODate(new Date());
    const joke = stepKnockJoke(jokeRef.current, message, Date.now(), Math.random, (m) => resolveNavigation(m, todayISO).kind !== "none" || isTodayTasksRequest(m));
    if (joke.kind === "reply") {
      jokeRef.current = joke.state;
      sayJoke(joke.line, joke.punchline);
      return;
    }
    if (joke.kind === "cancel") {
      jokeRef.current = null;
      stopVoice();
      sayJoke(t("assistant.joke.cancelled"));
      return;
    }
    if (joke.kind === "clarify") {
      // Not a joke reply and not a change of topic: stay on this stage and say what is expected. Local, no AI.
      jokeRef.current = joke.state;
      sayJoke(t(joke.stage === "who" ? "assistant.joke.clarifyWho" : "assistant.joke.clarifyDing"));
      return;
    }
    jokeRef.current = null; // nothing in progress, expired, or the user clearly moved on: handle the message normally

    // "Show me today's tasks" is answered from the user's real data, right here: no AI request, no usage credit.
    if (isTodayTasksRequest(message)) {
      if (message === input.trim()) setInput("");
      void presentTasks();
      return;
    }

    // Plain navigation ("open my notes", "go back", "show Friday") is resolved right here: no AI request,
    // so it costs no usage. Anything else falls through to the Assistant as before.
    const nav = resolveNavigation(message, toISODate(new Date()));
    if (nav.kind !== "none") {
      handleNavigation(nav);
      return;
    }

    inFlight.current = true;
    setSending(true);
    setSendingKind("message");
    setError(null);
    setLastResponse(null);

    try {
      const data = await postToAssistant({ message, recentGoalId, ...(pendingQuestion ? { history: pendingQuestion } : {}) });
      recentGoal.current = data.actionTaken ? data.goalId : undefined;
      setLastResponse(data);
      setInput("");
      // A reply with no action and no confirm step is a question or a refusal: keep it as context for the next message.
      setPendingQuestion(data.actionTaken || data.requiresConfirmation ? null : { user: message, assistant: data.message });
      if (data.actionTaken) onActionTaken();
    } catch (e: any) {
      setError(e?.message ?? t("assistant.somethingWentWrong"));
    } finally {
      inFlight.current = false;
      setSending(false);
      setSendingKind(null);
    }
  }
  submitRef.current = (text) => void submit(text);

  // --- STAN-UI-10: closing himself ---
  function beginLeaving(next: Leaving) {
    heard.current = false;
    setLeaving(next);
  }
  function stayOpen() {
    departure.current = null;
    setLeaving(null);
  }
  // Let Stan finish the short line he is saying (or give it a moment to be read), then fade, if the destination is really showing.
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    setOverdue(false);
    if (!leaving) return;
    const id = setTimeout(() => setOverdue(true), SPEECH_LIMIT_MS);
    return () => clearTimeout(id);
  }, [leaving]);
  useEffect(() => {
    if (!leaving || fading) return;
    if (voice.active && !overdue) {
      heard.current = true;
      return;
    }
    const beat = heard.current || overdue ? AFTER_SPEECH_MS : leaving.kind === "bye" ? BYE_BEAT_MS : NAV_BEAT_MS;
    let tries = 0;
    let id: ReturnType<typeof setTimeout>;
    const check = () => {
      if (hasArrived(leaving)) {
        fadingRef.current = true;
        setFading(true);
      } else if (++tries < ARRIVAL_TRIES) id = setTimeout(check, ARRIVAL_RETRY_MS);
      else setLeaving(null); // it never got there: stay open
    };
    id = setTimeout(check, beat);
    return () => clearTimeout(id);
  }, [leaving, voice.active, overdue, fading]);
  const closeRef = useRef<() => void>(() => {});
  closeRef.current = () => onClose(messages);
  useEffect(() => {
    if (!fading) return;
    listener.stop();
    stopVoice();
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const id = setTimeout(() => closeRef.current(), still ? 0 : FADE_MS);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fading]);
  const busyRef = useRef(false);
  busyRef.current = busy;

  // remove_goal is the only irreversible one of the 5 tools, so the server
  // never executes it straight off a model decision — it comes back here as
  // requiresConfirmation instead, and only a deliberate tap on this button
  // resends the exact same tool call with confirmedAction to actually apply it.
  async function handleConfirmDelete() {
    if (!lastResponse?.confirmAction || sending || inFlight.current) return;

    inFlight.current = true;
    setConfirmation(null);
    setSending(true);
    setSendingKind("confirm");
    setError(null);

    try {
      const data = await postToAssistant({ confirmedAction: lastResponse.confirmAction });
      recentGoal.current = data.actionTaken ? data.goalId : undefined;
      setLastResponse(data);
      if (data.actionTaken) onActionTaken();
    } catch (e: any) {
      setError(e?.message ?? t("assistant.somethingWentWrong"));
    } finally {
      inFlight.current = false;
      setSending(false);
      setSendingKind(null);
    }
  }

  function handleCancelDelete() {
    setLastResponse(null);
  }

  // Ring/status state comes straight from the real request lifecycle -- no timers, no invented stages.
  function dismissIntro() {
    try {
      window.localStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      // ignore
    }
    setShowIntro(false);
  }

  const presenting = presentation !== null && !showIntro;
  const orbState: "intro" | "idle" | "thinking" | "acting" | "finished" | "error" = showIntro
    ? "intro"
    : busy || presentation?.status === "loading"
    ? sendingKind === "confirm"
      ? "acting"
      : "thinking"
    : error
      ? "error"
      : lastResponse
        ? "finished"
        : "idle";
  // Stan keeps his talking pose across the short pauses between spoken chunks, so he does not flick to another pose mid-reply.
  const [speakingHeld, setSpeakingHeld] = useState(false);
  useEffect(() => {
    if (voice.speaking) {
      setSpeakingHeld(true);
      return;
    }
    const t = setTimeout(() => setSpeakingHeld(false), 700);
    return () => clearTimeout(t);
  }, [voice.speaking]);
  const mascotState: StanState = showIntro
    ? voice.speaking
      ? "speaking"
      : "greeting"
    : orbState === "thinking"
      ? "thinking"
      : orbState === "acting"
        ? "acting"
        : orbState === "error"
          ? "error"
          : listening
            ? "listening"
            : speakingHeld
              ? "speaking"
              : voiceMode && paused
                ? "paused"
                : orbState === "finished" && ((lastResponse?.actionTaken && !lastResponse.unchanged) || lastResponse?.playful)
                ? "success"
                : "idle";
  const mouth = useMouth(voice.speaking, voice.wordEvent);
  const stanLabel =
    mascotState === "thinking" || mascotState === "acting"
      ? t("assistant.stan.thinking")
      : voice.speaking
        ? t("assistant.stan.speaking")
        : mascotState === "listening"
          ? t("assistant.stan.listening")
          : mascotState === "paused"
            ? t("assistant.stan.paused")
            : voiceMode
              ? t("assistant.stan.listening")
              : t("assistant.stan.start");
  const stanTap = (height: number, cls: string) => (
    <button
      type="button"
      className="stan-tap"
      onClick={handleStanTap}
      aria-label={stanLabel}
      title={stanLabel}
      aria-disabled={busy || undefined}
      data-state={mascotState}
      data-testid="stan-tap"
    >
      <StanMascot state={mascotState} height={height} className={cls} expressive mouth={mouth.shape} mouthSource={mouth.source} />
    </button>
  );
  const statusText =
    orbState === "thinking"
      ? t("assistant.thinking")
      : orbState === "acting"
        ? t("assistant.takingAction")
        : orbState === "error"
          ? t("assistant.somethingWentWrong")
          : orbState === "finished"
            ? lastResponse?.actionTaken && !lastResponse.unchanged
              ? t("assistant.actionCompleted")
              : lastResponse?.requiresConfirmation
                ? t("assistant.needsConfirm")
                : t("assistant.reply")
            : t("assistant.ready");
  const shownStatus =
    voice.speaking && !busy && orbState !== "error"
      ? t("assistant.speaking")
      : listening && !busy
        ? listener.hearing
          ? t("assistant.voiceMode.hearing")
          : t("assistant.listening")
        : voiceMode && paused && !busy
          ? t("assistant.voiceMode.paused")
          : statusText;

  // Esc dismisses, but never mid-request. (Never closes by itself after an action.)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || fadingRef.current) return;
      if (presentation) closePresentation(); // Esc leaves the presentation first, then the Assistant
      else if (!busy) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, onClose, presentation]);

  // --- Voice Conversation lifecycle, driven by real events (recognition results, request results, speech playback) ---
  // Listening may run only when nothing else is going on: not while a request is in flight, not while Stan is
  // speaking (or about to), not while Settings is open, and not while a delete is waiting for an explicit tap.
  const awaitingConfirm = !!lastResponse?.requiresConfirmation && !error;
  const canListen = voiceMode && !leaving && !paused && view === "chat" && !busy && !voice.active && !awaitingConfirm && listener.supported && presentation?.status !== "loading" && readIdx === null;
  useEffect(() => {
    if (!canListen || listening) return;
    // Resume a short beat after Stan's voice has ended, so his own speech is never picked up as the user's.
    const id = setTimeout(() => listener.start(), RESUME_LISTEN_DELAY_MS);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canListen, listening]);
  useEffect(() => {
    if (!canListen && listening) listener.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canListen, listening]);

  // The app going to the background ends listening and speech; the conversation waits, paused.
  useEffect(() => {
    function onHidden() {
      if (!document.hidden) return;
      listener.stop();
      stopVoice();
      setPaused(true);
    }
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (error) addMsg("error", error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);

  const responseExtras = (r: AssistantResponse) => (
    <>
      {r.requiresConfirmation && (
        <div className="assistant-orb-confirm-row">
          <button onClick={handleConfirmDelete} disabled={busy} className="assistant-orb-danger">
            {r.confirmAction?.name === "remove_goal"
              ? sending ? t("assistant.deleting") : t("assistant.yesDeleteIt")
              : sending ? t("assistant.applying") : t("assistant.yesDoIt")}
          </button>
          <button onClick={handleCancelDelete} disabled={busy} className="assistant-orb-secondary">
            {t("assistant.cancel")}
          </button>
        </div>
      )}
      {r.navOptions && (
        <div className="assistant-orb-options">
          {r.navOptions.map((o) => (
            <button
              key={o.path}
              type="button"
              disabled={busy}
              className="assistant-orb-option"
              onClick={() => goTo(o.path, o.tab, o.note === "teamGoals" ? t("assistant.nav.teamGoals") : t("assistant.nav.opened", { name: navName(o.names) }))}
            >
              {navName(o.names)}
            </button>
          ))}
        </div>
      )}
    </>
  );
  const transcript: TranscriptMessage[] = messages.map((m) => ({
    id: m.id,
    role: m.role,
    text: m.text,
    done: !!m.response?.actionTaken && !m.response.unchanged,
    confirm: !!m.response?.requiresConfirmation && m.response === lastResponse && !error, // still waiting for the tap
    extras: m.response && m.response === lastResponse && !error ? responseExtras(m.response) : undefined,
  }));
  const activity = voice.speaking ? "speaking" : listener.hearing ? "hearing" : listening ? "listening" : "off";

  const modalContent = (
    <div
      className={fading ? "assistant-orb-backdrop assistant-orb-backdrop--leaving" : "assistant-orb-backdrop"}
      data-testid="assistant-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="assistant-orb"
        data-state={orbState}
        data-speaking={voice.speaking}
        data-listening={listening}
        role="dialog"
        aria-modal="true"
        aria-label={t("assistant.title")}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Only these two rotate; the face and everything in it stay still. */}
        <div className="assistant-orb-glow" aria-hidden="true" />
        <div className="assistant-orb-ring" aria-hidden="true" />
        <div className="assistant-orb-sweep" aria-hidden="true" />

        <div className="assistant-orb-face">
          <button
            type="button"
            onClick={() => onClose()}
            disabled={busy}
            aria-label={t("assistant.close")}
            title={t("assistant.close")}
            className="assistant-orb-close"
          >
            <X size={15} />
          </button>


          {showIntro ? (
            <div className="assistant-orb-intro">
              {voice.supported && (
                <>
                <button
                  type="button"
                  onClick={() => voice.setEnabled(!voice.enabled)}
                  aria-label={voice.enabled ? t("assistant.voice.turnOff") : t("assistant.voice.turnOn")}
                  title={voice.enabled ? t("assistant.voice.turnOff") : t("assistant.voice.turnOn")}
                  aria-pressed={voice.enabled}
                  data-testid="stan-voice-toggle"
                  className="assistant-orb-voice"
                >
                  {voice.enabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                </button>
                <button
                  type="button"
                  onClick={voice.replay}
                  disabled={!voice.hasLatest || listening}
                  aria-label={t("assistant.voice.replay")}
                  title={t("assistant.voice.replay")}
                  data-testid="stan-voice-replay"
                  className="assistant-orb-voice assistant-orb-voice--replay"
                >
                  <RotateCcw size={14} />
                </button>
                </>
              )}
              <StanMascot state={voice.speaking ? "speaking" : "greeting"} height={96} />
              <p className="assistant-orb-intro-hello">{t("assistant.introHello")}</p>
              <h2 className="assistant-orb-intro-name">{t("assistant.introName")}</h2>
              <p className="assistant-orb-intro-role">{t("assistant.introRole")}</p>
              <p className="assistant-orb-intro-tagline">{t("assistant.introTagline")}</p>
              <button type="button" onClick={dismissIntro} className="assistant-orb-intro-start" autoFocus>
                {t("assistant.introStart")}
              </button>
            </div>
          ) : view === "settings" ? (
            <VoiceSettingsPanel voice={voice} onBack={() => setView("chat")} />
          ) : presenting ? (
            <div className="assistant-orb-stage" data-stage="presentation" data-testid="assistant-stage">
              <TaskPresentation
                status={presentation!.status}
                tasks={presentation!.tasks}
                activeIndex={activeTaskIndex}
                onRetry={() => void presentTasks()}
                lead={stanTap(84, "stan-stage-mascot")}
                statusText={shownStatus}
              />
              {notice && (
                <p className="assistant-orb-notice" role="alert">
                  {notice}
                </p>
              )}
              <div className="assistant-orb-voicebar" data-testid="voice-controls">
                <button type="button" className="assistant-tasks-back" onClick={closePresentation} aria-label={t("assistant.tasks.back")} title={t("assistant.tasks.back")} data-testid="tasks-back">
                  <ArrowLeft size={14} /> {t("assistant.tasks.backShort")}
                </button>
                {voiceMode && (
                  <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={togglePause} aria-pressed={paused} aria-label={paused ? t("assistant.voiceMode.resume") : t("assistant.voiceMode.pause")} title={paused ? t("assistant.voiceMode.resume") : t("assistant.voiceMode.pause")} data-testid="voice-pause">
                    {paused ? <Play size={15} /> : <Pause size={15} />}
                  </button>
                )}
                {voice.supported && (
                  <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={() => voice.setEnabled(!voice.enabled)} aria-pressed={voice.enabled} aria-label={voice.enabled ? t("assistant.voice.turnOff") : t("assistant.voice.turnOn")} title={voice.enabled ? t("assistant.voice.turnOff") : t("assistant.voice.turnOn")} data-testid="stan-voice-toggle">
                    {voice.enabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                  </button>
                )}
                <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={openSettings} aria-label={t("assistant.voiceSettings.title")} title={t("assistant.voiceSettings.title")} data-testid="voice-settings-btn">
                  <Settings2 size={15} />
                </button>
                {voiceMode && (
                  <button type="button" className="assistant-orb-voice assistant-orb-voice--inline assistant-orb-voice--end" onClick={() => exitVoiceMode(true)} aria-label={t("assistant.voiceMode.end")} title={t("assistant.voiceMode.end")} data-testid="voice-end">
                    <PhoneOff size={15} />
                  </button>
                )}
              </div>
            </div>
          ) : voiceMode ? (
            <>
              <div className="assistant-orb-vhead">
                {stanTap(84, "stan-voice-mascot")}
                <p className="assistant-orb-status assistant-orb-vstatus" role="status" aria-live="polite">
                  {shownStatus}
                </p>
              </div>
              <VoiceTranscript messages={transcript} interim={listener.interim} memory={scrollMemory} />
              {notice && (
                <p className="assistant-orb-notice" role="alert">
                  {notice}
                </p>
              )}
              <div className="assistant-orb-activity" data-activity={activity} aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
                <i />
              </div>
              <div className="assistant-orb-voicebar" data-testid="voice-controls">
                <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={togglePause} aria-pressed={paused} aria-label={paused ? t("assistant.voiceMode.resume") : t("assistant.voiceMode.pause")} title={paused ? t("assistant.voiceMode.resume") : t("assistant.voiceMode.pause")} data-testid="voice-pause">
                  {paused ? <Play size={15} /> : <Pause size={15} />}
                </button>
                {voice.supported && (
                  <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={() => voice.setEnabled(!voice.enabled)} aria-pressed={voice.enabled} aria-label={voice.enabled ? t("assistant.voice.turnOff") : t("assistant.voice.turnOn")} title={voice.enabled ? t("assistant.voice.turnOff") : t("assistant.voice.turnOn")} data-testid="stan-voice-toggle">
                    {voice.enabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                  </button>
                )}
                <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={() => exitVoiceMode(false)} aria-label={t("assistant.voiceMode.keyboard")} title={t("assistant.voiceMode.keyboard")} data-testid="voice-keyboard">
                  <Keyboard size={15} />
                </button>
                <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={openSettings} aria-label={t("assistant.voiceSettings.title")} title={t("assistant.voiceSettings.title")} data-testid="voice-settings-btn">
                  <Settings2 size={15} />
                </button>
                <button type="button" className="assistant-orb-voice assistant-orb-voice--inline assistant-orb-voice--end" onClick={() => exitVoiceMode(true)} aria-label={t("assistant.voiceMode.end")} title={t("assistant.voiceMode.end")} data-testid="voice-end">
                  <PhoneOff size={15} />
                </button>
              </div>
            </>
          ) : (
          <>
          <div className="assistant-orb-head">
            {stanTap(170, "stan-orb-mascot")}
            <div className="assistant-orb-head-text">
              <h2 className="assistant-orb-title">{t("assistant.title")}</h2>
              <p className="assistant-orb-subtitle">{t("assistant.subtitle")}</p>
            </div>
            <p className="assistant-orb-status" role="status" aria-live="polite">
              {shownStatus}
            </p>
          </div>

          <CompactInput
            value={input}
            onChange={(v) => {
              stayOpen(); // typing again means the user is not done
              setInput(v);
            }}
            onSend={handleSend}
            disabled={busy}
            busy={busy}
            placeholder={t("assistant.inputCompact")}
            sendLabel={t("assistant.send")}
          />

          <div className="assistant-orb-actions">
            {voice.supported && (
                <button
                  type="button"
                  onClick={() => voice.setEnabled(!voice.enabled)}
                  aria-label={voice.enabled ? t("assistant.voice.turnOff") : t("assistant.voice.turnOn")}
                  title={voice.enabled ? t("assistant.voice.turnOff") : t("assistant.voice.turnOn")}
                  aria-pressed={voice.enabled}
                  data-testid="stan-voice-toggle"
                  className="assistant-orb-voice assistant-orb-voice--inline"
                >
                  {voice.enabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                </button>
            )}
            {voice.supported && (
                <button
                  type="button"
                  onClick={voice.replay}
                  disabled={!voice.hasLatest || listening}
                  aria-label={t("assistant.voice.replay")}
                  title={t("assistant.voice.replay")}
                  data-testid="stan-voice-replay"
                  className="assistant-orb-voice assistant-orb-voice--inline assistant-orb-voice--replay"
                >
                  <RotateCcw size={14} />
                </button>
            )}
            <button type="button" className="assistant-orb-voice assistant-orb-voice--inline" onClick={openSettings} aria-label={t("assistant.voiceSettings.title")} title={t("assistant.voiceSettings.title")} data-testid="voice-settings-btn">
              <Settings2 size={15} />
            </button>
          </div>

          {/* The same history as the voice view, in the typing view's own area. */}
          <VoiceTranscript
            messages={transcript}
            className="assistant-orb-output"
            testId="text-transcript"
            memory={scrollMemory}
            footerKey={`${notice ?? ""}|${error ?? ""}|${lastResponse?.remaining ?? ""}`}
            footer={
              <>
                {notice && !error && <div className="assistant-orb-msg assistant-orb-msg--error" role="alert">{notice}</div>}
                {typeof lastResponse?.remaining === "number" && (
                  <div className="assistant-orb-remaining">{t("assistant.remainingActions", { count: lastResponse.remaining })}</div>
                )}
              </>
            }
          />
          </>
          )}
          {confirmation && <ActionConfirmation key={confirmation.id} tone={confirmation.tone} text={t(confirmation.key)} onDone={() => setConfirmation(null)} />}
        </div>
      </div>
    </div>
  );

  if (!mounted) return null;
  return createPortal(modalContent, document.body);
}
