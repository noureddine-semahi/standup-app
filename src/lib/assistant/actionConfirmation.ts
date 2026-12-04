// STAN-FEEDBACK-13: which server results get a confirmation over Stan, and what it says. It is decided only from the
// server's answer, which arrives after the writes: nothing here guesses or announces an action ahead of that.
import type { TranslationKey } from "@/lib/i18n/en";

export const CONFIRMATION_MS = 2500;
export const CONFIRMATION_FADE_MS = 300; // matches .assistant-orb-done in globals.css

const SUCCESS: Record<string, TranslationKey> = {
  add_goal: "assistant.done.add_goal",
  reschedule_goal: "assistant.done.reschedule_goal",
  update_goal_status: "assistant.done.update_goal_status",
  edit_checklist: "assistant.done.edit_checklist",
};

export type ActionResult = { actionTaken?: string; actionFailed?: string; unchanged?: boolean };
export type Confirmation = { tone: "success" | "unchanged" | "failed"; key: TranslationKey };

export function confirmationFor(result: ActionResult): Confirmation | null {
  if (result.actionFailed) return SUCCESS[result.actionFailed] ? { tone: "failed", key: "assistant.done.failed" } : null;
  const key = result.actionTaken ? SUCCESS[result.actionTaken] : undefined;
  if (!key) return null;
  return result.unchanged ? { tone: "unchanged", key: "assistant.done.unchanged" } : { tone: "success", key };
}
