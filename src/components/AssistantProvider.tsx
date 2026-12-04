"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import AssistantPanel, { type ChatMsg } from "@/components/AssistantPanel";

// One Assistant for the whole signed-in app. It lives in the /standup layout, which Next keeps mounted while
// the page underneath changes, so the conversation, input and any in-flight request survive navigation and it
// closes when the user dismisses it, says goodbye, or a navigation they asked for has landed (STAN-UI-10). Pages open it with useAssistant() and, if they show data the
// Assistant can change, refresh themselves through useOnAssistantAction().

type AssistantContextValue = {
  openAssistant: () => void;
  /** True while the circular Assistant is showing (the header capsule stops rotating then). */
  isOpen: boolean;
  subscribeToActions: (fn: () => void) => () => void;
};

const AssistantContext = createContext<AssistantContextValue | null>(null);

export function AssistantProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const listeners = useRef(new Set<() => void>());
  // The conversation, carried over when Stan closes himself. Memory only, and dropped when the user dismisses him.
  const [kept, setKept] = useState<ChatMsg[]>([]);

  // One instance only: if it is already open, a second entry point just brings it to the front and focuses the input.
  const openAssistant = useCallback(() => {
    setOpen(true);
    setTimeout(() => document.querySelector<HTMLTextAreaElement>(".assistant-orb textarea")?.focus(), 0);
  }, []);
  const subscribeToActions = useCallback((fn: () => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);
  const notifyAction = useCallback(() => {
    listeners.current.forEach((fn) => fn());
  }, []);

  const value = useMemo(() => ({ openAssistant, subscribeToActions, isOpen: open }), [openAssistant, subscribeToActions, open]);

  return (
    <AssistantContext.Provider value={value}>
      {children}
      {open && (
        <AssistantPanel
          history={kept}
          onClose={(keep) => {
            setKept(keep ?? []);
            setOpen(false);
          }}
          onActionTaken={notifyAction}
        />
      )}
    </AssistantContext.Provider>
  );
}

const NO_ASSISTANT: AssistantContextValue = { openAssistant: () => {}, subscribeToActions: () => () => {}, isOpen: false };

/** Outside a provider (e.g. an isolated component test) this is a harmless no-op. */
export function useAssistant() {
  return useContext(AssistantContext) ?? NO_ASSISTANT;
}

/** Runs `onAction` whenever the Assistant actually changes something, using the latest closure. */
export function useOnAssistantAction(onAction: () => void) {
  const { subscribeToActions } = useAssistant();
  const ref = useRef(onAction);
  ref.current = onAction;
  useEffect(() => subscribeToActions(() => ref.current()), [subscribeToActions]);
}
