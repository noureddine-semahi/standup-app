// STAN-UI-10: timings for the Assistant closing itself after a navigation or a goodbye.
export const FADE_MS = 300; // matches .assistant-orb-backdrop--leaving in globals.css
export const NAV_BEAT_MS = 600; // with Stan silent: long enough to see the confirmation
export const BYE_BEAT_MS = 1600; // with Stan silent: long enough to read the farewell
export const AFTER_SPEECH_MS = 250;
/** Speech that never reports its end must not hold the Assistant open for ever. */
export const SPEECH_LIMIT_MS = 8000;
export const ARRIVAL_RETRY_MS = 200;
export const ARRIVAL_TRIES = 25;

/** Why the Assistant is about to close. `to` is the destination asked for; null means "back", to anywhere but `from`. */
export type Leaving = { kind: "bye" } | { kind: "nav"; from: string; to: string | null };

export const currentPath = () => window.location.pathname + window.location.search;

/** Only a navigation that visibly happened counts: a redirect somewhere else, or no movement at all, does not. */
export function hasArrived(leaving: Leaving): boolean {
  if (leaving.kind === "bye") return true;
  if (leaving.to === null) return currentPath() !== leaving.from;
  return window.location.pathname === leaving.to.split("?")[0];
}
