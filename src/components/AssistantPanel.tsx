"use client";

import { useState, useEffect, useRef, useTransition } from "react";
import { useRouter, usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import { X, Mic, StopCircle, CheckCircle2, Volume2, VolumeX, RotateCcw } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { toISODate, addDays } from "@/lib/supabase/db";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import type { TranslationKey } from "@/lib/i18n/en";
import StanMascot, { type StanState } from "@/components/StanMascot";
import { useStanVoice } from "@/lib/assistant/voice";
import { resolveNavigation, type NavTab, type NavOption, type NavResult } from "@/lib/assistant/navigation";

type ToolCall = { name: string; input: Record<string, any> };

type AssistantResponse = {
  message: string;
  actionTaken?: string;
  remaining?: number;
  requiresConfirmation?: boolean;
  confirmAction?: ToolCall;
  navOptions?: NavOption[]; // "which one?" choices for an ambiguous navigation request
};

type AssistantPanelProps = {
  onClose: () => void;
  onActionTaken: () => void;
};

/** Which real request is in flight: a message to the model ("thinking"), or the confirmed delete that is applied directly ("acting"). */
type SendingKind = "message" | "confirm";

// Remembered per device: the introduction shows only the first time the Assistant is opened.
const INTRO_SEEN_KEY = "standup.assistant.introSeen";

/** Quick-access assistant — add a goal or act on an existing one via a short plain-language request. Free tier, capped monthly (see src/lib/assistant/usage.ts); single-turn per submission, not a persistent chat thread. Shown as a circular pop-up whose outer colour ring rotates while a request is genuinely in flight (see .assistant-orb in globals.css). */
export default function AssistantPanel({ onClose, onActionTaken }: AssistantPanelProps) {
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
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const recognitionRef = useRef<any>(null);
  const listeningRef = useRef(false);
  listeningRef.current = listening;
  // Spoken replies (browser Speech Synthesis only: no AI request, no credits). Never speaks while the mic is listening.
  const voice = useStanVoice(language, () => listeningRef.current);
  const { announce: announceVoice } = voice;
  const introSpoken = useRef(false);

  useEffect(() => {
    setMounted(true);
    try {
      if (!window.localStorage.getItem(INTRO_SEEN_KEY)) setShowIntro(true);
    } catch {
      // storage unavailable (private mode): just skip the intro
    }
    document.body.style.overflow = "hidden";

    // Browser-native speech-to-text — Chrome (desktop and Android) supports
    // it well, Safari/iOS is spotty, Firefox doesn't have it at all. Just
    // hide the mic button entirely rather than show something that'll
    // silently fail on an unsupported browser.
    const SpeechRecognitionCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognitionCtor) setVoiceSupported(true);

    return () => {
      document.body.style.overflow = "unset";
      recognitionRef.current?.abort?.();
    };
  }, []);

  function toggleListening() {
    if (voice.speaking) return; // the microphone stays off while Stan is talking
    if (listening) {
      recognitionRef.current?.stop?.();
      return;
    }

    const SpeechRecognitionCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) return;

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event: any) => {
      const transcript = event.results[0]?.[0]?.transcript ?? "";
      if (!transcript) return;
      // Fills the box rather than sending automatically — a misheard word
      // shouldn't be able to trigger the wrong action on a real goal
      // without a chance to glance at it first.
      setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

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
    if (lastResponse?.message) announceVoice(lastResponse.message);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastResponse]);

  // Shows the confirmation once the route change has finished rendering.
  useEffect(() => {
    if (navigating !== null && !navPending) {
      setLastResponse({ message: navigating });
      setNavigating(null);
    }
  }, [navigating, navPending]);

  const navName = (names: TranslationKey[]) => names.map((k) => t(k)).join(" › ");

  function goTo(path: string, tab: NavTab | undefined, message: string) {
    setError(null);
    setLastResponse(null);
    setPendingQuestion(null);
    setInput("");
    setNavigating(message);
    startNav(() => {
      router.push(path);
    });
    // Tools / Community only read ?tab= when they first load; tell an already-open one to switch tab.
    if (tab && tab.page === pathname) window.dispatchEvent(new CustomEvent("standup:tab", { detail: tab }));
  }

  function handleNavigation(nav: Exclude<NavResult, { kind: "none" }>) {
    setInput("");
    setError(null);
    setPendingQuestion(null);
    if (nav.kind === "back") {
      if (typeof window !== "undefined" && window.history.length <= 1) {
        setLastResponse({ message: t("assistant.nav.noHistory") });
        return;
      }
      setLastResponse(null);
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

  async function handleSend() {
    const message = input.trim();
    if (!message || busy) return;

    // Plain navigation ("open my notes", "go back", "show Friday") is resolved right here: no AI request,
    // so it costs no usage. Anything else falls through to the Assistant as before.
    const nav = resolveNavigation(message, toISODate(new Date()));
    if (nav.kind !== "none") {
      handleNavigation(nav);
      return;
    }

    setSending(true);
    setSendingKind("message");
    setError(null);
    setLastResponse(null);

    try {
      const data = await postToAssistant({ message, ...(pendingQuestion ? { history: pendingQuestion } : {}) });
      setLastResponse(data);
      setInput("");
      // A reply with no action and no confirm step is a question or a refusal: keep it as context for the next message.
      setPendingQuestion(data.actionTaken || data.requiresConfirmation ? null : { user: message, assistant: data.message });
      if (data.actionTaken) onActionTaken();
    } catch (e: any) {
      setError(e?.message ?? t("assistant.somethingWentWrong"));
    } finally {
      setSending(false);
      setSendingKind(null);
    }
  }

  // remove_goal is the only irreversible one of the 5 tools, so the server
  // never executes it straight off a model decision — it comes back here as
  // requiresConfirmation instead, and only a deliberate tap on this button
  // resends the exact same tool call with confirmedAction to actually apply it.
  async function handleConfirmDelete() {
    if (!lastResponse?.confirmAction || sending) return;

    setSending(true);
    setSendingKind("confirm");
    setError(null);

    try {
      const data = await postToAssistant({ confirmedAction: lastResponse.confirmAction });
      setLastResponse(data);
      if (data.actionTaken) onActionTaken();
    } catch (e: any) {
      setError(e?.message ?? t("assistant.somethingWentWrong"));
    } finally {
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

  const orbState: "intro" | "idle" | "thinking" | "acting" | "finished" | "error" = showIntro
    ? "intro"
    : busy
    ? sendingKind === "confirm"
      ? "acting"
      : "thinking"
    : error
      ? "error"
      : lastResponse
        ? "finished"
        : "idle";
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
            : voice.speaking
              ? "speaking"
              : orbState === "finished" && lastResponse?.actionTaken
              ? "success"
              : "idle";
  const statusText =
    orbState === "thinking"
      ? t("assistant.thinking")
      : orbState === "acting"
        ? t("assistant.takingAction")
        : orbState === "error"
          ? t("assistant.somethingWentWrong")
          : orbState === "finished"
            ? lastResponse?.actionTaken
              ? t("assistant.actionCompleted")
              : lastResponse?.requiresConfirmation
                ? t("assistant.needsConfirm")
                : t("assistant.reply")
            : t("assistant.ready");
  const shownStatus = voice.speaking && !busy && orbState !== "error" ? t("assistant.speaking") : statusText;

  // Esc dismisses, but never mid-request. (Never closes by itself after an action.)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const modalContent = (
    <div
      className="assistant-orb-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="assistant-orb"
        data-state={orbState}
        data-speaking={voice.speaking}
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
            onClick={onClose}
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
          ) : (
          <>
          <div className="assistant-orb-head">
            <StanMascot state={mascotState} height={170} className="stan-orb-mascot" />
            <div className="assistant-orb-head-text">
              <h2 className="assistant-orb-title">{t("assistant.title")}</h2>
              <p className="assistant-orb-subtitle">{t("assistant.subtitle")}</p>
            </div>
            <p className="assistant-orb-status" role="status" aria-live="polite">
              {shownStatus}
            </p>
          </div>

          <div className="assistant-orb-input">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              disabled={busy}
              placeholder={listening ? t("assistant.listeningPlaceholder") : t("assistant.inputPlaceholder")}
              aria-label={t("assistant.inputPlaceholder")}
              autoFocus
              rows={2}
            />
            {voiceSupported && (
              <button
                type="button"
                onClick={toggleListening}
                disabled={busy || voice.speaking}
                title={listening ? t("assistant.stopListening") : t("assistant.speakInstead")}
                aria-label={listening ? t("assistant.stopListening") : t("assistant.speakInstead")}
                className="assistant-orb-mic"
                data-listening={listening}
              >
                {listening ? <StopCircle size={15} /> : <Mic size={15} />}
              </button>
            )}
          </div>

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
            <button onClick={handleSend} disabled={busy || !input.trim()} className="assistant-orb-send">
              {busy ? t("assistant.thinking") : t("assistant.send")}
            </button>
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
          </div>

          <div className="assistant-orb-output" aria-live="polite">
            {error && <div className="assistant-orb-msg assistant-orb-msg--error">{error}</div>}

            {lastResponse && !error && lastResponse.requiresConfirmation && (
              <div className="assistant-orb-msg assistant-orb-msg--confirm">
                <div>{lastResponse.message}</div>
                <div className="assistant-orb-confirm-row">
                  <button onClick={handleConfirmDelete} disabled={busy} className="assistant-orb-danger">
                    {sending ? t("assistant.deleting") : t("assistant.yesDeleteIt")}
                  </button>
                  <button onClick={handleCancelDelete} disabled={busy} className="assistant-orb-secondary">
                    {t("assistant.cancel")}
                  </button>
                </div>
              </div>
            )}

            {lastResponse && !error && !lastResponse.requiresConfirmation && (
              <div className="assistant-orb-msg">
                {lastResponse.actionTaken && <CheckCircle2 className="inline-block text-emerald-400 mr-1 align-text-bottom" size={14} />}
                {lastResponse.message}
              </div>
            )}

            {lastResponse?.navOptions && !error && (
              <div className="assistant-orb-options">
                {lastResponse.navOptions.map((o) => (
                  <button
                    key={o.path}
                    type="button"
                    disabled={busy}
                    className="assistant-orb-option"
                    onClick={() =>
                      goTo(o.path, o.tab, o.note === "teamGoals" ? t("assistant.nav.teamGoals") : t("assistant.nav.opened", { name: navName(o.names) }))
                    }
                  >
                    {navName(o.names)}
                  </button>
                ))}
              </div>
            )}

            {typeof lastResponse?.remaining === "number" && (
              <div className="assistant-orb-remaining">{t("assistant.remainingActions", { count: lastResponse.remaining })}</div>
            )}
          </div>
          </>
          )}
        </div>
      </div>
    </div>
  );

  if (!mounted) return null;
  return createPortal(modalContent, document.body);
}
