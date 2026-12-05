// STAN-WORLD-02: which accessory Stan is wearing. A tiny in-memory store that every StanMascot reads; it knows nothing
// about accounts (see stanOutfitAccount.ts, which fills and saves it).
import { useSyncExternalStore } from "react";

export const STAN_OUTFITS = ["classic", "glasses", "bowtie", "scarf"] as const;
export type StanOutfit = (typeof STAN_OUTFITS)[number];
export const DEFAULT_OUTFIT: StanOutfit = "classic";

/** Anything unknown (nothing saved, a retired option, a hand-edited value) is the default look. */
export function parseOutfit(value: unknown): StanOutfit {
  return STAN_OUTFITS.includes(value as StanOutfit) ? (value as StanOutfit) : DEFAULT_OUTFIT;
}

/** `loaded` is false until the signed-in account (or its absence) is known. */
type Snapshot = { outfit: StanOutfit; loaded: boolean };
const INITIAL: Snapshot = { outfit: DEFAULT_OUTFIT, loaded: false };
let snapshot = INITIAL;
const listeners = new Set<() => void>();

function publish(next: Snapshot) {
  if (next.outfit === snapshot.outfit && next.loaded === snapshot.loaded) return;
  snapshot = next;
  listeners.forEach((l) => l());
}

export const setStanOutfit = (outfit: StanOutfit) => publish({ outfit, loaded: true });
export const resetStanOutfit = () => publish(INITIAL);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSavedOutfit(): Snapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => INITIAL);
}
