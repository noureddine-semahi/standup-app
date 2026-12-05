// STAN-WORLD-02: Stan's look is a per-account preference kept in the Auth user's metadata (where the display name
// already lives), so it needs no table or migration. It is cosmetic only: nothing may grant access based on it.
import { supabase } from "@/lib/supabase/client";
import { DEFAULT_OUTFIT, parseOutfit, resetStanOutfit, setStanOutfit, type StanOutfit } from "@/lib/stanOutfit";

export const OUTFIT_METADATA_KEY = "stan_outfit";

type MetaUser = { id: string; user_metadata?: Record<string, unknown> | null } | null;
const outfitOf = (user: MetaUser) => parseOutfit(user?.user_metadata?.[OUTFIT_METADATA_KEY]);

/** Keeps the store on the signed-in account's choice. Returns the cleanup. */
export function startOutfitSync(): () => void {
  let userId: string | null | undefined; // undefined: not heard from Auth yet
  let version = 0;
  let alive = true;
  const apply = (user: MetaUser) => {
    version++;
    setStanOutfit(outfitOf(user));
  };

  // The stored session can be older than a change made on another device, so the account is asked once.
  const refresh = async () => {
    const asked = version;
    try {
      const { data } = await supabase.auth.getUser();
      // Ignored if anything newer (a save, a different account) arrived while waiting.
      if (alive && asked === version && data.user && data.user.id === userId) apply(data.user);
    } catch {
      // Offline: the stored session's choice stands.
    }
  };

  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    const user = (session?.user ?? null) as MetaUser;
    const switched = (user?.id ?? null) !== userId;
    // Repeats for the same account (e.g. SIGNED_IN on tab focus) carry the stored copy, which may be the older one.
    if (!switched && event !== "USER_UPDATED" && event !== "TOKEN_REFRESHED") return;
    userId = user?.id ?? null;
    apply(user);
    // Deferred: calling Auth from inside this callback can deadlock on its lock.
    if (switched && user) setTimeout(() => void refresh(), 0);
  });

  return () => {
    alive = false;
    data.subscription.unsubscribe();
    resetStanOutfit();
  };
}

/** Saves the choice to the account. Throws, leaving the current look in place, if it could not be saved. */
export async function saveStanOutfit(outfit: StanOutfit): Promise<void> {
  const { data, error } = await supabase.auth.updateUser({
    // null removes the key, so the default look stores nothing.
    data: { [OUTFIT_METADATA_KEY]: outfit === DEFAULT_OUTFIT ? null : outfit },
  });
  if (error) throw error;
  setStanOutfit(outfitOf(data.user as MetaUser));
}
