import { supabase } from "@/lib/supabase/client";
import { isAlreadyMovedThere, planDateOf } from "@/lib/movedTasks";
import type { Theme } from "@/lib/theme";
import type { TranslationKey } from "@/lib/i18n/en";
import { computeCycleRange, type RecurrenceFrequency } from "@/lib/recurringGoalCycle";

export type PlanStatus = "draft" | "submitted" | "locked";
export type GoalStatus =
  | "not_started"
  | "in_progress"
  | "completed"
  | "attempted"
  | "postponed"
  | "blocked"
  | "canceled"
  | "missed";

export type DailyPlan = {
  id: string;
  user_id: string;
  plan_date: string; // YYYY-MM-DD
  status: PlanStatus;
  submitted_at: string | null;
  // Canonical serialization of the exact plan most recently submitted
  // (see computeHashForSave on the Tomorrow page). null = never submitted
  // under this tracking, including plans submitted before it existed.
  submitted_hash?: string | null;
  // Same canonical serialization, recorded when the user EXPLICITLY pressed
  // Save plan (never by autosave). null = never explicitly saved.
  saved_hash?: string | null;
  reviewed_at: string | null;
  // Manually dismissed via the "Clear this day" button on a past day's
  // view-only page — distinct from reviewed_at, which past days can never
  // get (no retroactive review). Just clears the Calendar's "Missed" flag.
  cleared_at?: string | null;

  // ✅ two-phase scoring flags
  awareness_awarded?: boolean;
  closure_awarded?: boolean;
  awareness_points?: number;
  closure_points?: number;

  // One-time bonus for actually submitting this day's plan (not just
  // drafting it) — separate from awareness/closure, which are earned on
  // the day the plan is reviewed/closed, not the day it was planned.
  planning_awarded?: boolean;
  planning_points?: number;
};

export type Profile = {
  id: string;
  display_name: string | null;
  points: number;
  theme: Theme;
  // Whether another user's email-based connection request can find this
  // account. Never affects existing connections, only future
  // find_user_by_email lookups. Defaults true.
  discoverable: boolean;

  // Optional personal info — never required, kept for possible future
  // personalization (e.g. goal suggestions tuned to age/location).
  first_name?: string | null;
  last_name?: string | null;
  date_of_birth?: string | null; // YYYY-MM-DD
  address?: string | null;
  phone_number?: string | null;
  bio?: string | null;
  avatar_url?: string | null;
  shared_at?: string | null;
  is_admin?: boolean;
  privacy_accepted_at?: string | null;
  community_guidelines_accepted_at?: string | null;
};

/** Set once, the first time the user opens Community and clicks past the guidelines gate. No versioning — same limitation as privacy_accepted_at. */
export async function acceptCommunityGuidelines(): Promise<void> {
  const userId = await getCurrentUserId();
  const { error } = await supabase
    .from("profiles")
    .update({ community_guidelines_accepted_at: new Date().toISOString() })
    .eq("id", userId);
  if (error) throw error;
}

export type ConnectionStatus = "pending" | "accepted" | "declined";

// A connections row as returned to the current user, with the *other*
// party's id/display_name already resolved — callers never need to figure
// out "which side of requester/recipient am I" themselves.
export type Connection = {
  id: string;
  status: ConnectionStatus;
  created_at: string;
  responded_at: string | null;
  direction: "incoming" | "outgoing";
  otherUserId: string;
  otherDisplayName: string | null;
  otherAvatarUrl: string | null;
  // Only populated once get_my_connections() is updated to also select
  // op.bio (see the migration this ships alongside) -- null/undefined
  // until that RPC update is run, same as every other optional field
  // here when its source column is missing.
  otherBio: string | null;
  // Captured at request time (requester's own session email; the exact
  // text the recipient was found by) — a fallback for display_name, which
  // is optional at signup and often null.
  otherEmail: string | null;
  // Set once the requester has acknowledged a resolved (accepted/declined)
  // request on the Dashboard's notifications section — null while pending,
  // and irrelevant on the recipient's own side (they made the decision).
  requesterSeenAt: string | null;
};

/**
 * display_name is optional at signup and often null — falls back to the
 * same "A StandUp user" placeholder every other anonymous-person context
 * in this app already uses (feed posts, assignment labels), rather than
 * deriving anything from their email. That email fallback used to show
 * the local part of the captured email (e.g. "kabyldorado" from
 * "kabyldorado@hotmail.com") — still visibly a piece of someone's email
 * address, not a real identifier.
 */
export function connectionDisplayName(
  c: Pick<Connection, "otherDisplayName">,
  t: (key: TranslationKey) => string
): string {
  return c.otherDisplayName || t("social.anonymousUser");
}

export type GlimpseReaction = "like" | "support" | "fire" | "clap";

// The limited slice of a goal exposed on a goal_glimpse post — title/
// priority/status only, never notes/checklist/attachments/details.
export type GlimpseGoal = {
  goal_id: string;
  title: string;
  priority: number | null;
  status: GoalStatus;
  is_all_day: boolean | null;
  time_of_day: string | null;
};

export type PostType = "goal_glimpse" | "achievement" | "motivational" | "team_goal";
export type PostVisibility = "connections" | "everyone" | "individual";

/**
 * One checklist item on a team goal, as embedded in a team_goal feed
 * post — display names are resolved server-side (get_feed), not a
 * separate profiles lookup.
 */
export type TeamGoalItem = {
  id: string;
  text: string;
  done: boolean;
  addedByDisplayName: string | null;
  doneByDisplayName: string | null;
};

/**
 * One feed item, as returned by get_feed() — a goal_glimpse post carries a
 * live current goal list (not a snapshot: progress keeps updating as the
 * owner works through their day), an achievement post carries just the id
 * (title/description/icon resolve client-side from achievements.ts, since
 * those are translation keys the server can't render), a motivational
 * post carries freeform text, and a team_goal post carries its own live
 * title/details/status/participant count/checklist (same "live, not a
 * snapshot" reasoning as goal_glimpse — the checklist keeps changing as
 * participants work through it). targetUserId/targetDisplayName are only
 * set when visibility is "individual" (shared with exactly one connection).
 */
export type Post = {
  id: string;
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
  type: PostType;
  visibility: PostVisibility;
  createdAt: string;
  planDate: string | null;
  achievementId: string | null;
  body: string | null;
  myReaction: GlimpseReaction | null;
  goals: GlimpseGoal[] | null;
  targetUserId: string | null;
  targetDisplayName: string | null;
  imagePath: string | null;
  videoPath: string | null;
  // Set only when THIS viewer reached the post via a share rather than
  // its own visibility rules — null for the owner's own view, or for
  // anyone who could already see it normally.
  sharedById: string | null;
  sharedByDisplayName: string | null;
  // Per-reaction-type counts (e.g. { like: 2, fire: 1 }) — a type with
  // zero reactions is simply absent, not present at 0.
  reactionCounts: Record<string, number>;
  commentCount: number;
  // team_goal payload — null for every other post type.
  teamGoalId: string | null;
  teamGoalTitle: string | null;
  teamGoalDetails: string | null;
  teamGoalStatus: "open" | "completed" | null;
  teamGoalParticipantCount: number | null;
  // Whether the CURRENT viewer has already joined — drives Join-button
  // vs. live-checklist rendering.
  teamGoalJoined: boolean | null;
  teamGoalItems: TeamGoalItem[] | null;
};

export type GoalNote = {
  id: string;
  goal_id: string;
  user_id: string;
  note: string;
  created_at: string;
};

export type ChecklistItemStatus = "pending" | "completed" | "missing";

export type ChecklistItem = {
  id: string;
  goal_id: string;
  user_id: string;
  text: string;
  is_checked: boolean;
  // Kept in sync with is_checked by a DB trigger (is_checked = status === "completed").
  status: ChecklistItemStatus;
  position: number;
  created_at: string;
};

export type GoalAttachment = {
  id: string;
  goal_id: string;
  user_id: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
};

export type Goal = {
  id: string;
  user_id: string;
  plan_id: string;
  title: string;
  details: string | null;
  status: GoalStatus;
  sort_order: number;
  priority?: number;
  reviewed_at?: string | null;
  // Optional "HH:MM" (or "HH:MM:SS", as Postgres' `time` type comes back)
  // time-of-day — display-only, no reminders/notifications attached.
  time_of_day?: string | null;
  // When true, time_of_day is ignored for display — the goal spans the
  // whole day rather than a specific time.
  is_all_day?: boolean;
  // Optional single URL attached to the goal — a lighter-weight companion
  // to the checklist/attachments, for when a reference link is all a goal
  // needs (a doc, a meeting link, a job posting).
  link_url?: string | null;
  // Set when this goal was created by tapping a recurring-template
  // suggestion chip — used only to dedupe "already added today" against
  // that same template, not shown anywhere in the UI.
  source_template_id?: string | null;
  // Set when this goal was auto-created from a payment reminder — Today's
  // quick-action dropdown checks this to route completion through the
  // payment-confirmation modal instead of a plain status update.
  source_payment_account_id?: string | null;
  // Goal Engine Phase 2: optional parent Outcome (outcome_goals.id). No
  // write path/UI yet — this just lets existing `select("*")` reads
  // surface the column once a later phase starts setting it.
  outcome_goal_id?: string | null;
  // Goal Engine Phase 2D-5B: which cycle THIS PHYSICAL row belongs to --
  // set once at creation (resolveTaskCycleId), never rewritten on a
  // later edit/reschedule. null for every Task except one created under
  // a configured "recurring" Outcome Goal.
  outcome_goal_cycle_id?: string | null;
  // Set when this goal was created as a "follow-up" of another goal from
  // Today's page (a resolved goal spawning a new goal for tomorrow).
  // Nullable FK, ON DELETE SET NULL -- deleting the original never
  // cascades away the follow-up. No reverse-lineage UI reads this yet.
  follow_up_of_goal_id?: string | null;

  // ✅ NEW: Timestamps
  created_at: string;
  updated_at: string;

  // Reschedule metadata attached client-side (not raw DB columns)
  rescheduled_to?: string | null;
  rescheduled_from_date?: string | null;
  reschedule_reason?: string | null;
  previous_actions?: GoalNote[];
};

/**
 * An undated goal in the backlog — not yet attached to any daily_plans
 * row. Promoted to a real Goal via promoteBacklogGoal() when a day opens
 * up for it. A row with target_date set is a "Long-Term Goal" (its own
 * section on the Backlog page); target_date null is a plain backlog item.
 */
export type BacklogGoal = {
  id: string;
  user_id: string;
  title: string;
  details: string | null;
  priority: number;
  target_date: string | null;
  category: string | null;
  created_at: string;
};

/**
 * A recurring goal suggestion (e.g. "Workout" every Mon/Wed/Fri) — never
 * auto-creates a goal. Plan Tomorrow (and any future date's plan) shows
 * templates due that day as tap-to-add chips; tapping one calls
 * addGoalFromTemplate() to create a real, independent Goal.
 */
export type RecurringGoalTemplate = {
  id: string;
  user_id: string;
  title: string;
  details: string | null;
  priority: number | null;
  time_of_day: string | null;
  // 0=Sunday..6=Saturday, matching JS Date.getDay().
  days_of_week: number[];
  active: boolean;
  created_at: string;
};

export function toISODate(d: Date) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function addDays(date: Date, days: number) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

/** Hours remaining in the local day (e.g. 5.5 at 6:30 PM) — used to nudge an end-of-day review reminder. */
export function hoursUntilMidnight(now: Date = new Date()): number {
  return 24 - now.getHours() - now.getMinutes() / 60;
}

// Display-only: "YYYY-MM-DD" -> "MM/DD/YYYY". Pure string manipulation
// (no Date parsing) so it can't shift a day across timezones. The
// underlying ISO string is still what's used for routing/keys/comparisons.
export function formatDateDisplay(isoDate: string): string {
  const [yyyy, mm, dd] = isoDate.split("-");
  if (!yyyy || !mm || !dd) return isoDate;
  return `${mm}/${dd}/${yyyy}`;
}

// Display-only: a goal's optional time_of_day ("HH:MM" or "HH:MM:SS", as
// Postgres' `time` type comes back from supabase-js) -> "h:mm AM/PM". Pure
// string manipulation, same reasoning as formatDateDisplay above.
export function formatTimeOfDay(time: string): string {
  const [hh, mm] = time.split(":");
  const h = Number(hh);
  if (!Number.isFinite(h) || !mm) return time;
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mm} ${period}`;
}

// Display-only: full timestamp as "MM/DD/YYYY, h:mm AM/PM" regardless of
// system locale, so activity-log timestamps stay consistent across machines.
export function formatDateTimeDisplay(input: string | Date): string {
  const date = typeof input === "string" ? new Date(input) : input;
  return date.toLocaleString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// getSession() reads the locally persisted session (no network round-trip);
// AuthGate already guarantees a valid session exists before any page-level
// data call runs, so re-validating the JWT against the Auth server here
// (what getUser() does) would just be a redundant network hop on every one
// of the ~25 call sites below.
export async function getCurrentUserId() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session?.user) throw new Error("Not authenticated");
  return data.session.user.id;
}

/** Free-tier assistant usage for the current user — see src/lib/assistant/usage.ts for the cap/reset logic this feeds. Read-only; the actual increment/reset happens server-side in src/app/api/assistant/route.ts. */
export async function getAssistantUsage(): Promise<{ uses: number; resetAt: string }> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("profiles")
    .select("assistant_uses_this_period, assistant_period_reset_at")
    .eq("id", userId)
    .single();
  if (error) throw error;
  return { uses: data.assistant_uses_this_period, resetAt: data.assistant_period_reset_at };
}

export async function getOrCreateProfile() {
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr) throw userErr;
  if (!userData.user) throw new Error("Not authenticated");
  const userId = userData.user.id;

  const { data: p, error: selErr } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (selErr) throw selErr;
  if (p) return p as Profile;

  // Seed display_name from the signup-time auth metadata (options.data.display_name)
  // the first time a profile row is created for this user — signup itself has no
  // session to write to `profiles` with when email confirmation is required, so
  // this is where that value actually lands.
  const metaDisplayName =
    typeof userData.user.user_metadata?.display_name === "string"
      ? userData.user.user_metadata.display_name
      : null;

  // Same seeding pattern as display_name above, for the Privacy Policy
  // consent timestamp captured at signup (see PrivacyConsentModal).
  const metaPrivacyAcceptedAt =
    typeof userData.user.user_metadata?.privacy_accepted_at === "string"
      ? userData.user.user_metadata.privacy_accepted_at
      : null;

  const { data: created, error: insErr } = await supabase
    .from("profiles")
    .insert({
      id: userId,
      display_name: metaDisplayName,
      points: 0,
      theme: "dark",
      privacy_accepted_at: metaPrivacyAcceptedAt,
    })
    .select("*")
    .single();

  if (insErr) throw insErr;
  return created as Profile;
}

/** Persists the signed-in user's theme choice to their profile so it follows them across devices and logins, instead of living only in this browser's localStorage. */
export async function updateThemePreference(theme: Theme) {
  const userId = await getCurrentUserId();
  const { error } = await supabase.from("profiles").update({ theme }).eq("id", userId);
  if (error) throw error;
}

/** Whether this account can be found by another user's email-based connection request. Never affects existing connections, only future find_user_by_email lookups. */
export async function updateDiscoverablePreference(discoverable: boolean) {
  const userId = await getCurrentUserId();
  const { error } = await supabase.from("profiles").update({ discoverable }).eq("id", userId);
  if (error) throw error;
}

/**
 * SUPERSEDED (Phase 5.7): Settings now deletes accounts through POST /api/account/delete (src/lib/account/deleteAccount.ts), which cancels any
 * Stripe subscription first and really deletes the login. This partial client-side wipe is no longer called by the app.
 *
 * Wipes the current user's data and signs them out. This is NOT a true auth
 * account deletion — the client only has the public/anon key, and removing
 * the actual login requires the service-role key (server-side only), which
 * this app doesn't have configured. What this does instead:
 *  1) Deletes every goal (the only table the client has DELETE rights on per
 *     RLS) — cascades to goal_notes and goal_reschedules.from_goal_id rows.
 *  2) Best-effort deletes any leftover goal_reschedules rows (some can
 *     survive step 1 via "on delete set null" on materialized_goal_id rather
 *     than cascade) — not fatal if RLS denies it, since there's no
 *     client-facing delete policy for that table.
 *  3) Resets every daily_plan back to a blank draft, since rows can't be
 *     deleted outright (no delete policy) — zeroes out everything that makes
 *     a plan meaningful instead.
 *  4) Resets the profile (points, display name).
 *  5) Signs out.
 */
export async function deleteAccount() {
  const userId = await getCurrentUserId();

  // Uploaded files live in Supabase Storage, not Postgres — the cascade
  // delete on `goals` below removes goal_attachments' DB rows but never the
  // underlying objects, so those must be cleaned up separately while we
  // still know which paths were ours.
  try {
    const { data: attachments } = await supabase
      .from("goal_attachments")
      .select("storage_path")
      .eq("user_id", userId);
    const paths = [...new Set((attachments ?? []).map((a) => a.storage_path as string))];
    if (paths.length > 0) {
      await supabase.storage.from(ATTACHMENT_BUCKET).remove(paths);
    }
  } catch {
    // Non-fatal — worst case is an orphaned file rather than a failed
    // account deletion; the DB rows are gone either way once goals go.
  }

  const { error: goalsErr } = await supabase.from("goals").delete().eq("user_id", userId);
  if (goalsErr) throw goalsErr;

  try {
    await supabase.from("goal_reschedules").delete().eq("user_id", userId);
  } catch {
    // No client-facing delete policy is expected for this table — ignore.
  }

  try {
    await supabase.from("goal_backlog").delete().eq("user_id", userId);
  } catch {
    // Backlog items aren't reachable via the goals cascade above (they're
    // never attached to a plan) — clear them explicitly, non-fatally.
  }

  const { error: plansErr } = await supabase
    .from("daily_plans")
    .update({
      status: "draft",
      submitted_at: null,
      reviewed_at: null,
      awareness_awarded: false,
      closure_awarded: false,
      awareness_points: 0,
      closure_points: 0,
    })
    .eq("user_id", userId);
  if (plansErr) throw plansErr;

  const { error: profileErr } = await supabase
    .from("profiles")
    .update({ points: 0, display_name: null })
    .eq("id", userId);
  if (profileErr) throw profileErr;

  await supabase.auth.signOut();
}

export type AdminRole = "member" | "admin" | "sys_admin";

export type AdminMember = {
  id: string;
  email: string;
  displayName: string | null;
  points: number;
  isAdmin: boolean;
  role: AdminRole;
  createdAt: string;
  totalDaysClosed: number;
  totalGoalsCompleted: number;
};

/**
 * Whether the current user is an admin. The RPC is SECURITY DEFINER so it
 * can read profiles.is_admin regardless of RLS; a non-admin (or logged-out)
 * caller just gets false back, not an error.
 */
export async function isCurrentUserAdmin(): Promise<boolean> {
  const { data, error } = await supabase.rpc("is_admin");
  if (error) throw error;
  return !!data;
}

/** Sys Admins are the only ones who can grant/revoke Admin and Sys Admin roles. */
export async function isCurrentUserSysAdmin(): Promise<boolean> {
  const { data, error } = await supabase.rpc("is_sys_admin");
  if (error) throw error;
  return !!data;
}

/**
 * Admin-only: every member with the stats the admin panel needs, including
 * email (joined from auth.users server-side — the client can never read
 * that table directly). Throws if the caller isn't an admin.
 */
export async function getAdminMembers(): Promise<AdminMember[]> {
  const { data, error } = await supabase.rpc("admin_list_members");
  if (error) throw error;

  return (data ?? []).map((row: any) => ({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    points: row.points,
    isAdmin: !!row.is_admin,
    role: (row.role ?? "member") as AdminRole,
    createdAt: row.created_at,
    totalDaysClosed: row.total_days_closed ?? 0,
    totalGoalsCompleted: row.total_goals_completed ?? 0,
  }));
}

export async function adminSetPoints(targetUserId: string, points: number) {
  const { error } = await supabase.rpc("admin_set_points", {
    p_user_id: targetUserId,
    p_points: points,
  });
  if (error) throw error;
}

/** Sys Admin-only: grant or revoke Admin/Sys Admin. Blocked server-side if it would remove the last Sys Admin. */
export async function adminSetRole(targetUserId: string, role: AdminRole) {
  const { error } = await supabase.rpc("admin_set_role", {
    p_user_id: targetUserId,
    p_role: role,
  });
  if (error) throw error;
}

/**
 * Wipes a member's app data (same scope as deleteAccount) without touching
 * their login. admin_wipe_member_data() is a plain SQL RPC — its cascade
 * delete on `goals` removes goal_attachments' DB rows but can't reach
 * Storage, so the target's uploaded files are removed here first. This
 * needs the requesting admin to have Storage access to another user's
 * folder (not just their own), granted by the
 * goal_attachments_storage_admin_* policies — see that migration.
 */
export async function adminWipeMemberData(targetUserId: string) {
  try {
    const { data: files, error: listErr } = await supabase.storage
      .from(ATTACHMENT_BUCKET)
      .list(targetUserId);
    if (listErr) throw listErr;

    const paths = (files ?? []).map((f) => `${targetUserId}/${f.name}`);
    if (paths.length > 0) {
      await supabase.storage.from(ATTACHMENT_BUCKET).remove(paths);
    }
  } catch {
    // Non-fatal — worst case is an orphaned file rather than a blocked wipe.
  }

  const { error } = await supabase.rpc("admin_wipe_member_data", { p_user_id: targetUserId });
  if (error) throw error;
}

/**
 * Anonymous page-view logging for the landing page only, only for visitors
 * who aren't signed in (see src/app/page.tsx) — just a timestamp, nothing
 * that identifies who visited. Fails silently; a dropped log entry should
 * never be visible to a real visitor.
 */
export async function logLandingPageVisit() {
  try {
    await supabase.from("landing_page_visits").insert({});
  } catch {
    // non-fatal
  }
}

/** Shared between the landing page (checks it) and the Admin panel (sets/clears it) — a browser with this localStorage flag set never logs a visit, for testers/admins who know they'll deliberately re-visit the signed-out landing page. */
export const LANDING_VISIT_DNT_KEY = "standup-landing-dnt";

export type LandingVisitStats = {
  total: number;
  byDay: { date: string; count: number }[];
};

/** Admin-only: landing page visit counts, total and per-day for the last `days` days. */
export async function getAdminLandingVisitStats(days = 30): Promise<LandingVisitStats> {
  // Bucketed by the viewing admin's own local calendar day, same as every
  // other date boundary in the app (toISODate() always uses local Date
  // getters, never UTC) — without this, a visit in the evening lands under
  // "tomorrow" for anyone west of UTC.
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const [{ data: totalData, error: totalError }, { data: byDayData, error: byDayError }] = await Promise.all([
    supabase.rpc("admin_get_landing_visits_total"),
    supabase.rpc("admin_get_landing_visits", { p_days: days, p_tz: timezone }),
  ]);

  if (totalError) throw totalError;
  if (byDayError) throw byDayError;

  return {
    total: totalData ?? 0,
    byDay: (byDayData ?? []).map((row: any) => ({
      date: row.visit_date as string,
      count: row.visit_count as number,
    })),
  };
}

export type AdminAuditEntry = {
  id: string;
  adminEmail: string | null;
  targetEmail: string | null;
  action: string;
  details: Record<string, any> | null;
  createdAt: string;
};

/** Admin-only: recent admin actions (who did what to whom, and when). */
export async function getAdminAuditLog(limit = 100): Promise<AdminAuditEntry[]> {
  const { data, error } = await supabase.rpc("admin_get_audit_log", { p_limit: limit });
  if (error) throw error;

  return (data ?? []).map((row: any) => ({
    id: row.id,
    adminEmail: row.admin_email,
    targetEmail: row.target_email,
    action: row.action,
    details: row.details,
    createdAt: row.created_at,
  }));
}

// Same-tab guard against React Strict Mode's dev double-invocation (and any
// other accidental re-entrant call) racing to materialize the same plan's
// reschedules at once. Set synchronously before the first await, so the
// second of two near-simultaneous calls always sees it.
const materializeInFlight = new Set<string>();

/** The fields of a goal_reschedules row that decide whether an intent has been superseded. */
export type RescheduleIntentRow = { id?: string; from_goal_id: string; to_date: string; created_at: string; materialized?: boolean | null };

function compareTimestamps(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
  // Same millisecond (or unparseable): PostgREST returns one fixed ISO format, so the strings order the same way as the instants.
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The reschedule intents that may still become a goal: `candidates` (the pending intents for the plan date being opened) minus every one that has been SUPERSEDED.
 * A Task rescheduled again before its first move happened has several intents; the LATEST wins, which is what every reader of goal_reschedules already assumes (see
 * classifyCycleCommitments). An intent is superseded when the same source Task has a NEWER pending intent for a DIFFERENT date. That holds whether or not the newer
 * intent's destination has materialized yet, because pending rows are never updated or deleted (see materializeReschedules). Materialized MARKER rows are results,
 * not intents, so they are ignored here. Same-date repeats are not superseding (they are one destination, deduplicated by the marker check). Ties in time supersede nothing.
 */
export function selectIntentsToMaterialize<T extends RescheduleIntentRow>(candidates: readonly T[], allIntents: readonly RescheduleIntentRow[]): T[] {
  const live = allIntents.filter((row) => row.materialized !== true);
  return candidates.filter(
    (candidate) =>
      !live.some(
        (other) =>
          other.from_goal_id === candidate.from_goal_id &&
          other.to_date !== candidate.to_date &&
          compareTimestamps(other.created_at, candidate.created_at) > 0
      )
  );
}

/**
 * Materialize rescheduled goals for this plan date: finds every
 * goal_reschedules row targeting this date that hasn't been materialized
 * yet, inserts the corresponding goal into this plan, and records a new
 * "materialized" goal_reschedules row pointing at it.
 *
 * Implemented directly against the `goals`/`goal_reschedules` tables
 * (rather than the `materialize_reschedules` RPC) because the live RPC was
 * confirmed via direct DB inspection to be a no-op: the reschedule row and
 * the target day's plan both existed, but no goal was ever inserted and
 * `materialized` stayed false.
 *
 * The original pending row is never updated or deleted — both were tried
 * and confirmed broken live: UPDATE fails on every call because of a DB
 * trigger that references a column this table doesn't have ("record
 * \"new\" has no field \"updated_at\""), and DELETE is silently a no-op
 * (0 rows affected, no error), which looks like an RLS policy that permits
 * SELECT/INSERT but not DELETE. So instead of flagging the original row,
 * each pending reschedule is checked against a fresh INSERT-only
 * "materialized" counterpart before a goal is created for it, and a new
 * counterpart row is inserted once it is. This can't be made fully atomic
 * against true cross-tab/cross-session concurrency without DB-side support,
 * but combined with the in-flight guard above it covers the realistic case
 * (a single tab's duplicate effect invocation).
 */
async function materializeReschedules(planId: string, planDateISO: string) {
  const lockKey = `${planId}:${planDateISO}`;
  if (materializeInFlight.has(lockKey)) return 0;
  materializeInFlight.add(lockKey);

  try {
    const userId = await getCurrentUserId();

    const { data: pending, error: selErr } = await supabase
      .from("goal_reschedules")
      .select("*")
      .eq("user_id", userId)
      .eq("to_date", planDateISO)
      .eq("materialized", false);

    if (selErr) throw selErr;
    if (!pending || pending.length === 0) return 0;

    const { data: existingGoals, error: existingErr } = await supabase
      .from("goals")
      .select("sort_order")
      .eq("plan_id", planId)
      .order("sort_order", { ascending: false })
      .limit(1);

    if (existingErr) throw existingErr;
    let nextSortOrder = existingGoals && existingGoals.length > 0 ? existingGoals[0].sort_order + 1 : 0;

    // A rescheduled Task that belongs to a Major/Outcome Goal must keep
    // that membership on the new day's row -- the original goal row (never
    // deleted, only marked postponed) still carries it, so it's looked up
    // here rather than snapshotted onto goal_reschedules (no schema change
    // needed). A standalone Task's from_goal_id simply has no entry in this
    // map, so it stays standalone (outcome_goal_id ends up null below).
    const fromGoalIds = Array.from(new Set(pending.map((item) => item.from_goal_id)));
    const { data: originGoals, error: originErr } = await supabase
      .from("goals")
      .select("id, outcome_goal_id")
      .in("id", fromGoalIds);
    if (originErr) throw originErr;
    const outcomeGoalIdByFromGoalId = new Map(
      (originGoals ?? []).map((og) => [og.id, og.outcome_goal_id as string | null])
    );

    // Latest intent wins: skip any pending intent that a newer pending intent for a different date has superseded (see selectIntentsToMaterialize).
    const { data: sourceIntents, error: intentsErr } = await supabase
      .from("goal_reschedules")
      .select("id, from_goal_id, to_date, created_at, materialized")
      .eq("user_id", userId)
      .eq("materialized", false)
      .in("from_goal_id", fromGoalIds);
    if (intentsErr) throw intentsErr;
    const toMaterialize = selectIntentsToMaterialize(pending, sourceIntents ?? []);

    let materializedCount = 0;
    for (const item of toMaterialize) {
      const { data: already, error: alreadyErr } = await supabase
        .from("goal_reschedules")
        .select("id")
        .eq("from_goal_id", item.from_goal_id)
        .eq("to_date", planDateISO)
        .eq("materialized", true)
        .limit(1);

      if (alreadyErr) throw alreadyErr;
      if (already && already.length > 0) continue; // already materialized by an earlier call

      const destinationOutcomeGoalId = outcomeGoalIdByFromGoalId.get(item.from_goal_id) ?? null;
      // Goal Engine Phase 2D-5B: resolved from item.to_date (the
      // destination's OWN execution date), never copied from the source
      // row's cycle -- same-cycle and cross-cycle reschedules both fall
      // out of this naturally (see resolveTaskCycleId/computeCycleRange).
      // The source physical row's own outcome_goal_cycle_id is never
      // read or written here, matching the LOCKED RULE: a reschedule
      // only ever creates a NEW destination row with its own cycle,
      // never rewrites the row it came from.
      //
      // Deliberately NOT wrapped in a try/catch that degrades to null on
      // failure: a Recurring Goal with missing recurrence config, or a
      // destination date before its configured start, must never
      // materialize an incorrectly unclassified (null-cycle) destination
      // row -- historical integrity outranks silently completing this
      // materialization pass. The throw propagates through the normal
      // materialization failure path like any other error in this loop
      // (see insErr/alreadyErr/selErr above).
      const destinationCycleId = destinationOutcomeGoalId
        ? await resolveTaskCycleId(destinationOutcomeGoalId, item.to_date)
        : null;

      const { data: inserted, error: insErr } = await supabase
        .from("goals")
        .insert({
          user_id: userId,
          plan_id: planId,
          title: item.snapshot_title,
          details: item.snapshot_details,
          status: "not_started",
          sort_order: nextSortOrder++,
          priority: typeof item.snapshot_priority === "number" ? item.snapshot_priority : 3,
          outcome_goal_id: destinationOutcomeGoalId,
          outcome_goal_cycle_id: destinationCycleId,
        })
        .select("id")
        .single();

      if (insErr) throw insErr;

      // Carry the original goal's notes forward onto the new row — the goal
      // gets a new id on each reschedule, so without this every note written
      // before a reschedule would become permanently orphaned/invisible.
      const { data: priorNotes, error: notesSelErr } = await supabase
        .from("goal_notes")
        .select("note, created_at, kind")
        .eq("goal_id", item.from_goal_id);

      if (notesSelErr) throw notesSelErr;

      if (priorNotes && priorNotes.length > 0) {
        const { error: notesInsErr } = await supabase.from("goal_notes").insert(
          priorNotes.map((n) => ({
            user_id: userId,
            goal_id: inserted.id,
            note: n.note,
            created_at: n.created_at,
            kind: n.kind ?? "note",
          }))
        );
        if (notesInsErr) throw notesInsErr;
      }

      // Same carry-forward for checklist items — a rescheduled grocery-list
      // goal keeps its list (and whatever was already checked off) instead
      // of starting over on the new date.
      const { data: priorItems, error: itemsSelErr } = await supabase
        .from("goal_checklist_items")
        .select("text, is_checked, status, position")
        .eq("goal_id", item.from_goal_id);

      if (itemsSelErr) throw itemsSelErr;

      if (priorItems && priorItems.length > 0) {
        const { error: itemsInsErr } = await supabase.from("goal_checklist_items").insert(
          priorItems.map((it) => ({
            user_id: userId,
            goal_id: inserted.id,
            text: it.text,
            is_checked: it.status === "completed",
            status: it.status,
            position: it.position,
          }))
        );
        if (itemsInsErr) throw itemsInsErr;
      }

      // Same carry-forward for file attachments — points the new goal's row
      // at the SAME storage object rather than re-uploading/duplicating the
      // file, since the goal_attachments storage path is keyed by user id,
      // not goal id (see the migration's comment on why).
      const { data: priorAttachments, error: attachSelErr } = await supabase
        .from("goal_attachments")
        .select("storage_path, file_name, mime_type, size_bytes")
        .eq("goal_id", item.from_goal_id);

      if (attachSelErr) throw attachSelErr;

      if (priorAttachments && priorAttachments.length > 0) {
        const { error: attachInsErr } = await supabase.from("goal_attachments").insert(
          priorAttachments.map((a) => ({
            user_id: userId,
            goal_id: inserted.id,
            storage_path: a.storage_path,
            file_name: a.file_name,
            mime_type: a.mime_type,
            size_bytes: a.size_bytes,
          }))
        );
        if (attachInsErr) throw attachInsErr;
      }

      // Insert (never update/delete) a "materialized" counterpart row so the
      // target day's goal can show its "Rescheduled from ..." origin — the
      // UI looks this up by materialized_goal_id — and so the check above
      // recognizes this reschedule as done on the next call.
      const { error: markErr } = await supabase.from("goal_reschedules").insert({
        user_id: item.user_id,
        from_goal_id: item.from_goal_id,
        to_goal_id: item.to_goal_id,
        from_date: item.from_date,
        to_date: item.to_date,
        reason: item.reason,
        materialized: true,
        materialized_goal_id: inserted.id,
        materialized_at: new Date().toISOString(),
        snapshot_title: item.snapshot_title,
        snapshot_details: item.snapshot_details,
        snapshot_priority: item.snapshot_priority,
      });

      if (markErr) throw markErr;

      materializedCount++;
    }

    return materializedCount;
  } finally {
    materializeInFlight.delete(lockKey);
  }
}

export async function getOrCreatePlan(planDateISO: string) {
  const userId = await getCurrentUserId();

  const { data: existing, error: selErr } = await supabase
    .from("daily_plans")
    .select("*")
    .eq("user_id", userId)
    .eq("plan_date", planDateISO)
    .maybeSingle();

  if (selErr) throw selErr;

  if (existing) {
    await materializeReschedules(existing.id, planDateISO);
    return existing as DailyPlan;
  }

  const { data: created, error: insErr } = await supabase
    .from("daily_plans")
    .insert({ user_id: userId, plan_date: planDateISO, status: "draft" })
    .select("*")
    .single();

  if (insErr) {
    // Another concurrent call (e.g. a duplicate effect run) already created this
    // plan between our SELECT and INSERT — fetch the row it created instead of failing.
    if (insErr.code === "23505") {
      const { data: winner, error: refetchErr } = await supabase
        .from("daily_plans")
        .select("*")
        .eq("user_id", userId)
        .eq("plan_date", planDateISO)
        .single();
      if (refetchErr) throw refetchErr;
      await materializeReschedules(winner.id, planDateISO);
      return winner as DailyPlan;
    }
    throw insErr;
  }

  await materializeReschedules(created.id, planDateISO);

  return created as DailyPlan;
}

export async function getPlanWithGoals(planDateISO: string) {
  const plan = await getOrCreatePlan(planDateISO);

  const { data: goals, error } = await supabase
    .from("goals")
    .select("*")
    .eq("plan_id", plan.id)
    .order("sort_order", { ascending: true });

  if (error) throw error;

  return { plan, goals: (goals ?? []) as Goal[] };
}

/**
 * ✅ Upsert goals with priority support
 *
 * The `status` field is only written for NEW rows. An existing row's status
 * is never sent: the draft-array save flows that call this (Tomorrow/
 * date-detail autosave) hold a copy that may be older than a reschedule or
 * completion made elsewhere (Stan, another tab).
 * Any real status transition, especially into completed/canceled, must go
 * through updateGoalStatus()/updateGoalStatusAction() so reschedule-chain
 * reconciliation (cancelOrphanedReschedules) actually runs. Do not add a
 * status-editing control that writes here instead.
 */
export async function upsertGoals(
  planId: string,
  goals: Array<Partial<Goal> & { title: string; sort_order: number }>
) {
  const userId = await getCurrentUserId();

  const normalized = goals
    .map((g, idx) => ({
      ...g,
      sort_order: Number.isFinite(g.sort_order) ? g.sort_order : idx,
      title: (g.title ?? "").trim(),
    }))
    .filter((g) => g.title.length > 0);

  const toUpdate = normalized.filter((g) => !!g.id);
  const toInsert = normalized.filter((g) => !g.id);

  if (toUpdate.length > 0) {
    const updateRows = toUpdate.map((g) => {
      const row: any = {
        id: g.id,
        user_id: userId,
        plan_id: planId,
        title: g.title!,
        details: g.details ?? null,
        sort_order: Number.isFinite(g.sort_order) ? g.sort_order : 0,
        time_of_day: g.time_of_day || null,
        is_all_day: !!(g as any).is_all_day,
        link_url: (g as any).link_url || null,
        outcome_goal_id: (g as any).outcome_goal_id || null,
      };
      if (typeof (g as any).priority === "number")
        row.priority = (g as any).priority;
      return row;
    });

    const { error: updateErr } = await supabase
      .from("goals")
      .upsert(updateRows, { onConflict: "id" });

    if (updateErr) throw updateErr;
  }

  if (toInsert.length > 0) {
    const insertRows = toInsert.map((g) => {
      const row: any = {
        user_id: userId,
        plan_id: planId,
        title: g.title!,
        details: g.details ?? null,
        status: g.status ?? "not_started",
        sort_order: Number.isFinite(g.sort_order) ? g.sort_order : 0,
        time_of_day: g.time_of_day || null,
        is_all_day: !!(g as any).is_all_day,
        link_url: (g as any).link_url || null,
        outcome_goal_id: (g as any).outcome_goal_id || null,
        // Goal Engine Phase 2D-5B: INSERT-only, deliberately absent from
        // the UPDATE branch above. Callers resolve this via
        // resolveTaskCycleId() before calling upsertGoals() and attach
        // it only on brand-new rows (no `id` yet) -- an update row that
        // doesn't carry this field at all (e.g. Tomorrow's autosave,
        // which round-trips existing draft rows that never loaded
        // outcome_goal_cycle_id) must never have it included in the SET
        // clause, or an existing Task's cycle would be silently nulled
        // out on its next unrelated edit. See this row's own LOCKED RULE.
        outcome_goal_cycle_id: (g as any).outcome_goal_cycle_id ?? null,
      };
      if (typeof (g as any).priority === "number")
        row.priority = (g as any).priority;
      return row;
    });

    const { error: insertErr } = await supabase.from("goals").insert(insertRows);
    if (insertErr) throw insertErr;
  }

  const { data, error } = await supabase
    .from("goals")
    .select("*")
    .eq("plan_id", planId)
    .order("sort_order", { ascending: true });

  if (error) throw error;
  return (data ?? []) as Goal[];
}

/**
 * Why a goal can't be hard-deleted -- "reschedule" if it's a reschedule
 * SOURCE (from_goal_id; deleting it CASCADEs the whole goal_reschedules
 * edge row away, reason/snapshot/materialized_goal_id all gone with it)
 * or a materialized reschedule TARGET (materialized_goal_id; deleting it
 * only nulls that one column via ON DELETE SET NULL, but that's exactly
 * what breaks collapseGoalLineages' chain walk -- the edge "disappears"
 * for chain-walking purposes and the Task before it incorrectly
 * resurrects as the current/terminal one). "assignment" if it's either
 * side of a goal_assignments row (assigner_goal_id or recipient_goal_id)
 * -- deleting it silently nulls that link (ON DELETE SET NULL) with no
 * trace left that the work/assignment ever existed, and goal_notes' ON
 * DELETE CASCADE means any completion/activity history on the row is
 * destroyed in the same instant.
 */
export type GoalDeleteBlockReason = "reschedule" | "assignment";

const GOAL_DELETE_BLOCK_MESSAGES: Record<GoalDeleteBlockReason, string> = {
  reschedule: "This task is part of a reschedule history and can't be permanently deleted.",
  assignment: "This task is linked to an assignment and can't be permanently deleted.",
};

export class GoalDeleteBlockedError extends Error {
  reason: GoalDeleteBlockReason;
  constructor(reason: GoalDeleteBlockReason) {
    super(GOAL_DELETE_BLOCK_MESSAGES[reason]);
    this.reason = reason;
  }
}

/**
 * Pure decision logic -- no Supabase client, just the four existence
 * checks a caller already had to run to know whether it's safe to
 * hard-delete this goal. Same "decision logic lives in exactly one
 * place, I/O is duplicated per caller's own client" pattern
 * cancelOrphanedReschedules/cancelOrphanedReschedulesAction already
 * established (see serverActions.ts's own comment on
 * walkMaterializedChain/filterUnresolvedDescendants for why) -- reused
 * by deleteGoal() below AND by the assistant's removeGoalAction/
 * moveGoalToBacklogAction (src/lib/assistant/serverActions.ts), which
 * have their own raw `.delete()` calls against a different client and
 * would otherwise bypass this guard entirely.
 */
export function findGoalDeleteBlockReason(flags: {
  isRescheduleSource: boolean;
  isRescheduleTarget: boolean;
  isAssignmentSource: boolean;
  isAssignmentRecipient: boolean;
}): GoalDeleteBlockReason | null {
  if (flags.isRescheduleSource || flags.isRescheduleTarget) return "reschedule";
  if (flags.isAssignmentSource || flags.isAssignmentRecipient) return "assignment";
  return null;
}

/**
 * Before this guard: a completed assignment recipient Task (or any
 * reschedule source/target) could be hard-deleted through the same "X"
 * button as any disposable Task -- silently destroying the only record
 * that the work (and, via goal_notes' CASCADE, its completion history)
 * ever existed, and in the reschedule case, corrupting
 * collapseGoalLineages' chain walk for every other Task still linked to
 * it. This blocks the delete outright (GoalDeleteBlockedError) rather
 * than reinterpreting it as a status change -- deciding what "remove
 * from view" should mean for a protected Task is a separate, later
 * design question, not something to improvise here.
 */
export async function deleteGoal(goalId: string) {
  await assertGoalDeletable(goalId);

  const { error } = await supabase.from("goals").delete().eq("id", goalId);
  if (error) throw error;
}

/**
 * The one definition of "this Task may be hard-deleted": it throws GoalDeleteBlockedError when the Task is part of a reschedule history or an assignment, and otherwise
 * returns. deleteGoal() runs it before deleting, and moveGoalToBacklog() runs it BEFORE writing anything, so both always agree on which Tasks are protected.
 */
export async function assertGoalDeletable(goalId: string) {
  const [
    { data: rescheduleAsSource, error: rsErr },
    { data: rescheduleAsTarget, error: rtErr },
    { data: assignmentAsSource, error: asErr },
    { data: assignmentAsRecipient, error: arErr },
  ] = await Promise.all([
    supabase.from("goal_reschedules").select("id").eq("from_goal_id", goalId).limit(1),
    supabase.from("goal_reschedules").select("id").eq("materialized_goal_id", goalId).limit(1),
    supabase.from("goal_assignments").select("id").eq("assigner_goal_id", goalId).limit(1),
    supabase.from("goal_assignments").select("id").eq("recipient_goal_id", goalId).limit(1),
  ]);
  if (rsErr) throw rsErr;
  if (rtErr) throw rtErr;
  if (asErr) throw asErr;
  if (arErr) throw arErr;

  const reason = findGoalDeleteBlockReason({
    isRescheduleSource: (rescheduleAsSource ?? []).length > 0,
    isRescheduleTarget: (rescheduleAsTarget ?? []).length > 0,
    isAssignmentSource: (assignmentAsSource ?? []).length > 0,
    isAssignmentRecipient: (assignmentAsRecipient ?? []).length > 0,
  });
  if (reason) throw new GoalDeleteBlockedError(reason);
}

export async function getBacklogGoals(): Promise<BacklogGoal[]> {
  const userId = await getCurrentUserId();

  const { data, error } = await supabase
    .from("goal_backlog")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });

  if (error) throw error;
  return (data ?? []) as BacklogGoal[];
}

export async function addBacklogGoal(
  title: string,
  details: string | null,
  priority: number,
  targetDate: string | null = null,
  category: string | null = null
): Promise<BacklogGoal> {
  const userId = await getCurrentUserId();
  const trimmed = title.trim();

  const { data, error } = await supabase
    .from("goal_backlog")
    .insert({
      user_id: userId,
      title: trimmed,
      details: details?.trim() || null,
      priority,
      target_date: targetDate,
      category: category?.trim() || null,
    })
    .select()
    .single();

  if (error) throw error;
  return data as BacklogGoal;
}

/** Thin wrapper for the Long-Term Goals form — same table/insert as addBacklogGoal, just a self-documenting call site. */
export async function addLongTermGoal(
  title: string,
  details: string | null,
  priority: number,
  targetDate: string,
  category: string | null
): Promise<BacklogGoal> {
  return addBacklogGoal(title, details, priority, targetDate, category);
}

export async function deleteBacklogGoal(backlogId: string) {
  const { error } = await supabase.from("goal_backlog").delete().eq("id", backlogId);
  if (error) throw error;
}

/**
 * Edits a Backlog item's title, details and priority, and NOTHING else: the update touches only those three columns, so the row keeps its id, owner, creation date,
 * target date and category (a Long-Term Goal stays one). Uses the existing owner-only UPDATE policy. An empty title or a priority outside 1-5 is refused before any
 * request; a row that can't be updated (not found, not yours) rejects instead of silently doing nothing. Returns the saved row.
 */
export async function updateBacklogGoal(
  backlogId: string,
  edit: { title: string; details?: string | null; priority: number }
): Promise<BacklogGoal> {
  const title = edit.title.trim();
  if (!title) throw new Error("A title is required");
  if (!Number.isInteger(edit.priority) || edit.priority < 1 || edit.priority > 5) throw new Error("Priority must be between 1 and 5");

  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("goal_backlog")
    .update({ title, details: edit.details?.trim() || null, priority: edit.priority })
    .eq("id", backlogId)
    .eq("user_id", userId)
    .select()
    .single();

  if (error) throw error;
  return data as BacklogGoal;
}

/**
 * The reverse of promoteBacklogGoal — for a scheduled goal you're no longer
 * sure you'll get to on any particular day. Notes, checklist items, and file
 * attachments are NOT carried over — goal_backlog has no equivalent
 * sub-tables, and they cascade-delete with the goal itself.
 *
 * Order matters: (1) the SAME deletion-eligibility check deleteGoal() uses runs
 * FIRST, so a Task with reschedule history or an assignment is refused before any
 * Backlog row exists (a blocked move creates nothing, however often it is retried);
 * (2) the Backlog row is inserted; (3) the goal is deleted, which still re-checks.
 * If that delete fails anyway (the Task became protected in the meantime, a network
 * error), ONLY the row inserted in step 2 is removed again (best effort) and the
 * original error is thrown, so a failed move never reports success.
 */
export async function moveGoalToBacklog(goal: Goal): Promise<BacklogGoal> {
  await assertGoalDeletable(goal.id);

  const created = await addBacklogGoal(
    goal.title,
    goal.details ?? null,
    typeof goal.priority === "number" ? goal.priority : 3
  );

  try {
    await deleteGoal(goal.id);
  } catch (e) {
    try {
      await deleteBacklogGoal(created.id);
    } catch {
      // best effort: the original failure below is what the caller must see
    }
    throw e;
  }
  return created;
}

/**
 * Pushes a backlog item onto an actual day's plan: creates a real Goal on
 * planDateISO (appended after that day's existing goals) and removes the
 * backlog row. Two separate calls rather than one transaction — there's no
 * RPC for this, and a delete that fails after a successful insert just
 * leaves the item in both places rather than losing it, which is the safer
 * failure mode for a promote-not-consume action.
 */
export async function promoteBacklogGoal(backlog: BacklogGoal, planDateISO: string): Promise<Goal> {
  const plan = await getOrCreatePlan(planDateISO);

  const { data: existing, error: existingErr } = await supabase
    .from("goals")
    .select("sort_order")
    .eq("plan_id", plan.id)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (existingErr) throw existingErr;

  const nextSortOrder = existing && existing.length > 0 ? existing[0].sort_order + 1 : 0;

  const userId = await getCurrentUserId();
  const { data: created, error: insertErr } = await supabase
    .from("goals")
    .insert({
      user_id: userId,
      plan_id: plan.id,
      title: backlog.title,
      details: backlog.details,
      status: "not_started",
      sort_order: nextSortOrder,
      priority: backlog.priority,
    })
    .select()
    .single();
  if (insertErr) throw insertErr;

  await deleteBacklogGoal(backlog.id);

  return created as Goal;
}

// ── Outcome goals (Goal Engine Phase 1) ─────────────────────────────────
// A persistent Goal/Outcome, deliberately separate from goal_backlog --
// see supabase/migrations/20261006000100_outcome_goals.sql for why reusing
// goal_backlog was rejected. Phase 1 is the standalone entity + its own
// lifecycle only: no linking to `goals` rows (Tasks) yet, no progress/
// milestones/proof/sharing. Those are later phases.

export type OutcomeGoalStatus = "active" | "completed" | "abandoned";

// Goal Engine Phase 2B-1: a persistent classification, independent of
// status -- "what kind of Goal this is" rather than "where it is in its
// lifecycle". Recurring/Target-specific fields (frequency, target value/
// unit) are later phases; this is only the classification itself.
export type OutcomeGoalType = "one_time" | "ongoing" | "recurring" | "target";

// Goal Engine Phase 2D-2: Target Goal data foundation only -- no progress
// calculation, no automatic increment/completion/clamping reads these
// yet (that's 2D-3). All three nullable; null for every Goal that isn't
// (or doesn't yet use) the "target" classification. Manual update model:
// current_value is only ever set directly, never derived from Tasks.
// Goal Engine Phase 2D-5A: Recurring Goal cycle data foundation only --
// no cycle resolution reads these from a Task yet (that's 2D-5B). All
// three nullable; null for every Goal that isn't (or doesn't yet use)
// the "recurring" classification. recurrence_start_date doubles as the
// weekly-cycle anchor (see src/lib/recurringGoalCycle.ts); monthly uses
// calendar-month boundaries after its own first, partial cycle.
export type OutcomeGoal = {
  id: string;
  user_id: string;
  title: string;
  details: string | null;
  priority: number;
  status: OutcomeGoalStatus;
  goal_type: OutcomeGoalType;
  target_value: number | null;
  current_value: number | null;
  target_unit: string | null;
  recurrence_frequency: RecurrenceFrequency | null;
  recurrence_start_date: string | null;
  recurrence_target_count: number | null;
  // Tools -> Goals Phase 1: a pure display preference for the Quick Add
  // from Goals candidate list (Plan Tomorrow) -- deliberately NOT a
  // lifecycle/status field. Never read by Dashboard, Progress & Insights,
  // recurring cycle resolution, assignments, or Task history; see
  // setOutcomeGoalQuickAddHidden's own comment for the one place it's
  // actually written, and isOutcomeGoalQuickAddEligible for the one
  // place it's read.
  hidden_from_quick_add: boolean;
  created_at: string;
  updated_at: string;
};

// target_value/current_value are Postgres `numeric` columns -- PostgREST
// serializes those as JSON strings (to avoid float precision loss), the
// same reason payment_accounts.balance/minimum_payment already go
// through an explicit Number(...) coercion on read rather than a bare
// cast. `integer` columns (priority) don't need this; numeric ones do.
// Centralized here so every read/write path that returns an OutcomeGoal
// agrees on the same shape.
export function toOutcomeGoal(row: any): OutcomeGoal {
  return {
    ...row,
    target_value: row.target_value == null ? null : Number(row.target_value),
    current_value: row.current_value == null ? null : Number(row.current_value),
  } as OutcomeGoal;
}

export async function getOutcomeGoals(): Promise<OutcomeGoal[]> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("outcome_goals")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map(toOutcomeGoal);
}

/**
 * Fetch one Outcome Goal by id, scoped to the current user -- used by the
 * Goal detail page (/standup/goals/[id]), which only ever has an id, not
 * an already-loaded list to filter client-side. Returns null (rather than
 * throwing) when the id doesn't exist or isn't owned by the current user
 * -- RLS already prevents reading another user's row, but a bad/stale id
 * is a normal navigation case here (direct URL, stale bookmark), not an
 * error state. Does not affect getOutcomeGoals() in any way.
 */
export async function getOutcomeGoalById(id: string): Promise<OutcomeGoal | null> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("outcome_goals")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data ? toOutcomeGoal(data) : null;
}

export async function createOutcomeGoal(
  title: string,
  details: string | null = null,
  priority = 3,
  goalType: OutcomeGoalType = "one_time",
  // Goal Engine Phase 2D-2: an options object rather than more positional
  // params -- every existing call site (createOutcomeGoal(title),
  // createOutcomeGoal(title, null, 3, goalType)) keeps working unchanged
  // since this is optional and defaults to leaving all three columns
  // null. Deliberately NOT required just because goalType === "target"
  // -- that validation belongs at the UI/business layer (2D-3+), not
  // here.
  targetFields?: { target_value?: number | null; current_value?: number | null; target_unit?: string | null },
  // Goal Engine Phase 2D-5A: same optional-options-object shape as
  // targetFields above -- every existing call site keeps working
  // unchanged, and all three columns stay null unless explicitly
  // supplied. No validation that these are only set when
  // goalType === "recurring"; that belongs at the UI/business layer.
  recurrenceFields?: {
    recurrence_frequency?: RecurrenceFrequency | null;
    recurrence_start_date?: string | null;
    recurrence_target_count?: number | null;
  }
): Promise<OutcomeGoal> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("outcome_goals")
    .insert({
      user_id: userId,
      title,
      details,
      priority,
      goal_type: goalType,
      target_value: targetFields?.target_value ?? null,
      current_value: targetFields?.current_value ?? null,
      target_unit: targetFields?.target_unit ?? null,
      recurrence_frequency: recurrenceFields?.recurrence_frequency ?? null,
      recurrence_start_date: recurrenceFields?.recurrence_start_date ?? null,
      recurrence_target_count: recurrenceFields?.recurrence_target_count ?? null,
    })
    .select()
    .single();
  if (error) throw error;
  return toOutcomeGoal(data);
}

/** Title/details/priority/goal_type/target/recurrence fields — not status (see setOutcomeGoalStatus). */
export async function updateOutcomeGoal(
  id: string,
  patch: Partial<
    Pick<
      OutcomeGoal,
      | "title"
      | "details"
      | "priority"
      | "goal_type"
      | "target_value"
      | "current_value"
      | "target_unit"
      | "recurrence_frequency"
      | "recurrence_start_date"
      | "recurrence_target_count"
    >
  >
): Promise<OutcomeGoal> {
  const { data, error } = await supabase
    .from("outcome_goals")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return toOutcomeGoal(data);
}

export async function setOutcomeGoalStatus(
  id: string,
  status: OutcomeGoalStatus
): Promise<OutcomeGoal> {
  const { data, error } = await supabase
    .from("outcome_goals")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return toOutcomeGoal(data);
}

export async function deleteOutcomeGoal(id: string): Promise<void> {
  const { error } = await supabase.from("outcome_goals").delete().eq("id", id);
  if (error) throw error;
}

/**
 * Tools -> Goals Phase 1: sets (or clears) a Goal's "hidden from Quick
 * Add" preference -- a pure display toggle for Plan Tomorrow's Quick Add
 * from Goals candidate list, never a lifecycle change. Deliberately its
 * own narrow function rather than folded into updateOutcomeGoal's own
 * patch shape (same "don't overload Goal status/edit with an unrelated
 * concern" reasoning as setOutcomeGoalStatus living apart from
 * updateOutcomeGoal above) -- callers never need to touch title/details/
 * priority/type/target/recurrence fields just to flip this preference.
 * `hidden = false` is the same call, used by the eventual restore
 * action (Phase 2's Tools -> Goals workspace).
 */
export async function setOutcomeGoalQuickAddHidden(id: string, hidden: boolean): Promise<OutcomeGoal> {
  const { data, error } = await supabase
    .from("outcome_goals")
    .update({ hidden_from_quick_add: hidden, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return toOutcomeGoal(data);
}

/**
 * Pure: the Goal-level half of Plan Tomorrow's "Quick Add from Goals"
 * eligibility check -- status must be "active" and the Goal must not be
 * hidden. Deliberately does NOT cover the other half (whether the Goal
 * already has a Task committed to the target day), which stays in
 * tomorrow/page.tsx since it depends on that page's own in-progress plan
 * state, not on the Goal row alone. Extracted here (rather than left
 * inline) purely so this one rule is independently testable, same
 * "pure decision logic lives in one place" pattern as
 * findGoalDeleteBlockReason/planCycleResolution elsewhere in this file.
 */
export function isOutcomeGoalQuickAddEligible(
  goal: Pick<OutcomeGoal, "status" | "hidden_from_quick_add">
): boolean {
  return goal.status === "active" && !goal.hidden_from_quick_add;
}

// Goal Engine Phase 2D-5A: an explicit, historically-frozen cycle record
// for a Recurring Goal. cycle_start/cycle_end/target_count_snapshot are
// set once at creation (resolveOrCreateCycle below) and never updated
// afterward -- a later change to the Goal's own recurrence config must
// never retroactively change a past cycle's boundaries or target. Not
// linked to any `goals` row yet; that wiring is Phase 2D-5B.
export type OutcomeGoalCycle = {
  id: string;
  user_id: string;
  outcome_goal_id: string;
  cycle_start: string;
  cycle_end: string;
  target_count_snapshot: number | null;
  created_at: string;
};

// target_count_snapshot is an `integer` column (unlike target_value/
// current_value, which are `numeric` and need the Number() coercion
// above) -- PostgREST already returns integers as real JSON numbers, so
// this normalizer exists only to pin the function's return type, same
// shape/spirit as toOutcomeGoal.
function toOutcomeGoalCycle(row: any): OutcomeGoalCycle {
  return { ...row } as OutcomeGoalCycle;
}

/**
 * Resolves the cycle containing `targetDateISO` for a Recurring Goal,
 * creating it if it doesn't exist yet -- same lazy get-or-insert shape
 * as getOrCreatePlan. Never updates an existing cycle's boundaries or
 * target_count_snapshot: once a row exists for a given cycle_start, it
 * is returned as-is regardless of the Goal's CURRENT recurrence config.
 *
 * Throws if the Goal isn't found, isn't owned by the current user, isn't
 * goal_type "recurring", or is missing recurrence_frequency/
 * recurrence_start_date -- callers (Task creation/materialization, in a
 * later phase) must not silently fall back to a default range.
 *
 * Does NOT write goals.outcome_goal_cycle_id -- this only resolves/
 * creates the cycle row itself. Wiring a Task to the result is Phase
 * 2D-5B.
 */
export async function resolveOrCreateCycle(
  outcomeGoalId: string,
  targetDateISO: string
): Promise<OutcomeGoalCycle> {
  const userId = await getCurrentUserId();

  const goal = await getOutcomeGoalById(outcomeGoalId);
  if (!goal) throw new Error(`Outcome Goal ${outcomeGoalId} not found`);
  if (goal.goal_type !== "recurring") {
    throw new Error(`Outcome Goal ${outcomeGoalId} is not a recurring Goal`);
  }
  if (!goal.recurrence_frequency || !goal.recurrence_start_date) {
    throw new Error(`Outcome Goal ${outcomeGoalId} has no recurrence configuration`);
  }

  const { cycleStart, cycleEnd } = computeCycleRange({
    frequency: goal.recurrence_frequency,
    recurrenceStartDate: goal.recurrence_start_date,
    targetDate: targetDateISO,
  });

  const { data: existing, error: selErr } = await supabase
    .from("outcome_goal_cycles")
    .select("*")
    .eq("outcome_goal_id", outcomeGoalId)
    .eq("cycle_start", cycleStart)
    .maybeSingle();
  if (selErr) throw selErr;
  if (existing) return toOutcomeGoalCycle(existing);

  const { data: inserted, error: insErr } = await supabase
    .from("outcome_goal_cycles")
    .insert({
      user_id: userId,
      outcome_goal_id: outcomeGoalId,
      cycle_start: cycleStart,
      cycle_end: cycleEnd,
      target_count_snapshot: goal.recurrence_target_count,
    })
    .select("*")
    .single();

  if (insErr) {
    // Another concurrent call already created this cycle between our
    // SELECT and INSERT -- fetch the row it created instead of failing.
    // Same race-handling shape as getOrCreatePlan's own 23505 fallback.
    if (insErr.code === "23505") {
      const { data: winner, error: refetchErr } = await supabase
        .from("outcome_goal_cycles")
        .select("*")
        .eq("outcome_goal_id", outcomeGoalId)
        .eq("cycle_start", cycleStart)
        .single();
      if (refetchErr) throw refetchErr;
      return toOutcomeGoalCycle(winner);
    }
    throw insErr;
  }

  return toOutcomeGoalCycle(inserted);
}

export type CycleResolutionPlan =
  | { action: "skip" }
  | { action: "missing_config" }
  | { action: "resolve" };

/**
 * Pure decision logic extracted from resolveTaskCycleId below purely for
 * testability -- same reasoning as findGoalDeleteBlockReason: given an
 * already-fetched Outcome Goal (or null, e.g. a standalone Task's
 * outcome_goal_id), decides WHETHER cycle resolution applies at all,
 * without doing any I/O or boundary-math itself (that stays solely in
 * resolveOrCreateCycle/recurringGoalCycle.ts).
 *
 * "skip": not a Goal, or a Goal whose type isn't "recurring" --
 * Target/Ongoing/One-Time/standalone Tasks never get a cycle.
 * "missing_config": goal_type is "recurring" but recurrence_frequency/
 * recurrence_start_date aren't both set yet.
 * "resolve": goal_type is "recurring" and fully configured -- the
 * caller should proceed to resolveOrCreateCycle.
 */
export function planCycleResolution(
  goal: Pick<OutcomeGoal, "goal_type" | "recurrence_frequency" | "recurrence_start_date"> | null
): CycleResolutionPlan {
  if (!goal || goal.goal_type !== "recurring") return { action: "skip" };
  if (!goal.recurrence_frequency || !goal.recurrence_start_date) return { action: "missing_config" };
  return { action: "resolve" };
}

/**
 * Goal Engine Phase 2D-5B: the ONE place every Goal-linked Task creation
 * path (Goal Detail Add Task, Today/Tomorrow Major Goal creation,
 * materializeReschedules) asks "what cycle does this physical Task row
 * belong to" -- keeps recurrence-specific decisions out of every caller
 * so none of them duplicate this logic.
 *
 * - outcomeGoalId null (standalone Task) -> null, no lookup at all.
 * - Goal exists but isn't goal_type "recurring" -> null (Target/Ongoing/
 *   One-Time Tasks never get a cycle).
 * - Goal is "recurring" but missing recurrence_frequency/
 *   recurrence_start_date -> throws clearly rather than silently
 *   returning null -- a Recurring Goal's Task must never be created
 *   outside its configured recurrence, or with no cycle ownership a
 *   later history read could mistake it for "not recurring".
 * - Goal is "recurring" and configured, but planDateISO is before
 *   recurrence_start_date -> throws (via resolveOrCreateCycle/
 *   computeCycleRange's own CycleBeforeRecurrenceStartError).
 *
 * Callers decide how to handle either throw by surfacing it as a clear,
 * actionable error (the same error-handling path each already uses for
 * any other failure) -- including materializeReschedules, which lets it
 * propagate rather than degrading to a null-cycle destination row (see
 * its own comment at the call site: historical integrity outranks
 * silently completing that materialization pass).
 */
export async function resolveTaskCycleId(
  outcomeGoalId: string | null,
  planDateISO: string
): Promise<string | null> {
  if (!outcomeGoalId) return null;
  const goal = await getOutcomeGoalById(outcomeGoalId);
  const plan = planCycleResolution(goal);
  if (plan.action === "skip") return null;
  if (plan.action === "missing_config") {
    throw new Error(`Outcome Goal ${outcomeGoalId} has no recurrence configuration`);
  }
  const cycle = await resolveOrCreateCycle(outcomeGoalId, planDateISO);
  return cycle.id;
}

/**
 * Goal Engine Final V1 integration fix: the ONE place that changes an
 * EXISTING physical Task's outcome_goal_id ALSO resolves/clears its
 * outcome_goal_cycle_id in the same write. Unlike upsertGoals' UPDATE
 * branch (deliberately never touches outcome_goal_cycle_id, to protect
 * an already-correct value from being nulled by an unrelated autosave
 * edit -- see its own comment), this function's entire purpose IS to
 * change ownership, so both columns are written together, explicitly,
 * in one request -- never leaving a Task linked to a Goal with a stale
 * or missing cycle.
 *
 * Reuses resolveTaskCycleId for the whole decision matrix rather than
 * duplicating it:
 * - newOutcomeGoalId null -> resolveTaskCycleId short-circuits to null
 *   -> both columns end up null (standalone).
 * - newOutcomeGoalId set, not a configured Recurring Goal -> resolves
 *   to null -> outcome_goal_id set, outcome_goal_cycle_id null, same as
 *   Target/Ongoing/One-Time Tasks everywhere else.
 * - newOutcomeGoalId set, a configured Recurring Goal -> resolves the
 *   cycle containing planDateISO and writes it alongside
 *   outcome_goal_id -- replacing whatever cycle (if any) the Task
 *   belonged to before, since the write is unconditional.
 * - newOutcomeGoalId set, a Recurring Goal MISSING its recurrence
 *   config (or planDateISO before its own start) -> resolveTaskCycleId
 *   throws; this function does NOT catch it -- no update is sent at
 *   all, so a Task is never attached to a configured-looking Recurring
 *   Goal with a null cycle. Callers must not treat a throw here as
 *   success.
 *
 * Uses the Task's own real plan date (planDateISO) -- callers must pass
 * the Task's actual scheduled date, never one inferred from recurrence
 * configuration.
 */
export async function reassignTaskOutcomeGoal(params: {
  taskId: string;
  newOutcomeGoalId: string | null;
  planDateISO: string;
}): Promise<{ outcome_goal_id: string | null; outcome_goal_cycle_id: string | null }> {
  const { taskId, newOutcomeGoalId, planDateISO } = params;

  const outcomeGoalCycleId = await resolveTaskCycleId(newOutcomeGoalId, planDateISO);

  const { error } = await supabase
    .from("goals")
    .update({ outcome_goal_id: newOutcomeGoalId, outcome_goal_cycle_id: outcomeGoalCycleId })
    .eq("id", taskId);
  if (error) throw error;

  return { outcome_goal_id: newOutcomeGoalId, outcome_goal_cycle_id: outcomeGoalCycleId };
}

export type CycleResultStatus = "achieved" | "partial" | "missed" | "no_commitments" | "unconfigured";

export type CycleAggregation = {
  committed: number;
  completed: number;
  canceled: number;
  rescheduledOut: number;
  open: number;
  targetCountSnapshot: number | null;
  result: CycleResultStatus;
};

/**
 * Goal Engine Phase 2D-5D: pure cycle-classification. Groups the physical
 * Task rows already assigned to ONE cycle (goals.outcome_goal_cycle_id,
 * frozen per row by resolveTaskCycleId/materializeReschedules) into
 * conceptual commitments and classifies each one, respecting reschedule
 * lineage identity without touching the canonical Task resolver.
 *
 * Deliberately NOT a reuse of findChainRootId/collectChainIds: those walk
 * a lineage's FULL, cycle-agnostic history (correct for their own
 * callers), whereas grouping here must stop at THIS cycle's own
 * boundary. Example: A (Cycle 1) -> B (Cycle 2) -> C (Cycle 2, a second,
 * same-cycle reschedule). Classifying Cycle 2's rows {B, C} must treat B
 * as its own local root (A is irrelevant here -- it belongs to Cycle 1's
 * own accounting) and group {B, C} into ONE commitment. findChainRootId
 * would instead walk all the way back to A, which is the right answer
 * for the canonical resolver's own purposes but the wrong one for a
 * single cycle's bookkeeping. So this reimplements the same small
 * cycle-guarded backward/forward walk shape locally, scoped to the rows
 * actually passed in, while still reusing buildNextByFromIdMap directly
 * (identical edge interpretation as every other lineage walk in this
 * file) rather than re-deriving it.
 *
 * Classification per conceptual group (root to its own in-cycle
 * terminal):
 * - "completed" if ANY row in the group's local (in-cycle) chain is
 *   completed -- completed always wins, same principle as
 *   collapseGoalLineages' own rule, even over a later reschedule.
 * - else "rescheduledOut" if the chain continues to a row OUTSIDE this
 *   cycle via a MATERIALIZED edge, or if the local terminal's own
 *   status is "postponed" and its still-unmaterialized intended
 *   destination (`pendingIntents`, from the goal_reschedules row
 *   rescheduleGoalToDate itself inserts at reschedule time -- see this
 *   review's own inspection) falls OUTSIDE [cycleStart, cycleEnd].
 *   Materialization is lazy (only runs when the destination day's plan
 *   is actually opened), so a postponed row can sit unmaterialized
 *   indefinitely; its real destination date is what decides whether it
 *   left THIS cycle, never a blind status check. A postponed terminal
 *   whose intended destination falls INSIDE this cycle (a same-cycle
 *   reschedule still pending materialization), or one with no intent
 *   row recorded at all (the rare non-transactional gap
 *   rescheduleGoalToDate's own comment acknowledges), is classified
 *   "open" instead -- there's no evidence it actually left.
 * - else "canceled" if the local terminal is canceled.
 * - else "open" (committed, unresolved).
 *
 * committed = completed + canceled + rescheduledOut + open (always).
 */
export function classifyCycleCommitments(params: {
  cycleRows: { id: string; status: string }[];
  edges: { from_goal_id: string; materialized_goal_id: string | null }[];
  // Unmaterialized goal_reschedules intents (materialized: false) for
  // any of cycleRows' own ids -- lets a postponed-but-not-yet-
  // materialized terminal be classified by its REAL intended
  // destination date instead of a blind status guess. If a from_goal_id
  // appears more than once (rescheduled again before the first move
  // ever materialized), callers should pass only its MOST RECENT
  // to_date -- last entry wins when building the lookup below.
  pendingIntents: { from_goal_id: string; to_date: string }[];
  cycleStart: string;
  cycleEnd: string;
  targetCountSnapshot: number | null;
}): CycleAggregation {
  const { cycleRows, edges, pendingIntents, cycleStart, cycleEnd, targetCountSnapshot } = params;
  const cycleRowById = new Map(cycleRows.map((r) => [r.id, r]));
  const nextByFromId = buildNextByFromIdMap(edges);
  const prevByToId = new Map<string, string>();
  for (const [fromId, toId] of nextByFromId) prevByToId.set(toId, fromId);
  const pendingToDateByFromId = new Map(pendingIntents.map((p) => [p.from_goal_id, p.to_date]));

  let completed = 0;
  let canceled = 0;
  let rescheduledOut = 0;
  let open = 0;
  const claimed = new Set<string>();

  for (const row of cycleRows) {
    // Local root: walk backward only through predecessors that are ALSO
    // in this cycle's own row set -- stops at this cycle's boundary
    // rather than the lineage's true (possibly earlier-cycle) root.
    let rootId = row.id;
    const backVisited = new Set([rootId]);
    while (true) {
      const prevId = prevByToId.get(rootId);
      if (!prevId || backVisited.has(prevId) || !cycleRowById.has(prevId)) break;
      backVisited.add(prevId);
      rootId = prevId;
    }

    if (claimed.has(rootId)) continue; // already classified via another row in the same local group
    claimed.add(rootId);

    // Local forward chain from that root, stopping (without consuming)
    // the first step that leaves this cycle's row set.
    const localChainIds: string[] = [rootId];
    const fwdVisited = new Set([rootId]);
    let currentId = rootId;
    let leftCycle = false;
    while (true) {
      const nextId = nextByFromId.get(currentId);
      if (!nextId || fwdVisited.has(nextId)) break;
      if (!cycleRowById.has(nextId)) {
        leftCycle = true;
        break;
      }
      fwdVisited.add(nextId);
      localChainIds.push(nextId);
      currentId = nextId;
    }

    const localRows = localChainIds.map((id) => cycleRowById.get(id)!);
    if (localRows.some((r) => r.status === "completed")) {
      completed++;
      continue;
    }

    const terminal = localRows[localRows.length - 1];
    if (leftCycle) {
      rescheduledOut++;
    } else if (terminal.status === "postponed") {
      const pendingToDate = pendingToDateByFromId.get(terminal.id);
      const confirmedOutside = pendingToDate != null && (pendingToDate < cycleStart || pendingToDate > cycleEnd);
      if (confirmedOutside) {
        rescheduledOut++;
      } else {
        // Either the intended destination is inside THIS cycle (a
        // same-cycle reschedule still pending materialization) or no
        // intent row was found at all -- not evidence of departure.
        open++;
      }
    } else if (terminal.status === "canceled") {
      canceled++;
    } else {
      open++;
    }
  }

  const committed = completed + canceled + rescheduledOut + open;

  let result: CycleResultStatus;
  if (targetCountSnapshot == null) {
    // Never invent achieved/partial/missed when no target was
    // configured -- callers read the raw committed/completed counts
    // instead for an unconfigured cycle's display.
    result = "unconfigured";
  } else if (completed >= targetCountSnapshot) {
    result = "achieved";
  } else if (completed > 0) {
    result = "partial";
  } else if (committed > 0) {
    result = "missed";
  } else {
    result = "no_commitments";
  }

  return { committed, completed, canceled, rescheduledOut, open, targetCountSnapshot, result };
}

export type OutcomeGoalCycleWithAggregation = OutcomeGoalCycle & CycleAggregation;

/**
 * Goal Engine Phase 2D-5D: read-only cycle history for a Recurring Goal.
 * Returns only cycles that already exist as rows -- never calls
 * resolveOrCreateCycle, never inserts/updates anything, never
 * synthesizes a future cycle that hasn't been created yet. Each cycle's
 * own frozen cycle_start/cycle_end/target_count_snapshot (set once at
 * creation, per 2D-5A) is used exactly as stored; the Goal's CURRENT
 * recurrence_target_count is never substituted in for a past cycle's
 * own snapshot.
 *
 * Ordered oldest-to-newest by cycle_start -- deterministic given the
 * table's own unique(outcome_goal_id, cycle_start) constraint (no two
 * cycles of the same Goal can tie).
 */
export async function getCycleHistoryForOutcomeGoal(
  outcomeGoalId: string
): Promise<OutcomeGoalCycleWithAggregation[]> {
  // getOutcomeGoalById already scopes by the current user (RLS-backed,
  // see its own doc comment) -- a bad/foreign id just returns null here.
  const goal = await getOutcomeGoalById(outcomeGoalId);
  if (!goal) throw new Error(`Outcome Goal ${outcomeGoalId} not found`);

  const { data: cycleRowsRaw, error: cyclesErr } = await supabase
    .from("outcome_goal_cycles")
    .select("*")
    .eq("outcome_goal_id", outcomeGoalId)
    .order("cycle_start", { ascending: true });
  if (cyclesErr) throw cyclesErr;
  const cycles = (cycleRowsRaw ?? []).map(toOutcomeGoalCycle);
  if (cycles.length === 0) return [];

  const { data: taskRowsRaw, error: tasksErr } = await supabase
    .from("goals")
    .select("id, status, outcome_goal_cycle_id")
    .eq("outcome_goal_id", outcomeGoalId);
  if (tasksErr) throw tasksErr;
  const taskRows = taskRowsRaw ?? [];

  // Same unscoped-by-from_goal_id edge fetch as
  // getConceptualTasksByOutcomeGoalIds/getConceptualTaskById -- RLS
  // already restricts this to the current user, and the relevant
  // subset can't be known in advance without it.
  const { data: edgeRowsRaw, error: edgesErr } = await supabase
    .from("goal_reschedules")
    .select("from_goal_id, materialized_goal_id, materialized")
    .eq("materialized", true);
  if (edgesErr) throw edgesErr;
  const edges = edgeRowsRaw ?? [];

  // Postponed-classification correction: a reschedule is lazily
  // materialized only when its destination day's plan is opened, so a
  // postponed row can sit with no materialized edge for a long time.
  // Its unmaterialized intent row (to_date) is what actually says
  // whether it left THIS cycle -- see classifyCycleCommitments' own
  // doc comment. Ordered oldest-first so the Map below naturally keeps
  // the MOST RECENT to_date if a row was rescheduled more than once
  // before ever materializing.
  const { data: pendingRowsRaw, error: pendingErr } = await supabase
    .from("goal_reschedules")
    .select("from_goal_id, to_date")
    .eq("materialized", false)
    .order("created_at", { ascending: true });
  if (pendingErr) throw pendingErr;
  const pendingIntents = pendingRowsRaw ?? [];

  return cycles.map((cycle) => {
    const cycleRows = taskRows.filter((t) => t.outcome_goal_cycle_id === cycle.id);
    const aggregation = classifyCycleCommitments({
      cycleRows,
      edges,
      pendingIntents,
      cycleStart: cycle.cycle_start,
      cycleEnd: cycle.cycle_end,
      targetCountSnapshot: cycle.target_count_snapshot,
    });
    return { ...cycle, ...aggregation };
  });
}

// ── Recurring goal templates ──────────────────────────────────────────

export async function getRecurringGoalTemplates(): Promise<RecurringGoalTemplate[]> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("recurring_goal_templates")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as RecurringGoalTemplate[];
}

export async function addRecurringGoalTemplate(input: {
  title: string;
  details?: string | null;
  priority?: number | null;
  time_of_day?: string | null;
  days_of_week: number[];
}): Promise<RecurringGoalTemplate> {
  const userId = await getCurrentUserId();
  const trimmed = input.title.trim();
  const { data, error } = await supabase
    .from("recurring_goal_templates")
    .insert({
      user_id: userId,
      title: trimmed,
      details: input.details?.trim() || null,
      priority: input.priority ?? null,
      time_of_day: input.time_of_day || null,
      days_of_week: input.days_of_week,
    })
    .select()
    .single();
  if (error) throw error;
  return data as RecurringGoalTemplate;
}

/** Retiring (active=false) keeps history/dedupe intact without deleting the row. */
export async function setRecurringGoalTemplateActive(id: string, active: boolean): Promise<void> {
  const { error } = await supabase.from("recurring_goal_templates").update({ active }).eq("id", id);
  if (error) throw error;
}

export async function deleteRecurringGoalTemplate(id: string): Promise<void> {
  const { error } = await supabase.from("recurring_goal_templates").delete().eq("id", id);
  if (error) throw error;
}

/**
 * Active templates due on planDateISO's weekday, minus any already added
 * to that specific date (via source_template_id) -- so a template you've
 * already tapped once for this day stops suggesting itself.
 */
export async function getSuggestedTemplatesForDate(planDateISO: string): Promise<RecurringGoalTemplate[]> {
  const userId = await getCurrentUserId();
  const weekday = new Date(`${planDateISO}T00:00:00`).getDay();

  const [{ data: templates, error: templatesErr }, plan] = await Promise.all([
    supabase.from("recurring_goal_templates").select("*").eq("user_id", userId).eq("active", true),
    getOrCreatePlan(planDateISO),
  ]);
  if (templatesErr) throw templatesErr;

  const due = ((templates ?? []) as RecurringGoalTemplate[]).filter((t) => t.days_of_week.includes(weekday));
  if (due.length === 0) return [];

  const { data: existingGoals, error: goalsErr } = await supabase
    .from("goals")
    .select("source_template_id")
    .eq("plan_id", plan.id)
    .not("source_template_id", "is", null);
  if (goalsErr) throw goalsErr;

  const addedTemplateIds = new Set((existingGoals ?? []).map((g) => g.source_template_id));
  return due.filter((t) => !addedTemplateIds.has(t.id));
}

/** Tap-to-add: creates a real, independent Goal from a template -- never automatic. */
export async function addGoalFromTemplate(template: RecurringGoalTemplate, planDateISO: string): Promise<Goal> {
  const plan = await getOrCreatePlan(planDateISO);

  const { data: existing, error: existingErr } = await supabase
    .from("goals")
    .select("sort_order")
    .eq("plan_id", plan.id)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (existingErr) throw existingErr;
  const nextSortOrder = existing && existing.length > 0 ? existing[0].sort_order + 1 : 0;

  const userId = await getCurrentUserId();
  const { data: created, error: insertErr } = await supabase
    .from("goals")
    .insert({
      user_id: userId,
      plan_id: plan.id,
      title: template.title,
      details: template.details,
      status: "not_started",
      sort_order: nextSortOrder,
      priority: template.priority,
      time_of_day: template.time_of_day,
      source_template_id: template.id,
    })
    .select()
    .single();
  if (insertErr) throw insertErr;
  return created as Goal;
}

/**
 * Creates a new, independent Goal for targetDateISO, linked back to
 * originGoal via follow_up_of_goal_id. Title is caller-supplied (the UI
 * prefills it with the original's title, editable before submit);
 * priority and outcome_goal_id are carried over so a follow-up stays
 * grouped under the same Outcome if the original belonged to one.
 * outcome_goal_cycle_id is deliberately NOT carried over -- tomorrow
 * likely belongs to a different cycle window, so it's left null like
 * any other manually-added goal (same as addGoalFromTemplate).
 */
export async function createFollowUpGoal(originGoal: Goal, title: string, targetDateISO: string): Promise<Goal> {
  const plan = await getOrCreatePlan(targetDateISO);

  const { data: existing, error: existingErr } = await supabase
    .from("goals")
    .select("sort_order")
    .eq("plan_id", plan.id)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (existingErr) throw existingErr;
  const nextSortOrder = existing && existing.length > 0 ? existing[0].sort_order + 1 : 0;

  const userId = await getCurrentUserId();
  const { data: created, error: insertErr } = await supabase
    .from("goals")
    .insert({
      user_id: userId,
      plan_id: plan.id,
      title: title.trim(),
      details: null,
      status: "not_started",
      sort_order: nextSortOrder,
      priority: originGoal.priority,
      outcome_goal_id: originGoal.outcome_goal_id ?? null,
      follow_up_of_goal_id: originGoal.id,
    })
    .select()
    .single();
  if (insertErr) throw insertErr;
  return created as Goal;
}

// ── Standing lists (grocery lists, packing lists, etc.) ─────────────────
// Deliberately separate from goals/backlog -- a list has no date and no
// priority, just a name and an ordered set of items you add to whenever
// something comes to mind. Pushing or attaching a list to a goal always
// COPIES its items; the list itself is never cleared, so a recurring
// store list ("Costco") stays ready to fill again right after you use it.

export type ShoppingList = { id: string; name: string; createdAt: string };
export type ShoppingListItem = { id: string; listId: string; text: string; position: number };

export async function getLists(): Promise<ShoppingList[]> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("lists")
    .select("id, name, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }));
}

export async function createList(name: string): Promise<ShoppingList> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("lists")
    .insert({ user_id: userId, name: name.trim() })
    .select("id, name, created_at")
    .single();
  if (error) throw error;
  return { id: data.id, name: data.name, createdAt: data.created_at };
}

export async function deleteList(listId: string): Promise<void> {
  const { error } = await supabase.from("lists").delete().eq("id", listId);
  if (error) throw error;
}

/** Batched, not per-list -- same N+1-avoidance idiom getChecklistItemsForGoals already uses. */
export async function getListItemsForLists(listIds: string[]): Promise<Record<string, ShoppingListItem[]>> {
  if (listIds.length === 0) return {};
  const { data, error } = await supabase
    .from("list_items")
    .select("id, list_id, text, position")
    .in("list_id", listIds)
    .order("position", { ascending: true });
  if (error) throw error;
  const map: Record<string, ShoppingListItem[]> = {};
  (data ?? []).forEach((r) => {
    (map[r.list_id] ??= []).push({ id: r.id, listId: r.list_id, text: r.text, position: r.position });
  });
  return map;
}

export async function addListItem(listId: string, text: string, position: number): Promise<ShoppingListItem> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("list_items")
    .insert({ user_id: userId, list_id: listId, text: text.trim(), position })
    .select("id, list_id, text, position")
    .single();
  if (error) throw error;
  return { id: data.id, listId: data.list_id, text: data.text, position: data.position };
}

export async function deleteListItem(itemId: string): Promise<void> {
  const { error } = await supabase.from("list_items").delete().eq("id", itemId);
  if (error) throw error;
}

/** Creates a new goal (title = list name) on planDateISO and copies the list's items into that goal's checklist. Same append-one-goal idiom as addGoalFromTemplate. */
export async function pushListToGoal(listName: string, items: ShoppingListItem[], planDateISO: string): Promise<Goal> {
  const plan = await getOrCreatePlan(planDateISO);

  const { data: existing, error: existingErr } = await supabase
    .from("goals")
    .select("sort_order")
    .eq("plan_id", plan.id)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (existingErr) throw existingErr;
  const nextSortOrder = existing && existing.length > 0 ? existing[0].sort_order + 1 : 0;

  const userId = await getCurrentUserId();
  const { data: created, error: insertErr } = await supabase
    .from("goals")
    .insert({
      user_id: userId,
      plan_id: plan.id,
      title: listName,
      status: "not_started",
      sort_order: nextSortOrder,
      priority: 3, // matches DEFAULT_PRIORITY in goalLogic.ts -- not imported here to avoid a cross-module dependency for one constant
    })
    .select()
    .single();
  if (insertErr) throw insertErr;

  if (items.length > 0) {
    const { error: itemsErr } = await supabase.from("goal_checklist_items").insert(
      items.map((it, idx) => ({ user_id: userId, goal_id: created.id, text: it.text, is_checked: false, position: idx }))
    );
    if (itemsErr) throw itemsErr;
  }

  return created as Goal;
}

/** Copies a list's items onto an EXISTING goal's checklist, appended after whatever's already there. Returns the newly-created checklist rows so the caller can merge them into its own state without a re-fetch. */
export async function attachListToGoal(goalId: string, items: ShoppingListItem[]): Promise<ChecklistItem[]> {
  if (items.length === 0) return [];
  const userId = await getCurrentUserId();

  const { data: existing, error: existingErr } = await supabase
    .from("goal_checklist_items")
    .select("position")
    .eq("goal_id", goalId)
    .order("position", { ascending: false })
    .limit(1);
  if (existingErr) throw existingErr;
  const startPos = existing && existing.length > 0 ? existing[0].position + 1 : 0;

  const { data, error } = await supabase
    .from("goal_checklist_items")
    .insert(items.map((it, idx) => ({ user_id: userId, goal_id: goalId, text: it.text, is_checked: false, position: startPos + idx })))
    .select();
  if (error) throw error;
  return (data ?? []) as ChecklistItem[];
}

// ── Payment reminders (credit cards, bills) ──────────────────────────────
// Tracks an account's balance/minimum/due-day so nothing gets missed.
// Next due date is never stored -- computeNextDueDate derives it on read
// from due_day + today, same philosophy streaks/points already use, so it
// can't drift and never needs a background job to advance it. Reminders
// surface as a tap-to-add suggestion chip (Plan Tomorrow / date detail),
// same slot recurring templates already use -- never a silently
// auto-created goal, matching this app's "awareness is a gate" principle.

export type PaymentAccount = {
  id: string;
  name: string;
  balance: number;
  minimumPayment: number;
  dueDay: number;
  remindDaysBefore: number;
  lastReminderDueDate: string | null;
  createdAt: string;
  /**
   * 'auto': recorded payments / confirmed payment goals subtract from
   * `balance` (what every account did before this field existed).
   * 'manual': `balance` is only ever changed by the user, or by a payment
   * they explicitly flag "also reduce balance". A missing column (migration
   * not applied yet) reads as 'auto' -- the pre-existing behavior.
   */
  balanceMode: "auto" | "manual";
};

function rowToPaymentAccount(r: any): PaymentAccount {
  return {
    id: r.id,
    name: r.name,
    balance: Number(r.balance),
    minimumPayment: Number(r.minimum_payment),
    dueDay: r.due_day,
    remindDaysBefore: r.remind_days_before,
    lastReminderDueDate: r.last_reminder_due_date,
    createdAt: r.created_at,
    balanceMode: r.balance_mode === "manual" ? "manual" : "auto",
  };
}

export async function getPaymentAccounts(): Promise<PaymentAccount[]> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("payment_accounts")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map(rowToPaymentAccount);
}

export async function createPaymentAccount(params: {
  name: string;
  balance: number;
  minimumPayment: number;
  dueDay: number;
  remindDaysBefore: number;
  balanceMode?: "auto" | "manual";
}): Promise<PaymentAccount> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("payment_accounts")
    .insert({
      user_id: userId,
      name: params.name.trim(),
      balance: params.balance,
      minimum_payment: params.minimumPayment,
      due_day: params.dueDay,
      remind_days_before: params.remindDaysBefore,
      // New accounts default to 'manual' in the database; only an explicit
      // opt-in to 'auto' is sent, so Add Account keeps working even before
      // the balance_mode migration has been applied.
      ...(params.balanceMode === "auto" ? { balance_mode: "auto" } : {}),
    })
    .select()
    .single();
  if (error) throw error;
  return rowToPaymentAccount(data);
}

/**
 * Edits account METADATA only. The balance is deliberately not editable here: a balance change must go through the ledger
 * (recordAccountAdjustment), so it is versioned, audited and reconcilable. A balance passed anyway (an untyped caller) is refused, never written.
 */
export async function updatePaymentAccount(
  id: string,
  params: Partial<{ name: string; minimumPayment: number; dueDay: number; remindDaysBefore: number; balanceMode: "auto" | "manual" }>
): Promise<PaymentAccount> {
  if ("balance" in params) throw new Error("The balance cannot be edited directly; record an adjustment instead.");
  const patch: Record<string, unknown> = {};
  if (params.name !== undefined) patch.name = params.name.trim();
  if (params.minimumPayment !== undefined) patch.minimum_payment = params.minimumPayment;
  if (params.dueDay !== undefined) patch.due_day = params.dueDay;
  if (params.remindDaysBefore !== undefined) patch.remind_days_before = params.remindDaysBefore;
  if (params.balanceMode !== undefined) patch.balance_mode = params.balanceMode;

  const { data, error } = await supabase.from("payment_accounts").update(patch).eq("id", id).select().single();
  if (error) throw error;
  return rowToPaymentAccount(data);
}

export async function deletePaymentAccount(id: string): Promise<void> {
  const { error } = await supabase.from("payment_accounts").delete().eq("id", id);
  if (error) throw error;
}

/** Pure: the next occurrence of dueDay on/after fromISO, clamped to each month's real length (e.g. due_day 31 lands on Feb 28/29). Never stored -- computed fresh every time. */
export function computeNextDueDate(dueDay: number, fromISO: string): string {
  const from = new Date(`${fromISO}T00:00:00`);
  const year = from.getFullYear();
  const month = from.getMonth();

  const daysInThisMonth = new Date(year, month + 1, 0).getDate();
  const thisMonthDue = toISODate(new Date(year, month, Math.min(dueDay, daysInThisMonth)));
  if (thisMonthDue >= fromISO) return thisMonthDue;

  const daysInNextMonth = new Date(year, month + 2, 0).getDate();
  return toISODate(new Date(year, month + 1, Math.min(dueDay, daysInNextMonth)));
}

/** Accounts whose next due date falls within their own reminder window for dateISO, and haven't already had a goal made for this specific cycle. */
export async function getSuggestedPaymentReminders(dateISO: string): Promise<PaymentAccount[]> {
  const accounts = await getPaymentAccounts();
  return accounts.filter((a) => {
    const dueDate = computeNextDueDate(a.dueDay, dateISO);
    if (a.lastReminderDueDate === dueDate) return false;
    const windowStart = toISODate(addDays(new Date(`${dueDate}T00:00:00`), -a.remindDaysBefore));
    return dateISO >= windowStart && dateISO <= dueDate;
  });
}

/**
 * Creates a goal reminding you to pay, and marks this cycle as reminded so
 * it doesn't get created again until the next cycle's due date differs.
 * Explicit user call: payment reminders are auto-created, not a tap-to-add
 * suggestion like recurring templates -- the one deliberate exception to
 * this app's usual "awareness is a gate" default.
 */
export async function addGoalFromPaymentReminder(account: PaymentAccount, planDateISO: string): Promise<Goal> {
  const dueDate = computeNextDueDate(account.dueDay, planDateISO);
  const plan = await getOrCreatePlan(planDateISO);

  const { data: existing, error: existingErr } = await supabase
    .from("goals")
    .select("sort_order")
    .eq("plan_id", plan.id)
    .order("sort_order", { ascending: false })
    .limit(1);
  if (existingErr) throw existingErr;
  const nextSortOrder = existing && existing.length > 0 ? existing[0].sort_order + 1 : 0;

  const userId = await getCurrentUserId();
  const title = `Pay ${account.name} — $${account.minimumPayment.toFixed(2)} min due ${formatDateDisplay(dueDate)}`;
  const { data: created, error: insertErr } = await supabase
    .from("goals")
    .insert({
      user_id: userId, plan_id: plan.id, title, status: "not_started", sort_order: nextSortOrder, priority: 2,
      // Links this goal back to its account so completing it can route
      // through the payment-confirmation flow instead of a plain status
      // update — see confirmPaymentGoalCompletion.
      source_payment_account_id: account.id,
    })
    .select()
    .single();
  if (insertErr) throw insertErr;

  const { error: updateErr } = await supabase
    .from("payment_accounts")
    .update({ last_reminder_due_date: dueDate })
    .eq("id", account.id);
  if (updateErr) throw updateErr;

  return created as Goal;
}

export type PaymentTransaction = {
  id: string;
  accountId: string;
  goalId: string | null;
  amount: number;
  paidAt: string;
  note: string | null;
  /** Whether this payment actually reduced the account balance (false for payments on manual accounts that weren't flagged). */
  balanceApplied: boolean;
  /** Set when the payment was reversed. The row is never deleted. */
  reversedAt: string | null;
};

function rowToPaymentTransaction(r: any): PaymentTransaction {
  return {
    id: r.id,
    accountId: r.account_id,
    goalId: r.goal_id,
    amount: Number(r.amount),
    paidAt: r.paid_at,
    note: r.note ?? null,
    balanceApplied: r.balance_applied ?? true,
    reversedAt: r.reversed_at ?? null,
  };
}

/**
 * Records one payment through record_payment(): the ledger row and (when the
 * account's balance policy says so) the balance change commit together
 * server-side. `clientKey` makes the call idempotent -- a repeated tap or a
 * retry with the same key returns the original result instead of paying
 * twice. Returns the account's resulting balance.
 */
export async function recordPayment(params: {
  accountId: string;
  amount: number;
  paidAt: string;
  note: string | null;
  applyBalance: boolean;
  clientKey: string;
}): Promise<{ transactionId: string; newBalance: number; wasDuplicate: boolean }> {
  const { data, error } = await supabase.rpc("record_payment", {
    p_account_id: params.accountId,
    p_amount: params.amount,
    p_paid_at: params.paidAt,
    p_note: params.note,
    p_apply_balance: params.applyBalance,
    p_client_key: params.clientKey,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return { transactionId: row.transaction_id, newBalance: Number(row.new_balance), wasDuplicate: !!row.was_duplicate };
}

/** A fresh read of one account's balance and ledger version, taken right before an adjustment is computed from it. */
export async function getPaymentAccountSnapshot(accountId: string): Promise<{ balance: number; ledgerVersion: number }> {
  const { data, error } = await supabase.from("payment_accounts").select("balance, ledger_version").eq("id", accountId).single();
  if (error) throw error;
  return { balance: Number(data.balance), ledgerVersion: Number(data.ledger_version) };
}

/**
 * Records a balance change as an adjustment entry (record_account_entry, kind 'adjustment'). `expectedLedgerVersion` is the version the amount was computed from:
 * the database refuses the call, atomically, if the account has changed since. `clientKey` makes a repeated submit a no-op. Returns the account's resulting balance.
 */
export async function recordAccountAdjustment(params: {
  accountId: string;
  amount: number;
  direction: "increase" | "decrease";
  reason: string;
  entryDate: string;
  expectedLedgerVersion: number;
  clientKey: string;
}): Promise<{ entryId: string; newBalance: number; wasDuplicate: boolean }> {
  const { data, error } = await supabase.rpc("record_account_entry", {
    p_account_id: params.accountId,
    p_kind: "adjustment",
    p_amount: params.amount,
    p_entry_date: params.entryDate,
    p_statement_date: null,
    p_reason: params.reason,
    p_note: null,
    p_direction: params.direction,
    p_apply_balance: null,
    p_client_key: params.clientKey,
    p_expected_ledger_version: params.expectedLedgerVersion,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return { entryId: row.entry_id, newBalance: Number(row.new_balance), wasDuplicate: !!row.was_duplicate };
}

/**
 * Records a manually entered interest charge or fee through record_account_entry (the same RPC as adjustments). Both RAISE the balance owed. `applyBalance` only matters on a
 * MANUAL account (an automatic account always applies it): null/false records the entry without balance effect. The amount is an absolute charge, not computed from a
 * balance the user loaded, so no expected ledger version is sent; `clientKey` makes a repeated submit a no-op.
 */
export async function recordInterestOrFee(params: {
  accountId: string;
  kind: "interest" | "fee";
  amount: number;
  entryDate: string;
  /** Required for interest, null for a fee. */
  statementDate: string | null;
  /** A fee's description (null for interest). */
  reason: string | null;
  /** An interest charge's note (null for a fee). */
  note: string | null;
  applyBalance: boolean | null;
  clientKey: string;
}): Promise<{ entryId: string; newBalance: number; wasDuplicate: boolean }> {
  const { data, error } = await supabase.rpc("record_account_entry", {
    p_account_id: params.accountId,
    p_kind: params.kind,
    p_amount: params.amount,
    p_entry_date: params.entryDate,
    p_statement_date: params.statementDate,
    p_reason: params.reason,
    p_note: params.note,
    p_direction: null,
    p_apply_balance: params.applyBalance,
    p_client_key: params.clientKey,
    p_expected_ledger_version: null,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return { entryId: row.entry_id, newBalance: Number(row.new_balance), wasDuplicate: !!row.was_duplicate };
}

/** What the opening-checkpoint flow needs about one account: its balance and ledger version right now, and its existing checkpoint, if any. */
export type OpeningCheckpointState = {
  balance: number;
  ledgerVersion: number;
  /** The account's latest checkpoint (the opening one, today), or null if none has been confirmed. */
  checkpoint: { balance: number; statementDate: string; ledgerVersion: number } | null;
};

/** A fresh read of one account's balance, ledger version and checkpoint (entries are readable by their owner through RLS). */
export async function getOpeningCheckpointState(accountId: string): Promise<OpeningCheckpointState> {
  const snapshot = await getPaymentAccountSnapshot(accountId);
  const { data, error } = await supabase
    .from("payment_account_entries")
    .select("balance_after, statement_date, ledger_version")
    .eq("account_id", accountId)
    .eq("kind", "checkpoint")
    .order("ledger_version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return {
    balance: snapshot.balance,
    ledgerVersion: snapshot.ledgerVersion,
    checkpoint: data ? { balance: Number(data.balance_after), statementDate: String(data.statement_date), ledgerVersion: Number(data.ledger_version) } : null,
  };
}

/**
 * Records the user's explicit opening-balance confirmation (create_opening_checkpoint). The database re-checks, under the account lock, that the confirmed balance
 * AND the expected ledger version are still current, refuses a second checkpoint, and never changes the balance. `clientKey` makes a repeated submit a no-op.
 */
export async function createOpeningCheckpoint(params: {
  accountId: string;
  confirmedBalance: number;
  expectedLedgerVersion: number;
  statementDate: string;
  note: string | null;
  clientKey: string;
}): Promise<{ entryId: string; checkpointVersion: number; balance: number; wasDuplicate: boolean }> {
  const { data, error } = await supabase.rpc("create_opening_checkpoint", {
    p_account_id: params.accountId,
    p_confirmed_balance: params.confirmedBalance,
    p_expected_ledger_version: params.expectedLedgerVersion,
    p_statement_date: params.statementDate,
    p_note: params.note,
    p_client_key: params.clientKey,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return { entryId: row.entry_id, checkpointVersion: Number(row.checkpoint_version), balance: Number(row.account_balance), wasDuplicate: !!row.was_duplicate };
}

export type ReconciliationStatus = "no_checkpoint" | "ledger_incomplete" | "tracked_mismatch" | "statement_mismatch" | "reconciled";

/** The result of reconcile_payment_account, exactly as the database reports it (nothing derived or softened here). Numbers are null when there is no checkpoint. */
export type ReconciliationResult = {
  checkpointId: string | null;
  checkpointVersion: number | null;
  checkpointBalance: number | null;
  currentLedgerVersion: number;
  calculatedBalance: number | null;
  trackedBalance: number;
  statementBalance: number | null;
  trackedDifference: number | null;
  statementDifference: number | null;
  versionGap: boolean;
  balanceWritePathOpen: boolean;
  reliable: boolean;
  status: ReconciliationStatus;
};

const RECONCILIATION_STATUSES: readonly string[] = ["no_checkpoint", "ledger_incomplete", "tracked_mismatch", "statement_mismatch", "reconciled"];
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/**
 * Runs reconcile_payment_account: READ-ONLY (it never changes a balance, an entry or a checkpoint). `statementBalance` is the balance the user reports for the account
 * NOW; the database compares it with the ledger as it stands, not with any past statement date. A status this app doesn't know is an error, never a guess.
 */
export async function reconcilePaymentAccount(accountId: string, statementBalance: number | null): Promise<ReconciliationResult> {
  const { data, error } = await supabase.rpc("reconcile_payment_account", { p_account_id: accountId, p_statement_balance: statementBalance });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !RECONCILIATION_STATUSES.includes(row.status)) throw new Error("Unrecognized reconciliation result");
  return {
    checkpointId: row.checkpoint_id ?? null,
    checkpointVersion: numOrNull(row.checkpoint_version),
    checkpointBalance: numOrNull(row.checkpoint_balance),
    currentLedgerVersion: Number(row.current_ledger_version),
    calculatedBalance: numOrNull(row.calculated_balance),
    trackedBalance: Number(row.tracked_balance),
    statementBalance: numOrNull(row.statement_balance),
    trackedDifference: numOrNull(row.tracked_difference),
    statementDifference: numOrNull(row.statement_difference),
    versionGap: row.version_gap === true,
    balanceWritePathOpen: row.balance_write_path_open === true,
    reliable: row.reliable === true,
    status: row.status as ReconciliationStatus,
  };
}

/** The kinds of ledger entry shown in History. Checkpoints are deliberately not among them: they are confirmations, never charges, and are never reversible. */
export type AccountEntryKind = "interest" | "fee" | "adjustment";

/** One interest charge, fee or balance adjustment (a payment_account_entries row). Distinct from a PaymentTransaction: same account, different table and different reversal. */
export type AccountEntry = {
  id: string;
  accountId: string;
  kind: AccountEntryKind;
  /** The magnitude of the charge or correction. */
  amount: number;
  /** The signed effect on the balance (the amount OWED): positive raises it. 0 when the entry was recorded without balance effect. */
  balanceDelta: number;
  /** False only for interest/fee recorded on a manual account without "apply to balance" (balanceDelta is then 0). */
  balanceApplied: boolean;
  /** The day the charge or correction takes effect (YYYY-MM-DD). */
  entryDate: string;
  /** The statement an interest charge belongs to (YYYY-MM-DD), if any. */
  statementDate: string | null;
  reason: string | null;
  note: string | null;
  createdAt: string;
  /** Set when the entry was reversed. The row is never deleted. */
  reversedAt: string | null;
};

/** A payment_account_entries row as PostgREST returns it (numerics may arrive as strings). */
type AccountEntryRow = {
  id: string;
  account_id: string;
  kind: AccountEntryKind;
  amount: number | string;
  balance_delta: number | string;
  balance_applied: boolean | null;
  entry_date: string;
  statement_date: string | null;
  reason: string | null;
  note: string | null;
  created_at: string;
  reversed_at: string | null;
};

function rowToAccountEntry(r: AccountEntryRow): AccountEntry {
  return {
    id: r.id,
    accountId: r.account_id,
    kind: r.kind,
    amount: Number(r.amount),
    balanceDelta: Number(r.balance_delta),
    balanceApplied: r.balance_applied ?? true,
    entryDate: String(r.entry_date),
    statementDate: r.statement_date ? String(r.statement_date) : null,
    reason: r.reason ?? null,
    note: r.note ?? null,
    createdAt: r.created_at,
    reversedAt: r.reversed_at ?? null,
  };
}

/**
 * One account's interest, fee and adjustment entries, newest first (owner-only through RLS; read-only). Checkpoints are excluded by the query itself, so they can
 * never reach the History list or its Reverse action.
 */
export async function getAccountEntries(accountId: string): Promise<AccountEntry[]> {
  const { data, error } = await supabase
    .from("payment_account_entries")
    .select("id, account_id, kind, amount, balance_delta, balance_applied, entry_date, statement_date, reason, note, created_at, reversed_at")
    .eq("account_id", accountId)
    .in("kind", ["interest", "fee", "adjustment"])
    .order("created_at", { ascending: false });
  if (error) throw error;
  return ((data ?? []) as AccountEntryRow[]).map(rowToAccountEntry);
}

/** Reverses an interest, fee or adjustment entry through reverse_account_entry ONLY (never reverse_payment). Returns the account's resulting balance. */
export async function reverseAccountEntry(entryId: string): Promise<number> {
  const { data, error } = await supabase.rpc("reverse_account_entry", { p_entry_id: entryId });
  if (error) throw error;
  return Number(data);
}

/** Reverses a payment (row kept, stamped reversed; balance restored only if it was applied). Returns the account's resulting balance. */
export async function reversePayment(transactionId: string): Promise<number> {
  const { data, error } = await supabase.rpc("reverse_payment", { p_transaction_id: transactionId });
  if (error) throw error;
  return Number(data);
}

/** One account's payment history, newest first — powers the "History" expand on the Payments tab. */
export async function getPaymentTransactions(accountId: string): Promise<PaymentTransaction[]> {
  const { data, error } = await supabase
    .from("payment_transactions")
    .select("*")
    .eq("account_id", accountId)
    .order("paid_at", { ascending: false });
  if (error) throw error;
  return ((data ?? []) as any[]).map(rowToPaymentTransaction);
}

/**
 * Confirms a payment-reminder goal: marks it completed, logs the amount to
 * payment_transactions, and subtracts it from the account's balance — all
 * atomically server-side (confirm_payment_goal_completion). Overpayment is
 * allowed to go negative (a credit), not clamped at zero, confirmed with
 * the user. Returns the account's new balance.
 */
export async function confirmPaymentGoalCompletion(goalId: string, amount: number): Promise<number> {
  const { data, error } = await supabase.rpc("confirm_payment_goal_completion", { p_goal_id: goalId, p_amount: amount });
  if (error) throw error;

  // The RPC sets status = 'completed' directly in SQL, bypassing
  // updateGoalStatus() -- so this goal, like any other completed goal, may
  // itself be the source of a reschedule chain (see cancelOrphanedReschedules
  // above). Same awaited-but-wrapped semantics as updateGoalStatus: a real
  // data-integrity cleanup, not a nicety, but a failure here can never make
  // an otherwise-successful payment confirmation look like it failed -- the
  // RPC above has already committed by this point regardless.
  try {
    await cancelOrphanedReschedules(goalId);
  } catch (e) {
    console.error("Failed to reconcile rescheduled continuations", e);
  }

  return Number(data);
}

/**
 * Checks for due payment reminders on planDateISO and silently creates a
 * goal for each one found, returning the accounts it just acted on (so the
 * caller can show a one-line "added X" notice). Meant to be called from
 * every page that loads a plan for a given date (Dashboard/Today for
 * today, Plan Tomorrow for tomorrow, the Calendar date-detail page for any
 * future date) -- there's no scheduled job behind this, so "automatic"
 * means "created the next time a page happens to check," not truly in the
 * background while the app is closed. last_reminder_due_date (set inside
 * addGoalFromPaymentReminder) is what keeps this idempotent across however
 * many of those pages the user happens to visit for the same cycle.
 */
export async function ensurePaymentReminderGoals(planDateISO: string): Promise<PaymentAccount[]> {
  const due = await getSuggestedPaymentReminders(planDateISO);
  const created: PaymentAccount[] = [];
  for (const account of due) {
    await addGoalFromPaymentReminder(account, planDateISO);
    created.push(account);
  }
  return created;
}

export async function submitPlan(planId: string, submittedHash: string | null = null) {
  const { data: goals, error: gErr } = await supabase
    .from("goals")
    .select("id")
    .eq("plan_id", planId);

  if (gErr) throw gErr;
  const count = (goals ?? []).length;
  if (count < 3)
    throw new Error("You must set at least 3 goals before submitting.");

  const { data, error } = await supabase
    .from("daily_plans")
    .update({ status: "submitted", submitted_at: new Date().toISOString(), submitted_hash: submittedHash })
    .eq("id", planId)
    .select("*")
    .single();

  if (error) throw error;
  return data as DailyPlan;
}

/** Records the exact persisted plan state the user explicitly saved. */
export async function markPlanSaved(planId: string, savedHash: string) {
  const { error } = await supabase.from("daily_plans").update({ saved_hash: savedHash }).eq("id", planId);
  if (error) throw error;
}

export async function markPlanReviewed(planId: string) {
  const { data, error } = await supabase
    .from("daily_plans")
    .update({ reviewed_at: new Date().toISOString() })
    .eq("id", planId)
    .select("*")
    .single();

  if (error) throw error;
  return data as DailyPlan;
}

/**
 * Manually dismisses a past day's "Missed" flag from its view-only page —
 * past days can never be reviewed retroactively, so this is the explicit
 * alternative to rescheduling every individual goal just to make the
 * Calendar/overdue-count stop flagging it.
 */
export async function markDayCleared(planId: string) {
  const { data, error } = await supabase
    .from("daily_plans")
    .update({ cleared_at: new Date().toISOString() })
    .eq("id", planId)
    .select("*")
    .single();

  if (error) throw error;
  return data as DailyPlan;
}

export async function addGoalNote(goalId: string, note: string) {
  const userId = await getCurrentUserId();
  const trimmed = note.trim();
  if (!trimmed) return;

  const { error } = await supabase.from("goal_notes").insert({
    user_id: userId,
    goal_id: goalId,
    note: trimmed,
    kind: "note",
  });

  if (error) throw error;
}

/** Sub-items within a goal (e.g. a grocery list under "Go to HEB"). Independent of the notes/timeline system — checking items off isn't logged there, since that would flood a goal's history with one entry per item. */
export async function getChecklistItemsForGoals(goalIds: string[]): Promise<Record<string, ChecklistItem[]>> {
  if (goalIds.length === 0) return {};

  const { data, error } = await supabase
    .from("goal_checklist_items")
    .select("*")
    .in("goal_id", goalIds)
    .order("position", { ascending: true });

  if (error) throw error;

  const map: Record<string, ChecklistItem[]> = {};
  (data ?? []).forEach((item) => {
    (map[item.goal_id] ??= []).push(item as ChecklistItem);
  });
  return map;
}

export async function addChecklistItem(goalId: string, text: string, position: number): Promise<ChecklistItem> {
  const userId = await getCurrentUserId();
  const trimmed = text.trim();

  const { data, error } = await supabase
    .from("goal_checklist_items")
    .insert({ user_id: userId, goal_id: goalId, text: trimmed, position })
    .select()
    .single();

  if (error) throw error;
  return data as ChecklistItem;
}

/** Appends several checklist items to the end of a goal's list in one insert (used by "scan a list"). */
export async function addChecklistItems(goalId: string, texts: string[]): Promise<ChecklistItem[]> {
  const cleaned = texts.map((t) => t.trim()).filter(Boolean);
  if (cleaned.length === 0) return [];
  const userId = await getCurrentUserId();

  const { data: existing, error: existingErr } = await supabase
    .from("goal_checklist_items")
    .select("position")
    .eq("goal_id", goalId)
    .order("position", { ascending: false })
    .limit(1);
  if (existingErr) throw existingErr;
  const startPos = existing && existing.length > 0 ? existing[0].position + 1 : 0;

  const { data, error } = await supabase
    .from("goal_checklist_items")
    .insert(cleaned.map((text, idx) => ({ user_id: userId, goal_id: goalId, text, position: startPos + idx })))
    .select();
  if (error) throw error;
  return (data ?? []) as ChecklistItem[];
}

export async function toggleChecklistItem(itemId: string, isChecked: boolean) {
  const { error } = await supabase
    .from("goal_checklist_items")
    .update({ is_checked: isChecked })
    .eq("id", itemId);
  if (error) throw error;
}

/** Sets pending / completed / missing. Writes both columns so it stays consistent with the DB sync trigger (status wins when both change). */
export async function setChecklistItemStatus(itemId: string, status: ChecklistItemStatus) {
  if (status !== "pending" && status !== "completed" && status !== "missing") throw new Error("Invalid checklist status");
  const { error } = await supabase
    .from("goal_checklist_items")
    .update({ status, is_checked: status === "completed" })
    .eq("id", itemId);
  if (error) throw error;
}

/** Edits ONLY the text of one checklist item (id, position, status and goal are untouched). Rejects an empty text before any request. */
export async function updateChecklistItemText(itemId: string, text: string): Promise<ChecklistItem> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("Checklist item text is required");
  const { data, error } = await supabase.from("goal_checklist_items").update({ text: trimmed }).eq("id", itemId).select().single();
  if (error) throw error;
  return data as ChecklistItem;
}

/** One row of the assignee's checklist, as the assigner sees it (read-only: no ids that could be written back, no user data). */
export type AssigneeChecklistItem = { id: string; text: string; status: ChecklistItemStatus; position: number };

/**
 * ready: the assignee's current checklist was found (items may be EMPTY -- an empty checklist).
 * unavailable: the request worked but there is nothing to show (not accepted / not yours / the assignee's Task is gone).
 */
export type AssigneeChecklistResult = { state: "ready"; items: AssigneeChecklistItem[] } | { state: "unavailable" };

/**
 * The assignee's checklist for each accepted assigned-out assignment, in ONE batched read-only RPC (get_assignee_checklist).
 * Every requested id gets an entry. A failed request THROWS (callers show "couldn't load"), which is different from
 * "unavailable" and from an empty "ready" checklist (the RPC returns one null-item row for an authorized-but-empty checklist).
 */
export async function getAssigneeChecklists(assignmentIds: string[]): Promise<Record<string, AssigneeChecklistResult>> {
  const ids = [...new Set(assignmentIds.filter(Boolean))];
  if (ids.length === 0) return {};
  const { data, error } = await supabase.rpc("get_assignee_checklist", { p_assignment_ids: ids });
  if (error) throw error;
  type Row = { assignment_id: string; item_id: string | null; text: string | null; status: string | null; position: number | null };
  const out: Record<string, AssigneeChecklistResult> = {};
  for (const id of ids) out[id] = { state: "unavailable" };
  for (const r of (data ?? []) as Row[]) {
    if (!(r.assignment_id in out)) continue; // never trust a row for an id we did not ask about
    const entry = out[r.assignment_id].state === "ready" ? (out[r.assignment_id] as { state: "ready"; items: AssigneeChecklistItem[] }) : { state: "ready" as const, items: [] as AssigneeChecklistItem[] };
    out[r.assignment_id] = entry;
    if (r.item_id === null) continue; // the empty-checklist marker row
    const status: ChecklistItemStatus = r.status === "completed" || r.status === "missing" ? r.status : "pending";
    entry.items.push({ id: r.item_id, text: r.text ?? "", status, position: r.position ?? 0 });
  }
  for (const v of Object.values(out)) if (v.state === "ready") v.items.sort((a, b) => a.position - b.position);
  return out;
}

export async function deleteChecklistItem(itemId: string) {
  const { error } = await supabase.from("goal_checklist_items").delete().eq("id", itemId);
  if (error) throw error;
}

const ATTACHMENT_BUCKET = "goal-attachments";
export const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
export const ATTACHMENT_ALLOWED_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
  "application/pdf",
];

/** A goal's optional file attachments (receipts, documents). Kept out of the notes/timeline log for the same reason checklist items are. Uploaded to a private bucket — read access always goes through a short-lived signed URL (getAttachmentUrl), never a plain public link. */
export async function getAttachmentsForGoals(goalIds: string[]): Promise<Record<string, GoalAttachment[]>> {
  if (goalIds.length === 0) return {};

  const { data, error } = await supabase
    .from("goal_attachments")
    .select("*")
    .in("goal_id", goalIds)
    .order("created_at", { ascending: true });

  if (error) throw error;

  const map: Record<string, GoalAttachment[]> = {};
  (data ?? []).forEach((row) => {
    (map[row.goal_id] ??= []).push(row as GoalAttachment);
  });
  return map;
}

export async function uploadGoalAttachment(goalId: string, file: File): Promise<GoalAttachment> {
  if (file.size > ATTACHMENT_MAX_BYTES) {
    throw new Error(`File too large — max ${Math.round(ATTACHMENT_MAX_BYTES / (1024 * 1024))}MB.`);
  }
  if (!ATTACHMENT_ALLOWED_TYPES.includes(file.type)) {
    throw new Error("Only images and PDFs are supported.");
  }

  const userId = await getCurrentUserId();
  const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
  const storagePath = `${userId}/${crypto.randomUUID()}${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .upload(storagePath, file, { contentType: file.type });
  if (uploadErr) throw uploadErr;

  const { data, error } = await supabase
    .from("goal_attachments")
    .insert({
      user_id: userId,
      goal_id: goalId,
      storage_path: storagePath,
      file_name: file.name,
      mime_type: file.type,
      size_bytes: file.size,
    })
    .select()
    .single();

  if (error) {
    // Row insert failed — clean up the object we just uploaded so it doesn't
    // become an orphaned file the user can never see or remove.
    await supabase.storage.from(ATTACHMENT_BUCKET).remove([storagePath]);
    throw error;
  }

  return data as GoalAttachment;
}

/** Short-lived (5 min) signed URL — the bucket is private, so this is the only way to view or download a file. */
export async function getAttachmentUrl(storagePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .createSignedUrl(storagePath, 60 * 5);
  if (error) throw error;
  return data.signedUrl;
}

export async function deleteGoalAttachment(attachmentId: string, storagePath: string) {
  const { error: delErr } = await supabase.from("goal_attachments").delete().eq("id", attachmentId);
  if (delErr) throw delErr;

  // Only remove the underlying file once nothing else still references it —
  // a rescheduled goal's attachment row points at the same storage object as
  // its original (see materializeReschedules), and an accepted goal
  // assignment's copy does too (see respond_to_goal_assignment), so
  // deleting one shouldn't pull the file out from under the other. A
  // plain RLS-scoped select on goal_attachments would only ever see the
  // CALLING user's own rows, which misses the assignment case entirely
  // (the other reference belongs to a different user) — this RPC checks
  // across all users instead, returning only a boolean.
  const { data: stillReferenced, error: checkErr } = await supabase.rpc("is_attachment_path_referenced", {
    p_storage_path: storagePath,
  });

  if (checkErr) return; // non-fatal — the row is gone either way; skip storage cleanup
  if (!stillReferenced) {
    // Fails silently (unchecked) if this caller doesn't own the file's
    // storage folder — e.g. the last reference to a goal-assignment's
    // copied attachment being removed by the recipient rather than the
    // original uploader. Leaves a harmless orphaned file behind rather
    // than surfacing an error for a delete that otherwise fully succeeded.
    await supabase.storage.from(ATTACHMENT_BUCKET).remove([storagePath]);
  }
}

const POST_IMAGE_BUCKET = "post-images";
export const POST_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
// PNG/JPEG/WEBP only — deliberately narrower than ATTACHMENT_ALLOWED_TYPES.
// Goal attachments are opened via window.open() and never rendered inline,
// so HEIC's spotty <img> support doesn't matter there. Post images render
// inline in other users' feeds across arbitrary browsers, so a HEIC photo
// could be posted but invisible to viewers — excluded to avoid that.
export const POST_IMAGE_ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"];

/**
 * Uploads to the private "post-images" bucket and returns the storage path
 * (not a URL — see getPostImageUrl). Does not touch the posts table; the
 * caller wires the returned path into createMotivationalPost's imagePath.
 */
export async function uploadPostImage(file: File): Promise<string> {
  if (!POST_IMAGE_ALLOWED_TYPES.includes(file.type)) {
    throw new Error("Only PNG, JPEG, or WEBP images are supported.");
  }
  if (file.size > POST_IMAGE_MAX_BYTES) {
    throw new Error(`Image too large — max ${Math.round(POST_IMAGE_MAX_BYTES / (1024 * 1024))}MB.`);
  }

  const userId = await getCurrentUserId();
  const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
  const storagePath = `${userId}/${crypto.randomUUID()}${ext}`;

  const { error } = await supabase.storage
    .from(POST_IMAGE_BUCKET)
    .upload(storagePath, file, { contentType: file.type });
  if (error) throw error;
  return storagePath;
}

/**
 * Signed URL, 1 hour — longer than getAttachmentUrl's 5 minutes (a one-off
 * click-to-open link) since this backs passive inline <img> rendering
 * during a feed-scroll session that can easily outlast 5 minutes, while
 * still expiring well within a browsing day rather than lingering
 * indefinitely like a public URL would.
 */
export async function getPostImageUrl(storagePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(POST_IMAGE_BUCKET)
    .createSignedUrl(storagePath, 60 * 60);
  if (error) throw error;
  return data.signedUrl;
}

async function deleteOrphanedPostImage(storagePath: string) {
  await supabase.storage.from(POST_IMAGE_BUCKET).remove([storagePath]);
}

const POST_VIDEO_BUCKET = "post-videos";
export const POST_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
// mp4/webm only -- unlike photos, an unplayable video renders as nothing
// at all in a viewer's feed, so format breadth matters less than every
// major browser being able to actually play what's allowed.
export const POST_VIDEO_ALLOWED_TYPES = ["video/mp4", "video/webm"];
export const POST_VIDEO_MAX_DURATION_SECONDS = 60;

// Reads a video's duration client-side (no server-side transcoding
// pipeline exists to enforce this otherwise) by loading it into an
// off-DOM <video> element just for its metadata. Resolves null rather
// than rejecting on any failure -- an unreadable duration shouldn't by
// itself block an otherwise-valid upload.
function readVideoDurationSeconds(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    try {
      const video = document.createElement("video");
      video.preload = "metadata";
      const url = URL.createObjectURL(file);
      video.onloadedmetadata = () => {
        URL.revokeObjectURL(url);
        resolve(Number.isFinite(video.duration) ? video.duration : null);
      };
      video.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      video.src = url;
    } catch {
      resolve(null);
    }
  });
}

/**
 * Uploads to the private "post-videos" bucket and returns the storage
 * path (not a URL — see getPostVideoUrl). Does not touch the posts
 * table; the caller wires the returned path into createMotivationalPost's
 * videoPath. Mirrors uploadPostImage, plus a duration check images don't
 * need.
 */
export async function uploadPostVideo(file: File): Promise<string> {
  if (!POST_VIDEO_ALLOWED_TYPES.includes(file.type)) {
    throw new Error("Only MP4 or WEBM videos are supported.");
  }
  if (file.size > POST_VIDEO_MAX_BYTES) {
    throw new Error(`Video too large — max ${Math.round(POST_VIDEO_MAX_BYTES / (1024 * 1024))}MB.`);
  }
  const duration = await readVideoDurationSeconds(file);
  if (duration !== null && duration > POST_VIDEO_MAX_DURATION_SECONDS) {
    throw new Error(`Video too long — max ${POST_VIDEO_MAX_DURATION_SECONDS}s.`);
  }

  const userId = await getCurrentUserId();
  const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
  const storagePath = `${userId}/${crypto.randomUUID()}${ext}`;

  const { error } = await supabase.storage
    .from(POST_VIDEO_BUCKET)
    .upload(storagePath, file, { contentType: file.type });
  if (error) throw error;
  return storagePath;
}

/** Signed URL, 1 hour — same reasoning as getPostImageUrl. */
export async function getPostVideoUrl(storagePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(POST_VIDEO_BUCKET)
    .createSignedUrl(storagePath, 60 * 60);
  if (error) throw error;
  return data.signedUrl;
}

async function deleteOrphanedPostVideo(storagePath: string) {
  await supabase.storage.from(POST_VIDEO_BUCKET).remove([storagePath]);
}

export type GoalEventKind = "status_change" | "priority_change" | "reviewed" | "rescheduled";

/**
 * System-generated timeline entries share the `goal_notes` table with real
 * user notes (distinguished by `kind`) rather than a separate log — that
 * table is already timestamped and already carried forward across a
 * reschedule's new goal row (see materializeReschedules above), so reusing
 * it gives every action a real, permanent moment in time for free instead
 * of deriving an approximate, unordered summary from current-state fields.
 * Never throws into the caller: a missed log entry shouldn't fail the
 * action that triggered it.
 */
async function logGoalEvent(goalId: string, kind: GoalEventKind, label: string) {
  try {
    const userId = await getCurrentUserId();
    await supabase.from("goal_notes").insert({
      user_id: userId,
      goal_id: goalId,
      note: label,
      kind,
    });
  } catch {
    // non-fatal
  }
}

const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
  attempted: "Attempted",
  postponed: "Rescheduled",
  blocked: "Blocked",
  canceled: "Canceled",
  missed: "Missed",
};

/**
 * Pure chain walk: given every materialized goal_reschedules row the
 * caller has (any order), returns `sourceGoalId`'s full descendant chain
 * (A -> B -> C -> ...) as an ordered list of ids, stopping at the first
 * id with no further materialized reschedule. Rows are sorted by
 * `materialized_at` ascending before indexing, so if a `from_goal_id`
 * somehow has more than one materialized row (not expected, but not
 * schema-enforced either), the MOST RECENT one wins -- same tie-break a
 * `order by materialized_at desc limit 1` per-hop query would give.
 * Exported standalone (no Supabase calls) so this is unit-testable
 * without mocking the network.
 */
export function walkMaterializedChain(
  rows: { from_goal_id: string; materialized_goal_id: string | null }[],
  sourceGoalId: string
): string[] {
  const nextByFromId = new Map<string, string>();
  for (const r of rows) {
    if (r.materialized_goal_id) nextByFromId.set(r.from_goal_id, r.materialized_goal_id);
  }

  const descendants: string[] = [];
  const visited = new Set<string>([sourceGoalId]); // cycle guard, defensive only
  let currentId = sourceGoalId;

  while (true) {
    const nextId = nextByFromId.get(currentId);
    if (!nextId || visited.has(nextId)) break;
    visited.add(nextId);
    descendants.push(nextId);
    currentId = nextId;
  }

  return descendants;
}

/**
 * The idempotency/safety guard: of a chain's descendants, only the ones
 * that haven't independently reached their own terminal state should ever
 * be touched -- a continuation the user already completed or canceled
 * themselves (including one a prior run of this same reconciliation
 * already canceled) represents a real decision and must survive untouched.
 * Pure and exported for the same reason as walkMaterializedChain above.
 */
export function filterUnresolvedDescendants<T extends { status: string }>(descendants: T[]): T[] {
  return descendants.filter((d) => d.status !== "completed" && d.status !== "canceled");
}

/**
 * The read-side mirror of cancelOrphanedReschedules' own write-side
 * condition: a canceled goal is an auto-canceled orphan continuation --
 * not an ordinary, independently user-canceled Task -- exactly when it's
 * the materialized target of a reschedule edge whose SOURCE has itself
 * reached a terminal state (completed or canceled). No new flag/column is
 * needed: this is the same structural signal that caused the cancellation
 * in the first place, re-derived rather than tracked separately, so it
 * stays correct even for rows canceled before this read-side check
 * existed. An ordinary canceled Task that was never anyone's materialized
 * continuation (the common case) never matches any edge here and is left
 * alone -- this never changes how user-initiated cancellation displays.
 *
 * `edges` only needs to cover reschedules whose materialized_goal_id is
 * among the candidate canceled ids the caller cares about (a cheap
 * pre-filter by the caller, not required for correctness). `sourceStatusById`
 * maps each edge's from_goal_id to its current status.
 */
export function findOrphanedContinuationIds(
  edges: { from_goal_id: string; materialized_goal_id: string | null }[],
  sourceStatusById: Map<string, string>
): Set<string> {
  const orphanIds = new Set<string>();
  for (const e of edges) {
    if (!e.materialized_goal_id) continue;
    const sourceStatus = sourceStatusById.get(e.from_goal_id);
    if (sourceStatus === "completed" || sourceStatus === "canceled") {
      orphanIds.add(e.materialized_goal_id);
    }
  }
  return orphanIds;
}

/** A conceptual Task's resolved lifecycle -- what any consumer (Dashboard's
 * Active Goals, Review Today) should actually DO with it, distinct from the
 * raw GoalStatus of whichever physical row happens to be `terminal`:
 *   - "completed" / "canceled": a real resolved outcome, taken directly
 *     from `terminal.status` (unchanged from before this type existed).
 *   - "broken": the chain's own recorded reschedule evidence (a
 *     materialized goal_reschedules edge) points at a continuation that no
 *     longer exists -- `terminal` is a STALE PREDECESSOR, not a normal
 *     current Task, and must never be read as "pending"/"rescheduled" by
 *     anything that doesn't explicitly handle this case.
 *   - "active": everything else -- a genuinely current, in-progress, or
 *     not-yet-started Task.
 */
export type ConceptualTaskLifecycle = "active" | "completed" | "canceled" | "broken";

/** One conceptual Task collapsed from a reschedule lineage (A -> B -> C).
 * `terminal` is the current/display row (status, plan_date, title, etc
 * all come from it); `chain` is every physical row root-to-terminal, kept
 * only for callers that need the full history -- display code should
 * only ever look at `terminal`. `lifecycle` is the one field every
 * consumer should actually branch display logic on (see
 * ConceptualTaskLifecycle) -- `terminal.status` alone is NOT enough once
 * "broken" exists, since a broken chain's terminal is just whatever
 * status its stale predecessor happened to be left in. */
export type ConceptualTask<T extends { id: string; status: string }> = {
  terminal: T;
  chain: T[];
  lifecycle: ConceptualTaskLifecycle;
};

/**
 * The one canonical from_goal_id -> materialized_goal_id edge map, shared
 * by collapseGoalLineages' own forward walk AND getConceptualTaskById's
 * backward walk (Phase 2C-1) -- factored out so both agree on the exact
 * same "last materialized_goal_id per from_goal_id wins" rule (same
 * "caller sorts ascending by materialized_at" convention as
 * walkMaterializedChain) rather than risking two independently-written
 * implementations silently drifting apart on malformed/branching data.
 * Pure, synchronous, no I/O; never mutates `edges`.
 */
export function buildNextByFromIdMap(
  edges: { from_goal_id: string; materialized_goal_id: string | null }[]
): Map<string, string> {
  const nextByFromId = new Map<string, string>();
  for (const e of edges) {
    if (e.materialized_goal_id) nextByFromId.set(e.from_goal_id, e.materialized_goal_id);
  }
  return nextByFromId;
}

/**
 * Pure lineage-collapse: given a flat list of Goal/Task rows that share an
 * outcome_goal_id and the materialized goal_reschedules edges connecting
 * them, groups each reschedule chain (A -> B, A -> B -> C, ...) into ONE
 * conceptual Task. A row that was never rescheduled, or whose predecessor
 * isn't among `goals`, stands alone as its own conceptual Task of one.
 *
 * This is what getGoalsByOutcomeGoalIds' callers were missing: that
 * function (like every other goals query) returns every physical row with
 * no idea that two of them are really "the same Task, after a reschedule" --
 * so Goal progress/children summaries built directly off it double-count a
 * rescheduled Task's dead original row as separate open work even after its
 * continuation is done. See collapseGoalLineages' callers below.
 *
 * `terminal` is the chain's resolved display row -- normally its last
 * reachable node, EXCEPT that any row anywhere in the chain that reached
 * Completed always wins over a later node, however far along the chain it
 * is. This matters because completing an EARLIER row auto-cancels its now-
 * orphaned later continuation (see cancelOrphanedReschedules below), and
 * that cancellation is cleanup, not an independent resolution -- it must
 * never outrank a real completion that already happened earlier in the
 * same chain. Every other consumer of `terminal` (Goal progress counts,
 * Dashboard, Review Today) inherits this automatically from this one
 * place, rather than each needing its own completed-wins special case.
 *
 * An edge only collapses two rows when BOTH ends are present in `goals` --
 * an edge pointing outside the given set (a predecessor that wasn't
 * fetched, a dangling/malformed row) is ignored rather than risking a row
 * silently vanishing from the output. A `claimed` guard likewise stops a
 * row already placed into one chain from being pulled into a second one if
 * the input ever contains a duplicate/malformed edge -- every row in
 * `goals` appears in exactly one conceptual Task's chain, never zero, never
 * two. Never mutates its input.
 *
 * `edges`' optional `materialized` flag is what makes a chain's
 * `lifecycle` resolve to "broken" rather than silently falling back to
 * the last reachable row as if it were current: materializeReschedules()
 * only ever INSERTS a `materialized: true` row carrying a real, just-
 * created `materialized_goal_id` -- it never updates one in place -- so
 * the ONLY way an already-materialized edge's `materialized_goal_id`
 * later becomes null is goals.id's own `ON DELETE SET NULL` firing
 * because that continuation was hard-deleted. A `materialized: false`
 * row (a reschedule intent recorded but not yet materialized onto its
 * target day) is explicitly NOT broken -- that's the normal, expected
 * pre-materialization state, not lost history. Deliberately does NOT
 * treat "materialized_goal_id points outside the given `goals` set" as
 * broken on its own (see the paragraph above) -- that stays a silent,
 * harmless stop, since a caller's own fetch scope (not deletion) is the
 * far more common reason for that, and getConceptualTasksByOutcomeGoalIds
 * already fetches every genuinely reachable continuation before calling
 * this, so a real deletion always surfaces via the materialized/null
 * signal instead.
 */
export function collapseGoalLineages<T extends { id: string; status: string }>(
  goals: T[],
  edges: { from_goal_id: string; materialized_goal_id: string | null; materialized?: boolean }[]
): ConceptualTask<T>[] {
  const goalById = new Map(goals.map((g) => [g.id, g]));
  const nextByFromId = buildNextByFromIdMap(edges);

  // A from_goal_id whose materialization is confirmed (materialized:
  // true) but whose target is gone (materialized_goal_id: null) -- only
  // when no OTHER edge for the same from_goal_id still has a live
  // target, so a genuinely resolvable materialization is never
  // shadowed by a stale/broken duplicate.
  const danglingFromIds = new Set<string>();
  for (const e of edges) {
    if (e.materialized === true && !e.materialized_goal_id && !nextByFromId.has(e.from_goal_id)) {
      danglingFromIds.add(e.from_goal_id);
    }
  }

  const incoming = new Set<string>();
  for (const [fromId, toId] of nextByFromId) {
    if (goalById.has(fromId) && goalById.has(toId)) incoming.add(toId);
  }

  const claimed = new Set<string>();
  const tasks: ConceptualTask<T>[] = [];

  for (const g of goals) {
    if (incoming.has(g.id) || claimed.has(g.id)) continue; // a continuation, not a chain start
    claimed.add(g.id);

    const chain: T[] = [g];
    const visited = new Set<string>([g.id]);
    let currentId = g.id;
    let brokenAt: string | null = null;
    while (true) {
      const nextId = nextByFromId.get(currentId);
      if (nextId && goalById.has(nextId) && !visited.has(nextId) && !claimed.has(nextId)) {
        visited.add(nextId);
        claimed.add(nextId);
        chain.push(goalById.get(nextId)!);
        currentId = nextId;
        continue;
      }
      if (!nextId && danglingFromIds.has(currentId)) brokenAt = currentId;
      break;
    }

    const completedRow = chain.find((row) => row.status === "completed");
    const resolved = completedRow ?? chain[chain.length - 1];
    // Completed always wins, even over a break further down the SAME
    // chain -- matches the existing "completing an earlier row" rule
    // above; a real resolution is never downgraded to "broken" just
    // because something later in its own (now-irrelevant) continuation
    // lineage went missing.
    const lifecycle: ConceptualTaskLifecycle = completedRow
      ? "completed"
      : brokenAt !== null
      ? "broken"
      : resolved.status === "canceled"
      ? "canceled"
      : "active";
    tasks.push({ terminal: resolved, chain, lifecycle });
  }

  return tasks;
}

/**
 * Pure ownership resolution for getConceptualTasksByOutcomeGoalIds: given
 * the Tasks that DIRECTLY and authoritatively belong to a Goal (`roots` --
 * their own outcome_goal_id matched the query) and every materialized
 * reschedule edge the caller has, walks each root's lineage forward and
 * returns a Map of every reachable id (roots + however many hops of
 * continuations) to the Goal it belongs to.
 *
 * This exists because a continuation's OWN outcome_goal_id is only a
 * one-time snapshot taken by materializeReschedules at the moment it was
 * created, from whatever its source's outcome_goal_id was AT THAT INSTANT
 * -- it is never kept in sync afterward. If the source gets linked to (or
 * unlinked from) a Goal later, every continuation materialized before
 * that point is left with a stale or null value forever, with nothing to
 * fetch/collapse it back into its Goal's Task set via that field alone.
 * Ownership here is always inherited from the root, never read off a
 * descendant's own (possibly stale/conflicting) field.
 *
 * Deterministic on conflict: a root's own membership is set first and is
 * never overridden by inherited ownership (its direct, authoritative
 * match always wins over anything a lineage walk might claim about the
 * same id); among descendants, whichever root's walk reaches a shared id
 * first (in `roots` order) wins.
 */
export function resolveLineageOwners(
  roots: { id: string; outcome_goal_id: string }[],
  edges: { from_goal_id: string; materialized_goal_id: string | null }[]
): Map<string, string> {
  const nextByFromId = new Map<string, string>();
  for (const e of edges) {
    if (e.materialized_goal_id) nextByFromId.set(e.from_goal_id, e.materialized_goal_id);
  }

  const ownerById = new Map<string, string>();
  for (const root of roots) {
    ownerById.set(root.id, root.outcome_goal_id);
  }

  for (const root of roots) {
    const visited = new Set<string>([root.id]);
    let currentId = root.id;
    while (true) {
      const nextId = nextByFromId.get(currentId);
      if (!nextId || visited.has(nextId)) break;
      visited.add(nextId);
      if (!ownerById.has(nextId)) ownerById.set(nextId, root.outcome_goal_id);
      currentId = nextId;
    }
  }

  return ownerById;
}

/**
 * Cancels every still-unresolved materialized continuation of
 * `sourceGoalId`, walking the goal_reschedules lineage forward through
 * however many hops exist (A -> B -> C -> ...). A Task that was rescheduled
 * forward and is LATER resolved (completed/canceled) at its original,
 * already-postponed row would otherwise leave its future continuation(s)
 * sitting on their target date(s) as live, actionable duplicates forever --
 * nothing else in the app ever revisits that lineage once materialized.
 *
 * Cancels rather than deletes: a continuation stays visible/inspectable
 * (with its own "Automatically canceled" timeline entry, same logGoalEvent
 * mechanism every other status change already uses) instead of silently
 * vanishing, and canceling is a plain status UPDATE -- no FK/cascade
 * surface to reason about, unlike delete. This never writes to
 * goal_reschedules itself, so the from_goal_id/materialized_goal_id/
 * materialized_at/snapshot_* audit trail is completely untouched.
 *
 * Two queries total regardless of chain length (fetch every materialized
 * reschedule once, walk it in memory, then fetch+filter descendant
 * statuses once) rather than one round trip per hop. Standalone
 * continuations (outcome_goal_id null) are handled identically to
 * Goal-linked ones -- the walk never looks at outcome_goal_id at all.
 */
async function cancelOrphanedReschedules(sourceGoalId: string) {
  const { data: rows, error: lineageErr } = await supabase
    .from("goal_reschedules")
    .select("from_goal_id, materialized_goal_id, materialized_at")
    .eq("materialized", true)
    .not("materialized_goal_id", "is", null)
    .order("materialized_at", { ascending: true });
  if (lineageErr) throw lineageErr;

  const descendantIds = walkMaterializedChain(rows ?? [], sourceGoalId);
  if (descendantIds.length === 0) return;

  const { data: descendantRows, error: statusErr } = await supabase
    .from("goals")
    .select("id, status")
    .in("id", descendantIds);
  if (statusErr) throw statusErr;

  const stillUnresolved = filterUnresolvedDescendants(descendantRows ?? []);

  for (const d of stillUnresolved) {
    const { error: cancelErr } = await supabase
      .from("goals")
      .update({ status: "canceled" })
      .eq("id", d.id);
    if (cancelErr) throw cancelErr;
    // Not awaited -- see updateGoalStatus's own comment on logGoalEvent.
    logGoalEvent(
      d.id,
      "status_change",
      "Automatically canceled — the rescheduled Task it continues was resolved"
    );
  }
}

export async function updateGoalStatus(goalId: string, status: GoalStatus) {
  const { error } = await supabase.from("goals").update({ status }).eq("id", goalId);
  if (error) throw error;
  // Not awaited: logGoalEvent already swallows its own errors (best-effort
  // timeline entry), so there's no correctness reason for the caller to
  // sit through a second sequential round-trip just to log it. This alone
  // roughly halves the latency of every goal action across the app.
  logGoalEvent(goalId, "status_change", `Status changed to ${GOAL_STATUS_LABELS[status] ?? status}`);

  // A Task resolved to Completed or Canceled may itself be the SOURCE of a
  // reschedule chain -- see cancelOrphanedReschedules above. Awaited
  // (unlike logGoalEvent's pure timeline entry) because this is a real data-
  // integrity cleanup, not a nicety -- but wrapped so a failure here can
  // never make an otherwise-successful status change look like it failed;
  // the primary update above has already committed by this point regardless.
  if (status === "completed" || status === "canceled") {
    try {
      await cancelOrphanedReschedules(goalId);
    } catch (e) {
      console.error("Failed to reconcile rescheduled continuations", e);
    }
  }
}

/** What the owner chose when resolving a broken conceptual Task (see
 * ConceptualTaskLifecycle's "broken" case) -- "removed" un-links it from
 * its Goal rather than deleting/completing/canceling the row itself. */
export type BrokenGoalResolution = "completed" | "canceled" | "removed";

/**
 * Owner-initiated resolution for a conceptual Task whose lineage is
 * broken -- its recorded reschedule evidence points at a continuation
 * that's been hard-deleted, so there's no live row left that can
 * honestly represent "what actually happened" to it. This NEVER
 * recreates the deleted row, backdates anything, or guesses at an
 * outcome (e.g. assuming a missing assignee's work was done) -- it only
 * lets the owner record their own explicit decision, dated to right
 * now, against the chain's own TERMINAL row (the last one still
 * actually present in the database -- never fabricated).
 *
 * "completed"/"canceled" reuse updateGoalStatus() exactly -- same
 * timeline logging, same reschedule-reconciliation side effect (a no-op
 * here, since a broken chain by definition has no further live
 * continuation left to reconcile).
 *
 * "removed" sets outcome_goal_id to null -- the SAME "make standalone"
 * mechanic Plan Tomorrow's own Link-to-Goal picker already uses to
 * unlink a Task from its Goal (see tomorrow/page.tsx's "No Goal" picker
 * option), not a new unlink concept. The row itself is never deleted;
 * it just stops being counted toward this Goal's progress, same as any
 * other standalone Task.
 */
export async function resolveBrokenGoal(goalId: string, resolution: BrokenGoalResolution) {
  if (resolution === "removed") {
    const { error } = await supabase.from("goals").update({ outcome_goal_id: null }).eq("id", goalId);
    if (error) throw error;
    // Not awaited — see updateGoalStatus's own comment on logGoalEvent.
    logGoalEvent(
      goalId,
      "status_change",
      "Removed from Goal — its reschedule continuation is no longer available"
    );
    return;
  }
  await updateGoalStatus(goalId, resolution);
}

// Pure, synchronous -- factored out of updateGoalTitle below purely so
// the validation itself is testable without mocking Supabase (same
// testability-driven extraction as toOutcomeGoal/findChainRootId
// elsewhere in this file). Throws rather than silently saving an empty
// title.
export function normalizeGoalTitle(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) throw new Error("Title cannot be empty.");
  return trimmed;
}

/**
 * Updates ONLY a goal's title -- a narrow counterpart to
 * updateGoalPriority/updateGoalLink below, deliberately NOT upsertGoals:
 * upsertGoals' update branch writes every column on the row (including
 * outcome_goal_id, which it defaults to null when a caller doesn't
 * re-supply it), so reusing it for a single-field rename risks silently
 * unlinking the Task from its Goal. This touches only `title`, nothing
 * else on the row.
 */
export async function updateGoalTitle(goalId: string, title: string): Promise<void> {
  const trimmed = normalizeGoalTitle(title);
  const { error } = await supabase.from("goals").update({ title: trimmed }).eq("id", goalId);
  if (error) throw error;
}

/** Updates a goal's priority and logs it as a timestamped timeline event (see logGoalEvent). */
export async function updateGoalPriority(goalId: string, planId: string, priority: number) {
  const { error } = await supabase.from("goals").update({ priority }).eq("id", goalId);
  if (error) throw error;
  if (priority === 1) {
    await enforceSingleP1(planId, goalId);
  }
  // Not awaited — see updateGoalStatus.
  logGoalEvent(goalId, "priority_change", `Priority changed to P${priority}`);
}

/**
 * Demotes every other priority-1 goal in the plan to priority 2, so at most
 * one goal in a plan is ever P1.
 */
export async function enforceSingleP1(planId: string, keepGoalId: string) {
  const { error } = await supabase
    .from("goals")
    .update({ priority: 2 })
    .eq("plan_id", planId)
    .eq("priority", 1)
    .neq("id", keepGoalId);
  if (error) throw error;
}

/** Sets or clears a goal's attached link — used on Today, where fields are
 * updated one at a time rather than through the draft-array upsert flow
 * Plan Tomorrow and the date detail page use. */
export async function updateGoalLink(goalId: string, linkUrl: string | null) {
  const { error } = await supabase.from("goals").update({ link_url: linkUrl }).eq("id", goalId);
  if (error) throw error;
}

export async function markGoalReviewed(goalId: string) {
  const { error } = await supabase
    .from("goals")
    .update({ reviewed_at: new Date().toISOString() })
    .eq("id", goalId);
  if (error) throw error;
  // Not awaited — see updateGoalStatus.
  logGoalEvent(goalId, "reviewed", "Marked as reviewed");
}

export async function unmarkGoalReviewed(goalId: string) {
  const { error } = await supabase
    .from("goals")
    .update({ reviewed_at: null })
    .eq("id", goalId);
  if (error) throw error;
}

/**
 * ✅ Phase 1 points: awareness
 */
export async function awardAwarenessPoints(planId: string, points = 5) {
  await getOrCreateProfile();
  const { data, error } = await supabase.rpc("award_awareness_points", {
    p_plan_id: planId,
    p_points: points,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row as { success: boolean; points: number };
}

/**
 * ✅ Phase 2 points: closure (sets daily_plans.reviewed_at)
 */
export async function awardClosurePoints(planId: string, points = 5) {
  await getOrCreateProfile();
  const { data, error } = await supabase.rpc("award_closure_points", {
    p_plan_id: planId,
    p_points: points,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row as { success: boolean; points: number };
}

/**
 * ✅ Planning bonus: awarded once when a plan is actually submitted (not
 * just drafted). Lives on the plan being submitted, same as the other two.
 */
export async function awardPlanningPoints(planId: string, points = 5) {
  await getOrCreateProfile();
  const { data, error } = await supabase.rpc("award_planning_points", {
    p_plan_id: planId,
    p_points: points,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row as { success: boolean; points: number };
}

export async function getPoints() {
  const p = await getOrCreateProfile();
  return p.points ?? 0;
}

export type PointsHistoryEntry = {
  planDate: string;
  awarenessAwarded: boolean;
  awarenessPoints: number;
  closureAwarded: boolean;
  closurePoints: number;
  planningAwarded: boolean;
  planningPoints: number;
  reviewedAt: string | null;
};

/**
 * Recent days that earned at least one points bonus (awareness, closure,
 * and/or planning), newest first. The per-day amounts already live on
 * daily_plans — they're just never read back anywhere else in the app.
 */
export async function getPointsHistory(limit = 30): Promise<PointsHistoryEntry[]> {
  const userId = await getCurrentUserId();

  const { data, error } = await supabase
    .from("daily_plans")
    .select(
      "plan_date, awareness_awarded, awareness_points, closure_awarded, closure_points, planning_awarded, planning_points, reviewed_at"
    )
    .eq("user_id", userId)
    .or("awareness_awarded.eq.true,closure_awarded.eq.true,planning_awarded.eq.true")
    .order("plan_date", { ascending: false })
    .limit(limit);

  if (error) throw error;

  return (data ?? []).map((row) => ({
    planDate: row.plan_date as string,
    awarenessAwarded: !!row.awareness_awarded,
    awarenessPoints: row.awareness_points ?? 0,
    closureAwarded: !!row.closure_awarded,
    closurePoints: row.closure_points ?? 0,
    planningAwarded: !!row.planning_awarded,
    planningPoints: row.planning_points ?? 0,
    reviewedAt: row.reviewed_at as string | null,
  }));
}

export type DayActivity = {
  date: string; // YYYY-MM-DD
  hasPlan: boolean;
  checkedIn: boolean; // day was reviewed/closed
  goalsTotal: number;
  goalsCompleted: number;
};

/**
 * Every day in [startISO, endISO] (inclusive), including days with no plan
 * at all — a "missed" day is just as meaningful as a "checked in" one here.
 */
export async function getDailyActivity(startISO: string, endISO: string): Promise<DayActivity[]> {
  const userId = await getCurrentUserId();

  const { data: plans, error: plansErr } = await supabase
    .from("daily_plans")
    .select("id, plan_date, reviewed_at")
    .eq("user_id", userId)
    .gte("plan_date", startISO)
    .lte("plan_date", endISO);

  if (plansErr) throw plansErr;

  const planIds = (plans ?? []).map((p) => p.id);
  const goalsByPlan: Record<string, { total: number; completed: number }> = {};

  if (planIds.length > 0) {
    const { data: goals, error: goalsErr } = await supabase
      .from("goals")
      .select("plan_id, status")
      .in("plan_id", planIds);

    if (goalsErr) throw goalsErr;

    (goals ?? []).forEach((g) => {
      const entry = goalsByPlan[g.plan_id] ?? { total: 0, completed: 0 };
      entry.total += 1;
      if (g.status === "completed") entry.completed += 1;
      goalsByPlan[g.plan_id] = entry;
    });
  }

  const byDate: Record<string, DayActivity> = {};
  (plans ?? []).forEach((p) => {
    const g = goalsByPlan[p.id] ?? { total: 0, completed: 0 };
    byDate[p.plan_date] = {
      date: p.plan_date,
      hasPlan: true,
      checkedIn: !!p.reviewed_at,
      goalsTotal: g.total,
      goalsCompleted: g.completed,
    };
  });

  const result: DayActivity[] = [];
  let cursor = new Date(`${startISO}T00:00:00`);
  const end = new Date(`${endISO}T00:00:00`);
  while (cursor <= end) {
    const iso = toISODate(cursor);
    result.push(
      byDate[iso] ?? { date: iso, hasPlan: false, checkedIn: false, goalsTotal: 0, goalsCompleted: 0 }
    );
    cursor = addDays(cursor, 1);
  }

  return result;
}

/**
 * Pure: longest run of calendar-consecutive dates in a list of YYYY-MM-DD
 * strings (order/duplicates don't matter — sorted and deduped internally).
 * Unlike computeStreak (current streak, walking back from today), this
 * scans the whole list for the longest run ever, so a broken streak doesn't
 * erase a past achievement.
 */
export function computeLongestStreak(datesISO: string[]): number {
  if (datesISO.length === 0) return 0;

  const sorted = [...new Set(datesISO)].sort();
  let longest = 1;
  let current = 1;

  for (let i = 1; i < sorted.length; i++) {
    const prev = new Date(`${sorted[i - 1]}T00:00:00`);
    const cur = new Date(`${sorted[i]}T00:00:00`);
    const diffDays = Math.round((cur.getTime() - prev.getTime()) / 86400000);

    current = diffDays === 1 ? current + 1 : 1;
    longest = Math.max(longest, current);
  }

  return longest;
}

export type LifetimeStats = {
  longestStreak: number;
  totalDaysClosed: number;
  totalGoalsCompleted: number;
  maxGoalsCompletedInDay: number;
  totalReferrals: number;
  reschedulesCompleted: number;
  trackedGoalsCompleted: number;
  totalGoalsSubmitted: number;
};

/**
 * Feeds the Achievements list (src/lib/achievements.ts) — history-wide
 * totals, not scoped to any date window.
 */
export async function getLifetimeStats(): Promise<LifetimeStats> {
  const userId = await getCurrentUserId();
  const todayISO = toISODate(new Date());

  // The seven queries below don't depend on each other's results, so they
  // run as one batch instead of seven sequential round-trips.
  const [
    { count: totalReferrals, error: referralsError },
    { data: plans, error: plansError },
    { count, error: goalsError },
    { data: reschedRows, error: reschedError },
    { data: notedRows, error: notesError },
    { count: totalGoalsSubmitted, error: submittedError },
    coveredDates,
  ] = await Promise.all([
    supabase
      .from("referrals")
      .select("id", { count: "exact", head: true })
      .eq("referrer_id", userId)
      .eq("awarded", true),
    supabase.from("daily_plans").select("id, plan_date, reviewed_at").eq("user_id", userId),
    supabase
      .from("goals")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "completed"),
    // Goals that started as a reschedule of an older goal, and ended up
    // completed anyway — following through after pushing something back.
    supabase
      .from("goal_reschedules")
      .select("materialized_goal_id")
      .eq("user_id", userId)
      .not("materialized_goal_id", "is", null),
    // Goals that were actively tracked with at least one note, and ended up
    // completed — closing the loop on something you were following up on.
    supabase.from("goal_notes").select("goal_id").eq("user_id", userId),
    supabase.from("goals").select("id", { count: "exact", head: true }).eq("user_id", userId),
    // Bounded to today, unlike this function's own unbounded daily_plans
    // query -- a streak pass can now cover a FUTURE day in advance (see
    // use_streak_pass), and that day must not count toward longestStreak
    // (computeLongestStreak below) until it's actually arrived, or the
    // record would read as already-achieved before it's happened.
    getStreakPassCoveredDates("0001-01-01", todayISO),
  ]);
  if (referralsError) throw referralsError;
  if (plansError) throw plansError;
  if (goalsError) throw goalsError;
  if (reschedError) throw reschedError;
  if (notesError) throw notesError;
  if (submittedError) throw submittedError;

  const reviewedDates = (plans ?? [])
    .filter((p) => !!p.reviewed_at)
    .map((p) => p.plan_date as string);
  // Streak-pass-covered days count toward the longest-streak *record* (the
  // whole point of a pass is to protect streak continuity) but must never
  // inflate totalDaysClosed, which stays keyed to reviewedDates alone —
  // a covered day was never actually reviewed.
  const streakDates = [...new Set([...reviewedDates, ...coveredDates])];
  const planIds = (plans ?? []).map((p) => p.id);
  const materializedGoalIds = [
    ...new Set((reschedRows ?? []).map((r) => r.materialized_goal_id).filter(Boolean)),
  ];
  const notedGoalIds = [...new Set((notedRows ?? []).map((n) => n.goal_id))];

  async function maxCompletedInAnyPlan(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const { data, error } = await supabase
      .from("goals")
      .select("plan_id, status")
      .in("plan_id", ids)
      .eq("status", "completed");
    if (error) throw error;
    const perPlanCount: Record<string, number> = {};
    (data ?? []).forEach((g) => {
      perPlanCount[g.plan_id] = (perPlanCount[g.plan_id] ?? 0) + 1;
    });
    return Math.max(0, ...Object.values(perPlanCount));
  }

  async function completedCountAmong(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const { count: n, error } = await supabase
      .from("goals")
      .select("id", { count: "exact", head: true })
      .in("id", ids)
      .eq("status", "completed");
    if (error) throw error;
    return n ?? 0;
  }

  // These three depend on ids resolved above, but not on each other.
  const [maxGoalsCompletedInDay, reschedulesCompleted, trackedGoalsCompleted] = await Promise.all([
    maxCompletedInAnyPlan(planIds),
    completedCountAmong(materializedGoalIds),
    completedCountAmong(notedGoalIds),
  ]);

  return {
    longestStreak: computeLongestStreak(streakDates),
    totalDaysClosed: reviewedDates.length,
    totalGoalsCompleted: count ?? 0,
    maxGoalsCompletedInDay,
    totalReferrals: totalReferrals ?? 0,
    reschedulesCompleted,
    trackedGoalsCompleted,
    totalGoalsSubmitted: totalGoalsSubmitted ?? 0,
  };
}

export type ConceptualPriorityBreakdown = {
  priority: 1 | 2 | 3 | 4 | 5;
  total: number;
  completed: number;
  canceled: number;
  // completed / (completed + canceled) for this priority alone -- null
  // when that denominator is 0 (every Task at this priority is still
  // active/broken, so there's nothing resolved yet to rate). Same formula
  // as ConceptualTaskAnalytics.completionRate, see that field's own
  // comment for why.
  completionRate: number | null;
};

export type ConceptualTaskAnalytics = {
  totalConceptualTasks: number;
  completedConceptualTasks: number;
  canceledConceptualTasks: number;
  // Still open/in-progress/not-yet-started/postponed-with-no-materialized-
  // continuation-yet -- anything collapseGoalLineages' own lifecycle
  // resolution didn't resolve to completed/canceled/broken. Deliberately
  // excluded from completionRate's denominator (see that field) so a
  // user with legitimate future/unstarted work isn't penalized for it.
  activeConceptualTasks: number;
  // A chain whose own recorded reschedule evidence points at a
  // continuation that no longer exists (collapseGoalLineages' "broken"
  // lifecycle -- see its doc comment). This is account/data state, not a
  // record of the user failing to follow through, so it's kept out of
  // completionRate's denominator too and must stay visible as its own
  // number rather than silently folding into "active" or disappearing.
  brokenConceptualTasks: number;
  // completed / (completed + canceled) -- the "eligible resolved" Tasks.
  // active is excluded because it hasn't been resolved one way or the
  // other yet (an open/future Task isn't a failure); broken is excluded
  // because it reflects missing/inconsistent lineage data, not something
  // the user did. Whether a *canceled* Task should count against this
  // rate at all is a product judgment call with no existing precedent
  // elsewhere in the app (see the Phase A report) -- this picks "yes,
  // it's a resolved outcome the user chose" as the default; null when
  // completed+canceled is 0 (nothing resolved yet to rate).
  completionRate: number | null;
  // One entry per priority (1-5) that has at least one conceptual Task.
  // A Task whose terminal row has no priority (null/undefined, or
  // outside 1-5) is still counted in every total above but excluded from
  // this breakdown -- there's no bucket for it to belong to.
  byPriority: ConceptualPriorityBreakdown[];
};

/**
 * Pure aggregation core for getConceptualTaskAnalytics -- reuses
 * collapseGoalLineages for the actual lineage walk/collapse (never
 * reimplements chain-following here) and only counts lifecycles/
 * priorities on top of what it returns. Never mutates its input.
 *
 * Lifetime-only by design, with no window/date params: a conceptual
 * Task's `terminal` row carries whichever plan_date its LAST
 * continuation happened to land on, not when the underlying work
 * actually started or was truly finished (there is no real completion
 * timestamp anywhere in the schema -- reviewed_at is day-closure, not
 * task completion). Bucketing conceptual Tasks into week/month windows
 * from that field would misattribute history rather than report it, so
 * this intentionally doesn't attempt it yet.
 */
export function computeConceptualTaskAnalytics<
  T extends { id: string; status: string; priority?: number | null }
>(
  goals: T[],
  edges: { from_goal_id: string; materialized_goal_id: string | null; materialized?: boolean }[]
): ConceptualTaskAnalytics {
  const tasks = collapseGoalLineages(goals, edges);

  let completed = 0;
  let canceled = 0;
  let active = 0;
  let broken = 0;
  const byPriorityMap = new Map<number, { total: number; completed: number; canceled: number }>();

  for (const task of tasks) {
    if (task.lifecycle === "completed") completed += 1;
    else if (task.lifecycle === "canceled") canceled += 1;
    else if (task.lifecycle === "broken") broken += 1;
    else active += 1;

    const priority = task.terminal.priority;
    if (priority === 1 || priority === 2 || priority === 3 || priority === 4 || priority === 5) {
      const entry = byPriorityMap.get(priority) ?? { total: 0, completed: 0, canceled: 0 };
      entry.total += 1;
      if (task.lifecycle === "completed") entry.completed += 1;
      if (task.lifecycle === "canceled") entry.canceled += 1;
      byPriorityMap.set(priority, entry);
    }
  }

  const byPriority: ConceptualPriorityBreakdown[] = ([1, 2, 3, 4, 5] as const)
    .filter((p) => byPriorityMap.has(p))
    .map((p) => {
      const entry = byPriorityMap.get(p)!;
      const denom = entry.completed + entry.canceled;
      return {
        priority: p,
        total: entry.total,
        completed: entry.completed,
        canceled: entry.canceled,
        completionRate: denom === 0 ? null : entry.completed / denom,
      };
    });

  const overallDenom = completed + canceled;

  return {
    totalConceptualTasks: tasks.length,
    completedConceptualTasks: completed,
    canceledConceptualTasks: canceled,
    activeConceptualTasks: active,
    brokenConceptualTasks: broken,
    completionRate: overallDenom === 0 ? null : completed / overallDenom,
    byPriority,
  };
}

/**
 * Account-wide lineage-aware Task analytics -- the reliable foundation
 * for the future Progress & Insights page's "how many actual pieces of
 * work did I follow through on" metrics, as distinct from getDailyActivity's
 * per-day board snapshots (which stay raw-row-counted on purpose -- see
 * that function's own doc comment; this one is NOT a replacement for it).
 *
 * Fetches every goals row the user has (no outcome_goal_id/plan_id scope)
 * plus every materialized reschedule edge in the account -- same broad,
 * RLS-scoped edge query cancelOrphanedReschedules/
 * getConceptualTasksByOutcomeGoalIds already use. Unlike those two, no
 * ownership-resolution step is needed: every physical row the user owns
 * is already in scope, so every edge's both ends are guaranteed present
 * and collapseGoalLineages can collapse the whole account in one pass.
 */
export async function getConceptualTaskAnalytics(): Promise<ConceptualTaskAnalytics> {
  const userId = await getCurrentUserId();

  const [
    { data: goalRows, error: goalsErr },
    { data: edgeRows, error: edgeErr },
  ] = await Promise.all([
    supabase.from("goals").select("id, status, priority").eq("user_id", userId),
    supabase
      .from("goal_reschedules")
      .select("from_goal_id, materialized_goal_id, materialized")
      .eq("materialized", true),
  ]);
  if (goalsErr) throw goalsErr;
  if (edgeErr) throw edgeErr;

  return computeConceptualTaskAnalytics(goalRows ?? [], edgeRows ?? []);
}

export type ArchivedGoal = Goal & { plan_date: string | null };

/**
 * Backs the "Goals completed" / "Goals submitted" drill-down on Data &
 * Metrics — "submitted" matches totalGoalsSubmitted's definition above
 * (every goal row ever created for this user, not filtered by whether its
 * plan was ever actually submitted), so the list count always matches the
 * tile it was opened from. Newest first, capped at `limit` since a
 * long-running account could otherwise return an unbounded number of rows.
 */
export async function getGoalsByFilter(
  filter: "completed" | "submitted",
  limit = 200
): Promise<ArchivedGoal[]> {
  const userId = await getCurrentUserId();

  let query = supabase
    .from("goals")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (filter === "completed") {
    query = query.eq("status", "completed");
  }

  const { data: goalRows, error } = await query;
  if (error) throw error;

  const rows = goalRows ?? [];
  const planIds = [...new Set(rows.map((g) => g.plan_id).filter(Boolean))];

  const planDateById: Record<string, string> = {};
  if (planIds.length > 0) {
    const { data: plans, error: plansErr } = await supabase
      .from("daily_plans")
      .select("id, plan_date")
      .in("id", planIds);
    if (plansErr) throw plansErr;
    (plans ?? []).forEach((p) => {
      planDateById[p.id] = p.plan_date;
    });
  }

  return rows.map((g) => ({ ...g, plan_date: planDateById[g.plan_id] ?? null })) as ArchivedGoal[];
}

/**
 * Every Task (goals row) linked to any of the given Outcome Goals, across
 * every day -- not just the caller's current plan. Backs Review Today's
 * Major Goal cards, which need to represent a Goal's full ongoing
 * progress (completed/total, reviewed count) rather than only whatever
 * happens to be loaded for today's review. Same goals+daily_plans
 * plan_date join as getGoalsByFilter above -- reuses ArchivedGoal rather
 * than introducing a new shape.
 */
export async function getGoalsByOutcomeGoalIds(outcomeGoalIds: string[]): Promise<ArchivedGoal[]> {
  if (outcomeGoalIds.length === 0) return [];
  const userId = await getCurrentUserId();

  const { data: goalRows, error } = await supabase
    .from("goals")
    .select("*")
    .eq("user_id", userId)
    .in("outcome_goal_id", outcomeGoalIds)
    .order("created_at", { ascending: false });
  if (error) throw error;

  const rows = goalRows ?? [];
  const planIds = [...new Set(rows.map((g) => g.plan_id).filter(Boolean))];

  const planDateById: Record<string, string> = {};
  if (planIds.length > 0) {
    const { data: plans, error: plansErr } = await supabase
      .from("daily_plans")
      .select("id, plan_date")
      .in("id", planIds);
    if (plansErr) throw plansErr;
    (plans ?? []).forEach((p) => {
      planDateById[p.id] = p.plan_date;
    });
  }

  return rows.map((g) => ({ ...g, plan_date: planDateById[g.plan_id] ?? null })) as ArchivedGoal[];
}

/**
 * Same Tasks as getGoalsByOutcomeGoalIds, PLUS every materialized
 * reschedule continuation reachable from them (however many hops),
 * collapsed into conceptual Tasks via collapseGoalLineages -- the
 * canonical read model for any Goal progress/children display (Dashboard's
 * Active Goals, Review Today's Major Goal cards).
 *
 * getGoalsByOutcomeGoalIds alone misses a continuation whose own
 * outcome_goal_id is null or stale (see resolveLineageOwners above) --
 * such a row would otherwise never be fetched at all, so
 * collapseGoalLineages would never even get the chance to collapse it
 * with its source, and the source would wrongly look like its own
 * unfinished, standalone Task forever. This fetches every materialized
 * edge in the account (same intentionally broad query cancelOrphanedReschedules
 * already uses, relying on RLS rather than a from_goal_id scope -- we don't
 * know every reachable id in advance), walks forward from the directly-
 * matched roots to find every reachable continuation NOT already fetched,
 * fetches those by id, then hands collapseGoalLineages the complete
 * physical-row set with each row's outcome_goal_id normalized to its
 * resolved lineage owner (an in-memory correction only -- never written
 * back to the database, so historical rows stay exactly as they are).
 */
export async function getConceptualTasksByOutcomeGoalIds(
  outcomeGoalIds: string[]
): Promise<ConceptualTask<ArchivedGoal>[]> {
  const rootGoals = await getGoalsByOutcomeGoalIds(outcomeGoalIds);
  if (rootGoals.length === 0) return [];

  const { data: edgeRows, error: edgeErr } = await supabase
    .from("goal_reschedules")
    .select("from_goal_id, materialized_goal_id, materialized")
    .eq("materialized", true);
  if (edgeErr) throw edgeErr;
  const edges = edgeRows ?? [];

  const roots = rootGoals
    .filter((g) => !!g.outcome_goal_id)
    .map((g) => ({ id: g.id, outcome_goal_id: g.outcome_goal_id as string }));
  const ownerById = resolveLineageOwners(roots, edges);

  const rootById = new Map(rootGoals.map((g) => [g.id, g]));
  const missingIds = Array.from(ownerById.keys()).filter((id) => !rootById.has(id));

  let continuations: ArchivedGoal[] = [];
  if (missingIds.length > 0) {
    const { data: contRows, error: contErr } = await supabase.from("goals").select("*").in("id", missingIds);
    if (contErr) throw contErr;

    const rows = contRows ?? [];
    const planIds = [...new Set(rows.map((g) => g.plan_id).filter(Boolean))];
    const planDateById: Record<string, string> = {};
    if (planIds.length > 0) {
      const { data: plans, error: plansErr } = await supabase
        .from("daily_plans")
        .select("id, plan_date")
        .in("id", planIds);
      if (plansErr) throw plansErr;
      (plans ?? []).forEach((p) => {
        planDateById[p.id] = p.plan_date;
      });
    }
    continuations = rows.map((g) => ({ ...g, plan_date: planDateById[g.plan_id] ?? null })) as ArchivedGoal[];
  }

  const normalized: ArchivedGoal[] = [...rootGoals, ...continuations].map((g) => {
    const owner = ownerById.get(g.id);
    return owner && owner !== g.outcome_goal_id ? { ...g, outcome_goal_id: owner } : g;
  });

  return collapseGoalLineages(normalized, edges);
}

/**
 * Goal Engine Phase 2C-1: the reverse of buildNextByFromIdMap's own map --
 * "which from_goal_id produced this id", so a reschedule lineage can be
 * walked BACKWARD from any physical row to find its chain's root. Nothing
 * before this walked a lineage backward; every existing helper
 * (collapseGoalLineages, resolveLineageOwners) only ever starts from an
 * already-known root and walks forward.
 *
 * Built by inverting nextByFromId (not the raw edges) so it inherits the
 * exact same "last materialized_goal_id per from_goal_id wins"
 * determinism -- if two different from_goal_ids were ever malformed into
 * pointing at the same materialized_goal_id (shouldn't happen:
 * materialized_goal_id is always a freshly inserted, unique row id per
 * materialization event), the one that wins here is still guaranteed to
 * be a real predecessor of `startId` in nextByFromId's own terms, so the
 * forward walk back down from the resolved root is always consistent
 * with the backward walk that found it.
 *
 * `visited` guards against a cycle (malformed data) looping forever --
 * same shape as every other lineage walk in this file. Pure, synchronous,
 * never mutates its inputs.
 */
export function findChainRootId(startId: string, nextByFromId: Map<string, string>): string {
  const prevByToId = new Map<string, string>();
  for (const [fromId, toId] of nextByFromId) {
    prevByToId.set(toId, fromId);
  }

  const visited = new Set<string>([startId]);
  let currentId = startId;
  while (true) {
    const prevId = prevByToId.get(currentId);
    if (!prevId || visited.has(prevId)) break;
    visited.add(prevId);
    currentId = prevId;
  }
  return currentId;
}

/**
 * Forward id-only walk from a known root, used solely to know which
 * physical rows to fetch for getConceptualTaskById below -- NOT a second
 * implementation of collapseGoalLineages' own forward traversal: this
 * reaches no conclusion about terminal/lifecycle/completed-wins/broken,
 * it only enumerates ids. collapseGoalLineages remains the sole authority
 * on what the chain actually resolves to; this just tells the caller
 * which rows to hand it. Same cycle-guarded shape as resolveLineageOwners'
 * own forward walk.
 */
export function collectChainIds(rootId: string, nextByFromId: Map<string, string>): string[] {
  const ids = [rootId];
  const visited = new Set<string>([rootId]);
  let currentId = rootId;
  while (true) {
    const nextId = nextByFromId.get(currentId);
    if (!nextId || visited.has(nextId)) break;
    visited.add(nextId);
    ids.push(nextId);
    currentId = nextId;
  }
  return ids;
}

/**
 * Canonical Task resolver (Goal Engine Phase 2C-1): given ANY physical
 * goals.id that belongs to a reschedule chain (A -> B -> C -> D), returns
 * the SAME conceptual Task regardless of which id in the chain was
 * passed in -- looking up A, B, C, or D all return `rootId: A's id` and
 * `task.terminal` resolved to whichever row collapseGoalLineages' own
 * completed-wins/broken-detection rules say is current. `rootId` is this
 * phase's canonical, bookmark-safe Task identity (see this phase's own
 * inspection for why: a rescheduled row is never hard-deletable via the
 * app's own deleteGoal guard, so the root survives for the lineage's
 * entire future, unlike `terminal`, which changes identity on every
 * reschedule).
 *
 * Works identically for a standalone Task (outcome_goal_id: null) and a
 * Goal-linked one -- unlike getConceptualTasksByOutcomeGoalIds (which can
 * only start from an outcome_goal_id), this never reads outcome_goal_id
 * at all; it walks the goal_reschedules lineage directly from whatever
 * physical id it's given.
 *
 * Returns null for a nonexistent id OR an id belonging to another user --
 * deliberately indistinguishable (RLS already prevents the latter; the
 * explicit .eq("user_id", userId) below is defensive-explicit, same
 * convention as getOutcomeGoalById), so a bad/foreign id can never be
 * told apart from a bad/missing one.
 */
export async function getConceptualTaskById(
  id: string
): Promise<{ rootId: string; task: ConceptualTask<ArchivedGoal> } | null> {
  const userId = await getCurrentUserId();

  const { data: requestedRow, error: reqErr } = await supabase
    .from("goals")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (reqErr) throw reqErr;
  if (!requestedRow) return null;

  // Same broad, RLS-scoped edge query getConceptualTasksByOutcomeGoalIds/
  // cancelOrphanedReschedules already use -- there's no from_goal_id to
  // scope this by in advance, and goal_reschedules' own RLS already
  // restricts it to the current user. Legacy to_goal_id is never read --
  // materialized_goal_id is the only real destination column.
  const { data: edgeRows, error: edgeErr } = await supabase
    .from("goal_reschedules")
    .select("from_goal_id, materialized_goal_id, materialized")
    .eq("materialized", true);
  if (edgeErr) throw edgeErr;
  const edges = edgeRows ?? [];

  const nextByFromId = buildNextByFromIdMap(edges);
  const rootId = findChainRootId(id, nextByFromId);
  const chainIds = collectChainIds(rootId, nextByFromId);

  const otherIds = chainIds.filter((cid) => cid !== id);
  let otherRows: Goal[] = [];
  if (otherIds.length > 0) {
    const { data: rows, error: rowsErr } = await supabase
      .from("goals")
      .select("*")
      .in("id", otherIds)
      .eq("user_id", userId);
    if (rowsErr) throw rowsErr;
    otherRows = rows ?? [];
  }

  const allRows = [requestedRow as Goal, ...otherRows];
  const planIds = [...new Set(allRows.map((g) => g.plan_id).filter(Boolean))];
  const planDateById: Record<string, string> = {};
  if (planIds.length > 0) {
    const { data: plans, error: plansErr } = await supabase
      .from("daily_plans")
      .select("id, plan_date")
      .in("id", planIds);
    if (plansErr) throw plansErr;
    (plans ?? []).forEach((p) => {
      planDateById[p.id] = p.plan_date;
    });
  }
  const chainRows: ArchivedGoal[] = allRows.map((g) => ({ ...g, plan_date: planDateById[g.plan_id] ?? null }));

  // Same unfiltered, account-wide `edges` collapseGoalLineages already
  // tolerates elsewhere (getConceptualTasksByOutcomeGoalIds passes the
  // same thing) -- its own goalById-gated incoming/dangling checks
  // already scope themselves to exactly the rows in `chainRows`, so an
  // edge belonging to some other, unrelated chain is harmlessly ignored
  // rather than needing to be filtered out here first.
  const tasks = collapseGoalLineages(chainRows, edges);
  const task = tasks[0];
  if (!task) return null;

  return { rootId, task };
}

/**
 * Assigned -> Goals Phase 2: pure, batched equivalent of what
 * getConceptualTaskById's own body does for one id -- resolves many
 * arbitrary physical ids to their current conceptual Task in one pass.
 * `collapseGoalLineages` remains the sole lifecycle authority (completed-
 * wins/broken-detection); this never re-implements any of that -- it only
 * builds a reverse index from every chain member's id to the ONE
 * conceptual Task collapseGoalLineages already resolved that chain to, so
 * looking up ANY id in a chain (root, an intermediate hop, or the
 * terminal) returns the same task, same guarantee getConceptualTaskById
 * documents for the single-id case. `rows` must already be the full set
 * every requested id's chain could reach (see getConceptualTasksByIds
 * below, which computes and fetches exactly that before calling this) --
 * this function does no I/O and performs no chain discovery of its own.
 * A requested id with no corresponding row in `rows` simply has no entry
 * in the returned Map -- never a thrown error, never a fabricated
 * placeholder.
 */
export function resolveConceptualTasksForIds<T extends { id: string; status: string }>(
  requestedIds: string[],
  rows: T[],
  edges: { from_goal_id: string; materialized_goal_id: string | null; materialized?: boolean }[]
): Map<string, ConceptualTask<T>> {
  const tasks = collapseGoalLineages(rows, edges);

  const taskByMemberId = new Map<string, ConceptualTask<T>>();
  for (const task of tasks) {
    for (const member of task.chain) {
      taskByMemberId.set(member.id, task);
    }
  }

  const result = new Map<string, ConceptualTask<T>>();
  for (const id of requestedIds) {
    const task = taskByMemberId.get(id);
    if (task) result.set(id, task);
  }
  return result;
}

/**
 * I/O wrapper around resolveConceptualTasksForIds above -- the batched
 * equivalent of calling getConceptualTaskById once per id, but in a fixed
 * 3 round trips total (edges, union of chain rows, plan dates) regardless
 * of how many ids are requested, instead of re-running getConceptualTaskById's
 * own account-wide edges query once per id. Built for
 * getMyGoalAssignmentsWithLiveTasks below (resolving assigner_goal_id/
 * recipient_goal_id for every assignment at once), but takes plain ids so
 * it carries no assignment-specific knowledge itself.
 */
export async function getConceptualTasksByIds(
  ids: string[]
): Promise<Map<string, ConceptualTask<ArchivedGoal>>> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return new Map();

  const userId = await getCurrentUserId();

  // Same broad, RLS-scoped edge query getConceptualTaskById/
  // getConceptualTasksByOutcomeGoalIds already use -- fetched once here
  // regardless of how many ids are requested, unlike calling
  // getConceptualTaskById in a loop (which would re-fetch this same,
  // account-wide query once per id).
  const { data: edgeRows, error: edgeErr } = await supabase
    .from("goal_reschedules")
    .select("from_goal_id, materialized_goal_id, materialized")
    .eq("materialized", true);
  if (edgeErr) throw edgeErr;
  const edges = edgeRows ?? [];
  const nextByFromId = buildNextByFromIdMap(edges);

  // In memory only -- every requested id's full chain of ids, unioned
  // into one fetch set. findChainRootId/collectChainIds never touch the
  // network.
  const allChainIds = new Set<string>();
  for (const id of uniqueIds) {
    const rootId = findChainRootId(id, nextByFromId);
    for (const chainId of collectChainIds(rootId, nextByFromId)) {
      allChainIds.add(chainId);
    }
  }

  const { data: rows, error: rowsErr } = await supabase
    .from("goals")
    .select("*")
    .in("id", [...allChainIds])
    .eq("user_id", userId);
  if (rowsErr) throw rowsErr;
  const goalRows = (rows ?? []) as Goal[];

  const planIds = [...new Set(goalRows.map((g) => g.plan_id).filter(Boolean))];
  const planDateById: Record<string, string> = {};
  if (planIds.length > 0) {
    const { data: plans, error: plansErr } = await supabase
      .from("daily_plans")
      .select("id, plan_date")
      .in("id", planIds);
    if (plansErr) throw plansErr;
    (plans ?? []).forEach((p) => {
      planDateById[p.id] = p.plan_date;
    });
  }
  const chainRows: ArchivedGoal[] = goalRows.map((g) => ({ ...g, plan_date: planDateById[g.plan_id] ?? null }));

  return resolveConceptualTasksForIds(uniqueIds, chainRows, edges);
}

/**
 * Notes + logged history events for a batch of goals — feeds
 * buildGoalTimeline for each. Goes through the get_goal_notes RPC rather
 * than a plain client query: for any requested goal the caller has
 * assigned out, this also pulls in the recipient's own notes on their
 * separate copy (their real, logged status changes/reviews/etc.) tagged
 * under the SAME requested goal id, so an assigner can actually see what
 * happened on a goal they handed off, not just their own frozen "Goal
 * created" entry. A plain query against goal_notes' own RLS could never
 * do this — it only ever returns the caller's own rows.
 */
export async function getNotesForGoals(goalIds: string[]): Promise<Record<string, any[]>> {
  if (goalIds.length === 0) return {};

  const { data, error } = await supabase.rpc("get_goal_notes", { p_goal_ids: goalIds });
  if (error) throw error;

  const rows = (data ?? []) as {
    request_goal_id: string;
    note: string;
    created_at: string;
    kind: string | null;
    actor_display_name: string | null;
  }[];

  const byGoal: Record<string, any[]> = {};
  rows.forEach((r) => {
    (byGoal[r.request_goal_id] ??= []).push({
      goal_id: r.request_goal_id,
      note: r.actor_display_name ? `${r.actor_display_name}: ${r.note}` : r.note,
      created_at: r.created_at,
      kind: r.kind,
    });
  });
  Object.values(byGoal).forEach((notes) =>
    notes.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  );
  return byGoal;
}

// Hardcoded rather than window.location.origin — this link gets shared
// with other people, who need to land on the real production site
// regardless of where the current user happens to be viewing the app from
// (e.g. testing locally over the LAN).
const PRODUCTION_URL = "https://standup-app-two.vercel.app";

export function getReferralLink(userId: string): string {
  return `${PRODUCTION_URL}/signup?ref=${userId}`;
}

const PENDING_REFERRAL_KEY = "standup-pending-referral";

export function storePendingReferral(referrerId: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PENDING_REFERRAL_KEY, referrerId);
  } catch {
    // Private browsing / storage disabled — referral is simply lost, non-fatal.
  }
}

/**
 * Consumes a referral code stashed by the signup page, if any. Called on
 * every authenticated session load (see Header.tsx) rather than only right
 * after signup, since email confirmation means the session that actually
 * gets created can be a fresh page load with no signup-flow state left.
 * Safe to call repeatedly — a no-op once nothing's pending, and a stale or
 * duplicate code just fails the insert quietly (referred_id is unique, and
 * self-referrals are rejected by RLS).
 */
export async function consumePendingReferral() {
  if (typeof window === "undefined") return;

  let referrerId: string | null = null;
  try {
    referrerId = window.localStorage.getItem(PENDING_REFERRAL_KEY);
  } catch {
    return;
  }
  if (!referrerId) return;

  try {
    window.localStorage.removeItem(PENDING_REFERRAL_KEY);
  } catch {
    // ignore
  }

  try {
    const userId = await getCurrentUserId();
    if (referrerId === userId) return;
    await supabase.from("referrals").insert({ referrer_id: referrerId, referred_id: userId });
  } catch {
    // Already recorded, invalid referrer, or rejected by RLS — fine either way.
  }
}

// ── Glimpse sharing: connections, publish, reactions ────────────────────

export async function findUserByEmail(
  email: string
): Promise<{ id: string; display_name: string | null } | null> {
  const trimmed = email.trim();
  if (!trimmed) return null;
  const { data, error } = await supabase.rpc("find_user_by_email", { p_email: trimmed });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row ?? null;
}

/**
 * Sends a connection request by email. Throws a friendly error for the
 * common failure cases (no account with that email, already connected/
 * pending, self-request) rather than surfacing the raw Postgres error.
 */
export async function sendConnectionRequest(email: string): Promise<void> {
  const userId = await getCurrentUserId();
  const match = await findUserByEmail(email);
  if (!match) throw new Error("No StandUp account found with that email.");
  if (match.id === userId) throw new Error("You can't connect with yourself.");

  // display_name is optional at signup, so both emails are captured here —
  // the requester's own (known from their session) and the recipient's
  // (the exact text they were found by) — as a fallback the UI can show
  // instead of a raw user id when display_name is null.
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const { error } = await supabase.from("connections").insert({
    requester_id: userId,
    recipient_id: match.id,
    requester_email: session?.user?.email ?? null,
    recipient_email: email.trim(),
  });

  if (error) {
    if (error.code === "23505") {
      throw new Error("You're already connected, or a request is already pending.");
    }
    throw error;
  }
}

export type DiscoverableUser = {
  id: string;
  displayName: string | null;
  avatarUrl: string | null;
  invited: boolean;
  createdAt: string; // pagination cursor only, not displayed
};

/** Browsable page of discoverable users (see get_discoverable_users for the exclusion rules), newest accounts first. */
export async function getDiscoverableUsers(beforeCreatedAt?: string, beforeId?: string): Promise<DiscoverableUser[]> {
  const { data, error } = await supabase.rpc("get_discoverable_users", {
    p_limit: 30,
    p_before: beforeCreatedAt ?? null,
    p_before_id: beforeId ?? null,
  });
  if (error) throw error;
  return ((data ?? []) as any[]).map((r) => ({
    id: r.id,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    invited: r.invited,
    createdAt: r.created_at,
  }));
}

/** Invite a user found via discovery (id already known — no email lookup needed). Same dedupe/self-request handling as sendConnectionRequest. */
export async function sendConnectionRequestToUser(userId: string): Promise<void> {
  const currentUserId = await getCurrentUserId();
  if (userId === currentUserId) throw new Error("You can't connect with yourself.");

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const { error } = await supabase.from("connections").insert({
    requester_id: currentUserId,
    recipient_id: userId,
    requester_email: session?.user?.email ?? null,
    recipient_email: null, // unknown here — discovery only exposes name/avatar, not email
  });

  if (error) {
    if (error.code === "23505") {
      throw new Error("You're already connected, or a request is already pending.");
    }
    throw error;
  }
}

/**
 * Every connection row involving the current user, with the *other*
 * party's id/display name already resolved so callers never need to work
 * out which side of requester/recipient they are. Goes through the
 * get_my_connections RPC (security definer) rather than a plain client
 * query joining profiles directly -- profiles' only SELECT policy is
 * "read your own row" (auth.uid() = id), so a direct query for the OTHER
 * party's display_name/avatar_url has always silently returned nothing.
 */
export async function listConnections(): Promise<Connection[]> {
  const userId = await getCurrentUserId();

  const { data, error } = await supabase.rpc("get_my_connections");
  if (error) throw error;
  const rows = (data ?? []) as {
    id: string;
    requester_id: string;
    recipient_id: string;
    status: string;
    created_at: string;
    responded_at: string | null;
    requester_email: string | null;
    recipient_email: string | null;
    requester_seen_at: string | null;
    other_display_name: string | null;
    other_avatar_url: string | null;
    // Absent from the RPC's return shape until that function is updated
    // to also select op.bio -- reads as undefined until then, which `??
    // null` below handles the same way every other optional field here
    // would if its source column were missing.
    other_bio?: string | null;
  }[];

  return rows.map((r) => {
    const isRequester = r.requester_id === userId;
    const otherUserId = isRequester ? r.recipient_id : r.requester_id;
    return {
      id: r.id,
      status: r.status as ConnectionStatus,
      created_at: r.created_at,
      responded_at: r.responded_at,
      direction: isRequester ? "outgoing" : "incoming",
      otherUserId,
      otherDisplayName: r.other_display_name,
      otherAvatarUrl: r.other_avatar_url,
      otherBio: r.other_bio ?? null,
      otherEmail: isRequester ? r.recipient_email : r.requester_email,
      requesterSeenAt: r.requester_seen_at,
    };
  });
}

export async function respondToConnectionRequest(id: string, accept: boolean): Promise<void> {
  const { error } = await supabase
    .from("connections")
    .update({ status: accept ? "accepted" : "declined", responded_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/** Acknowledges a resolved connection request on the requester's side (see Connection.requesterSeenAt) — a security definer RPC since the requester has no UPDATE grant on this table under RLS at all, resolved or not. */
export async function markConnectionSeen(id: string): Promise<void> {
  const { error } = await supabase.rpc("mark_connection_seen", { p_connection_id: id });
  if (error) throw error;
}

/** Covers both "cancel my outgoing request" and "remove an existing connection". */
export async function removeConnection(id: string): Promise<void> {
  const { error } = await supabase.from("connections").delete().eq("id", id);
  if (error) throw error;
}

// ── Goal assignments ──────────────────────────────────────────────────

export type GoalAssignmentStatus = "pending" | "accepted" | "declined" | "canceled";
export type GoalAssignmentType = "shared" | "exclusive";

/**
 * One goal_assignments row as returned by get_my_goal_assignments(), with
 * `direction` pre-computed against the caller so UI never has to compare
 * ids itself — same convenience Connection.direction already provides.
 * assignerGoalStatus/recipientGoalStatus are the LIVE current status of
 * each side's own independent goal (null before a recipient accepts, or
 * if that goal was since deleted) — this is the one place either party
 * can see the other's goal status, since goals' own RLS is select-own-only.
 */
export type GoalAssignment = {
  id: string;
  status: GoalAssignmentStatus;
  createdAt: string;
  respondedAt: string | null;
  planDate: string;
  snapshotTitle: string;
  snapshotDetails: string | null;
  snapshotPriority: number;
  assignerId: string;
  assignerDisplayName: string | null;
  recipientId: string;
  recipientDisplayName: string | null;
  assignerGoalStatus: GoalStatus | null;
  recipientGoalStatus: GoalStatus | null;
  direction: "assigned" | "received";
  // Set once the assigner has acknowledged a resolved (accepted/declined)
  // assignment on the Dashboard's notifications section — null while
  // pending, and irrelevant on the recipient's own side.
  assignerSeenAt: string | null;
  // The assigner's own goals.id — lets Today/Tomorrow match this
  // assignment back to a specific row on the assigner's own plan so it
  // can switch to read-only. Null if that goal was since deleted.
  assignerGoalId: string | null;
  // "shared": both sides independently track their own copy, no lock at
  // all on the assigner's side. "exclusive": only the recipient can act
  // on it -- the assigner's own copy is fully locked and excluded from
  // their own day's review-before-close requirement.
  assignmentType: GoalAssignmentType;
  // The recipient's own goals.id, materialized once they accept -- the
  // mirror of assignerGoalId, for the other side. Lets Today/Tomorrow
  // recognize "this goal of mine IS an accepted assignment I received"
  // and lock its own Assign-to control (re-assigning something assigned
  // to you isn't a scenario the data model represents). Null while
  // pending/declined, or if that goal was since deleted.
  recipientGoalId: string | null;
  // The recipient's goal's ACTUAL CURRENT plan_date -- unlike planDate
  // above (a frozen snapshot from the moment of assignment), this tracks
  // live if the recipient reschedules their own copy forward. Lets the
  // assigner's Today page show a read-only view of the goal on whatever
  // date it's actually due now, not just its original date. Null before
  // acceptance or if that goal was since deleted.
  recipientPlanDate: string | null;
  // Who canceled it (assignerId or recipientId) -- null unless status is
  // "canceled". Lets the UI tell "the assigner retracted/canceled this"
  // apart from "the recipient backed out after accepting" without a
  // separate status value for each.
  canceledBy: string | null;
  // Optional note attached at cancel time, shown to the other party.
  cancelReason: string | null;
  // Mirrors assignerSeenAt, for the opposite direction: set once the
  // RECIPIENT has acknowledged a cancellation the ASSIGNER caused. Only
  // ever meaningful when status is "canceled" and canceledBy === assignerId.
  recipientSeenAt: string | null;
};

/** Assigns one of the caller's own already-saved goals to an accepted connection. Only works on a goal that already has a real id (post-autosave), same constraint the Reschedule/Checklist/Attachments/Link controls already enforce on these pages. */
export async function createGoalAssignment(
  goalId: string,
  recipientId: string,
  assignmentType: GoalAssignmentType = "exclusive"
): Promise<void> {
  const { error } = await supabase.rpc("create_goal_assignment", {
    p_goal_id: goalId,
    p_recipient_id: recipientId,
    p_assignment_type: assignmentType,
  });
  if (error) {
    if (error.code === "23505") {
      throw new Error("This goal is already assigned.");
    }
    throw error;
  }
}

/**
 * Accept or decline a pending goal assignment. On accept, the RPC
 * materializes the recipient's own independent goal onto their plan for
 * the same plan_date as the assigner's original — never a shared row.
 */
export async function respondToGoalAssignment(assignmentId: string, accept: boolean): Promise<void> {
  const { error } = await supabase.rpc("respond_to_goal_assignment", {
    p_assignment_id: assignmentId,
    p_accept: accept,
  });
  if (error) throw error;
}

/** Dismiss an assignment record (either participant, any status) — never touches the recipient's already-materialized goal, only this join row. */
export async function removeGoalAssignment(assignmentId: string): Promise<void> {
  const { error } = await supabase.from("goal_assignments").delete().eq("id", assignmentId);
  if (error) throw error;
}

type GoalAssignmentRow = {
  assignment_id: string;
  status: GoalAssignmentStatus;
  created_at: string;
  responded_at: string | null;
  plan_date: string;
  snapshot_title: string;
  snapshot_details: string | null;
  snapshot_priority: number;
  assigner_id: string;
  assigner_display_name: string | null;
  recipient_id: string;
  recipient_display_name: string | null;
  assigner_goal_status: GoalStatus | null;
  recipient_goal_status: GoalStatus | null;
  assigner_seen_at: string | null;
  assigner_goal_id: string | null;
  assignment_type: GoalAssignmentType;
  recipient_goal_id: string | null;
  recipient_plan_date: string | null;
  canceled_by: string | null;
  cancel_reason: string | null;
  recipient_seen_at: string | null;
};

/** Every goal assignment the caller is either party to — the Friends tab's, Dashboard's, and Today/Tomorrow's shared source of assignment state. */
export async function getMyGoalAssignments(): Promise<GoalAssignment[]> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase.rpc("get_my_goal_assignments");
  if (error) throw error;
  return ((data ?? []) as GoalAssignmentRow[]).map((r) => ({
    id: r.assignment_id,
    status: r.status,
    createdAt: r.created_at,
    respondedAt: r.responded_at,
    planDate: r.plan_date,
    snapshotTitle: r.snapshot_title,
    snapshotDetails: r.snapshot_details,
    snapshotPriority: r.snapshot_priority,
    assignerId: r.assigner_id,
    assignerDisplayName: r.assigner_display_name,
    recipientId: r.recipient_id,
    recipientDisplayName: r.recipient_display_name,
    assignerGoalStatus: r.assigner_goal_status,
    recipientGoalStatus: r.recipient_goal_status,
    direction: r.assigner_id === userId ? "assigned" : "received",
    assignerSeenAt: r.assigner_seen_at,
    assignerGoalId: r.assigner_goal_id,
    assignmentType: r.assignment_type,
    recipientGoalId: r.recipient_goal_id,
    recipientPlanDate: r.recipient_plan_date,
    canceledBy: r.canceled_by,
    cancelReason: r.cancel_reason,
    recipientSeenAt: r.recipient_seen_at,
  }));
}

/**
 * Assigned -> Goals Phase 2: GoalAssignment enriched with each side's
 * CURRENT conceptual Task, lineage-resolved from the stored, write-once
 * assigner_goal_id/recipient_goal_id (see those fields' own comments on
 * GoalAssignment for why the stored id alone can go stale after a
 * reschedule). Purely additive -- every existing GoalAssignment field,
 * including the frozen snapshot (title/details/priority/plan_date), is
 * passed through completely unchanged.
 */
export type GoalAssignmentWithLiveTasks = GoalAssignment & {
  assignerCurrentTask: ConceptualTask<ArchivedGoal> | null;
  recipientCurrentTask: ConceptualTask<ArchivedGoal> | null;
};

/**
 * getMyGoalAssignments(), enriched with lineage-resolved live Task data
 * for both sides -- does not change getMyGoalAssignments or the RPC it
 * calls at all; this just layers one batched getConceptualTasksByIds call
 * on top of its unchanged result. null when the side's stored goal id is
 * itself null (pending/declined recipient side, or a deleted Task on
 * either side) or when resolution finds no row for it (same "null, not
 * thrown" behavior getConceptualTaskById/getConceptualTasksByIds use).
 */
export async function getMyGoalAssignmentsWithLiveTasks(): Promise<GoalAssignmentWithLiveTasks[]> {
  const assignments = await getMyGoalAssignments();

  const idsToResolve = new Set<string>();
  for (const a of assignments) {
    if (a.assignerGoalId) idsToResolve.add(a.assignerGoalId);
    if (a.recipientGoalId) idsToResolve.add(a.recipientGoalId);
  }
  const resolved = await getConceptualTasksByIds([...idsToResolve]);

  return assignments.map((a) => ({
    ...a,
    assignerCurrentTask: a.assignerGoalId ? resolved.get(a.assignerGoalId) ?? null : null,
    recipientCurrentTask: a.recipientGoalId ? resolved.get(a.recipientGoalId) ?? null : null,
  }));
}

/**
 * Exclusive-assignment lineage safety fix: Today/Tomorrow/Dashboard each
 * independently built a Map<string, GoalAssignment> keyed ONLY by the
 * assignment's stored (write-once) assignerGoalId/recipientGoalId, then
 * looked up a rendered Task by its OWN id -- which misses entirely once
 * that Task is rescheduled (A -> A2: the map only has key "A", but the
 * rendered row's id is now "A2"). This is the single shared replacement:
 * registers EVERY physical id in the assignment's CURRENT conceptual
 * chain (assignerCurrentTask.chain / recipientCurrentTask.chain -- data
 * Phase 2's getMyGoalAssignmentsWithLiveTasks already fetched, no new
 * query here) as a key pointing at the same assignment, so a lookup by
 * ANY id in the chain (A, A2, A3, ...) finds it -- same reusable pattern
 * reassignTaskOutcomeGoal/getConceptualTaskById already guarantee for a
 * single id, just indexed up front for O(1) lookups across many Tasks
 * instead of walking lineage per render.
 *
 * Falls back to registering the bare stored id when currentTask is null
 * (Task deleted, or resolution genuinely found nothing) so existing
 * behavior for that edge case is unchanged, never worse.
 *
 * Deliberately pure and synchronous -- no new lifecycle authority, no new
 * I/O: it only reorganizes data collapseGoalLineages (via
 * getConceptualTasksByIds) already produced. Same inclusion rules the
 * three pages' own original per-page maps used (declined/canceled
 * excluded from the "assigned out" side; only "accepted" counts for the
 * "received" side) are reproduced here so every existing consumer's
 * `.get(g.id)` call sites keep working unchanged -- this is a drop-in
 * replacement for how those maps are BUILT, not for how they're READ.
 * Applies identically to "shared" and "exclusive" assignments -- the
 * type-based lock decision stays entirely in each caller's own
 * isExclusive check, downstream of finding the right assignment here.
 */
export function buildAssignmentTaskMaps(assignments: GoalAssignmentWithLiveTasks[]): {
  assignedOutByTaskId: Map<string, GoalAssignmentWithLiveTasks>;
  receivedByTaskId: Map<string, GoalAssignmentWithLiveTasks>;
} {
  const assignedOutByTaskId = new Map<string, GoalAssignmentWithLiveTasks>();
  const receivedByTaskId = new Map<string, GoalAssignmentWithLiveTasks>();

  for (const a of assignments) {
    if (a.direction === "assigned" && a.status !== "declined" && a.status !== "canceled" && a.assignerGoalId) {
      const ids = a.assignerCurrentTask ? a.assignerCurrentTask.chain.map((t) => t.id) : [a.assignerGoalId];
      for (const id of ids) assignedOutByTaskId.set(id, a);
    }
    if (a.direction === "received" && a.status === "accepted" && a.recipientGoalId) {
      const ids = a.recipientCurrentTask ? a.recipientCurrentTask.chain.map((t) => t.id) : [a.recipientGoalId];
      for (const id of ids) receivedByTaskId.set(id, a);
    }
  }

  return { assignedOutByTaskId, receivedByTaskId };
}

/** Acknowledges a resolved goal assignment on the assigner's side (see GoalAssignment.assignerSeenAt) — a security definer RPC, same reasoning as markConnectionSeen. */
export async function markGoalAssignmentSeen(id: string): Promise<void> {
  const { error } = await supabase.rpc("mark_goal_assignment_seen", { p_assignment_id: id });
  if (error) throw error;
}

/** Acknowledges a canceled goal assignment on the recipient's side (see GoalAssignment.recipientSeenAt) — the mirror of markGoalAssignmentSeen for the opposite direction. */
export async function markGoalAssignmentSeenByRecipient(id: string): Promise<void> {
  const { error } = await supabase.rpc("mark_goal_assignment_seen_by_recipient", { p_assignment_id: id });
  if (error) throw error;
}

/**
 * Retracts (if still pending) or cancels (if already accepted) a goal
 * assignment — callable by either the assigner or the recipient. Pulls
 * the goal from both sides: an accepted assignment's recipient_goal_id is
 * deleted outright (checklist/attachments cascade with it), and the
 * assigner's own original goal automatically reverts to fully normal
 * since "assigned out" locking everywhere in the app excludes canceled
 * the same way it already excludes declined. An optional reason is shown
 * to whichever party didn't trigger the cancellation.
 */
export async function cancelGoalAssignment(id: string, reason?: string): Promise<void> {
  const { error } = await supabase.rpc("cancel_goal_assignment", {
    p_assignment_id: id,
    p_reason: reason?.trim() || null,
  });
  if (error) throw error;
}

// ── Unified posts feed ────────────────────────────────────────────────

/**
 * Publishes (or re-publishes, changing visibility) today's goal list as a
 * post. Goes through the upsert_daily_glimpse RPC rather than a plain
 * client .upsert() -- PostgREST's upsert onConflict only supplies a
 * column list, which can't target the partial unique index
 * (posts_one_glimpse_per_day is scoped `where type = 'goal_glimpse'`, a
 * predicate the JS client has no way to pass).
 */
export async function publishGoalGlimpse(
  planDateISO: string,
  visibility: PostVisibility,
  targetUserId?: string
): Promise<void> {
  const plan = await getOrCreatePlan(planDateISO);
  const { error } = await supabase.rpc("upsert_daily_glimpse", {
    p_plan_id: plan.id,
    p_plan_date: planDateISO,
    p_visibility: visibility,
    p_target_user_id: targetUserId ?? null,
  });
  if (error) throw error;
}

export async function unpublishGoalGlimpse(planDateISO: string): Promise<void> {
  const userId = await getCurrentUserId();
  const { error } = await supabase
    .from("posts")
    .delete()
    .eq("user_id", userId)
    .eq("type", "goal_glimpse")
    .eq("plan_date", planDateISO);
  if (error) throw error;
}

/**
 * The owner's own publish state for a date -- always visible to them via
 * posts' own RLS (`user_id = auth.uid()`), so this is a plain query, no
 * RPC needed.
 */
export async function getMyGoalGlimpsePost(
  planDateISO: string
): Promise<{ id: string; visibility: PostVisibility; targetUserId: string | null } | null> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("posts")
    .select("id, visibility, target_user_id")
    .eq("user_id", userId)
    .eq("type", "goal_glimpse")
    .eq("plan_date", planDateISO)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { id: data.id, visibility: data.visibility as PostVisibility, targetUserId: data.target_user_id }
    : null;
}

/**
 * Auto-posted the moment an achievement unlocks (see AchievementUnlockedModal),
 * once the user picks a visibility rather than skipping. The unique index
 * on (user_id, achievement_id) is what makes this safe to call from a
 * second device without duplicating the post -- unlock detection itself
 * is per-device (localStorage), so this can't be the source of truth for
 * "already posted"; the DB constraint is.
 */
export async function createAchievementPost(achievementId: string, visibility: PostVisibility): Promise<void> {
  const userId = await getCurrentUserId();
  const { error } = await supabase
    .from("posts")
    .insert({ user_id: userId, type: "achievement", achievement_id: achievementId, visibility });
  if (error && error.code !== "23505") throw error;
}

const MOTIVATIONAL_POST_MAX_LENGTH = 280;

/**
 * Returns the new post's id so a caller can immediately follow up with
 * addMention() for any @mentions typed into the composer. The id is
 * generated client-side (same pattern uploadPostImage already uses for
 * its storage path) and inserted explicitly rather than requested back
 * via .select() -- an INSERT ... RETURNING makes Postgres also enforce
 * the table's SELECT policy (posts_select_visible/can_view_post) on the
 * brand-new row before it's returned, on top of the INSERT policy, and
 * that combination was intermittently failing with "new row violates
 * row-level security policy" even for the poster's own row. Knowing the
 * id upfront sidesteps needing RETURNING at all.
 */
export async function createMotivationalPost(
  body: string,
  visibility: PostVisibility,
  imagePath?: string | null,
  videoPath?: string | null
): Promise<string | null> {
  const userId = await getCurrentUserId();
  const trimmed = body.trim().slice(0, MOTIVATIONAL_POST_MAX_LENGTH);
  if (!trimmed) return null;
  const id = crypto.randomUUID();
  const { error } = await supabase.from("posts").insert({
    id,
    user_id: userId,
    type: "motivational",
    body: trimmed,
    visibility,
    image_path: imagePath ?? null,
    video_path: videoPath ?? null,
  });
  if (error) {
    // Mirrors uploadGoalAttachment's orphan cleanup: the image/video was
    // already uploaded successfully, so a failed post insert must not
    // leave it stranded with no row and no way for the user to ever
    // delete it. Only one of the two is ever actually set (the composer
    // enforces image XOR video), but cleaning up both is harmless.
    if (imagePath) await deleteOrphanedPostImage(imagePath);
    if (videoPath) await deleteOrphanedPostVideo(videoPath);
    throw error;
  }
  return id;
}

type FeedRow = {
  post_id: string;
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
  type: PostType;
  visibility: PostVisibility;
  created_at: string;
  plan_date: string | null;
  achievement_id: string | null;
  body: string | null;
  my_reaction: GlimpseReaction | null;
  goals: GlimpseGoal[] | null;
  target_user_id: string | null;
  target_display_name: string | null;
  image_path: string | null;
  video_path: string | null;
  shared_by_id: string | null;
  shared_by_display_name: string | null;
  reaction_counts: Record<string, number> | null;
  comment_count: number;
  team_goal_id: string | null;
  team_goal_title: string | null;
  team_goal_details: string | null;
  team_goal_status: "open" | "completed" | null;
  team_goal_participant_count: number | null;
  team_goal_joined: boolean | null;
  team_goal_items: TeamGoalItem[] | null;
};

/** The visibility-filtered feed (own posts + everyone + connections-visible), newest first. */
export async function getFeed(before?: string): Promise<Post[]> {
  const { data, error } = await supabase.rpc("get_feed", {
    p_limit: 30,
    p_before: before ?? null,
  });
  if (error) throw error;

  return ((data ?? []) as FeedRow[]).map((r) => ({
    id: r.post_id,
    userId: r.user_id,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    type: r.type,
    visibility: r.visibility,
    createdAt: r.created_at,
    planDate: r.plan_date,
    achievementId: r.achievement_id,
    body: r.body,
    myReaction: r.my_reaction,
    goals: r.goals,
    targetUserId: r.target_user_id,
    targetDisplayName: r.target_display_name,
    imagePath: r.image_path,
    videoPath: r.video_path,
    sharedById: r.shared_by_id,
    sharedByDisplayName: r.shared_by_display_name,
    reactionCounts: r.reaction_counts ?? {},
    commentCount: r.comment_count,
    teamGoalId: r.team_goal_id,
    teamGoalTitle: r.team_goal_title,
    teamGoalDetails: r.team_goal_details,
    teamGoalStatus: r.team_goal_status,
    teamGoalParticipantCount: r.team_goal_participant_count,
    teamGoalJoined: r.team_goal_joined,
    teamGoalItems: r.team_goal_items,
  }));
}

/** Creates a team goal (posted as an open invite — see createTeamGoal's doc for the model) and returns its id. The creator is auto-added as the first participant. */
export async function createTeamGoal(
  title: string,
  details: string | null,
  visibility: Exclude<PostVisibility, "individual">,
  items: string[]
): Promise<string> {
  const { data, error } = await supabase.rpc("create_team_goal", {
    p_title: title,
    p_details: details,
    p_visibility: visibility,
    p_items: items,
  });
  if (error) throw error;
  return data as string;
}

/** Opts the current user into an already-posted team goal — anyone who can see the post can join. */
export async function joinTeamGoal(teamGoalId: string): Promise<void> {
  const { error } = await supabase.rpc("join_team_goal", { p_team_goal_id: teamGoalId });
  if (error) throw error;
}

/** Adds one checklist item to a team goal — only a participant can add. Returns the new item, display name already resolved. */
export async function addTeamGoalItem(teamGoalId: string, text: string): Promise<TeamGoalItem> {
  const { data, error } = await supabase.rpc("add_team_goal_item", { p_team_goal_id: teamGoalId, p_text: text });
  if (error) throw error;
  const row = (data as any[])[0];
  return { id: row.item_id, text: row.item_text, done: row.done, addedByDisplayName: row.added_by_display_name, doneByDisplayName: null };
}

/** Checks/unchecks one item — only a participant can toggle. Returns the team goal's resulting status (completed once every item is checked, by anyone). */
export async function toggleTeamGoalItem(itemId: string, done: boolean): Promise<"open" | "completed"> {
  const { data, error } = await supabase.rpc("toggle_team_goal_item", { p_item_id: itemId, p_done: done });
  if (error) throw error;
  return data as "open" | "completed";
}

/** Share a post you can see with one of your own accepted connections — even one who couldn't otherwise see it (extends visibility within your own network, doesn't leak beyond it). */
export async function sharePost(postId: string, recipientId: string): Promise<void> {
  const { error } = await supabase.rpc("share_post", { p_post_id: postId, p_recipient_id: recipientId });
  if (error) throw error;
}

// ── @mentions ────────────────────────────────────────────────────────
// Scoped the same way sharePost is: only ever an accepted connection,
// re-validated server-side regardless of what the composer's autocomplete
// already restricted to.

/** Tags an accepted connection on a post (commentId omitted) or a specific comment (commentId set) — they'll see it as a notification. */
export async function addMention(postId: string, mentionedUserId: string, commentId?: string | null): Promise<void> {
  const { error } = await supabase.rpc("add_mention", {
    p_post_id: postId,
    p_mentioned_user_id: mentionedUserId,
    p_comment_id: commentId ?? null,
  });
  if (error) throw error;
}

export type Mention = {
  id: string;
  postId: string;
  commentId: string | null;
  mentionedBy: string;
  mentionedByDisplayName: string | null;
  preview: string | null;
  createdAt: string;
  seenAt: string | null;
};

type MentionRow = {
  mention_id: string;
  post_id: string;
  comment_id: string | null;
  mentioned_by: string;
  mentioned_by_display_name: string | null;
  preview: string | null;
  created_at: string;
  seen_at: string | null;
};

/** Every mention of the current user, newest first — powers the Dashboard notifications section and the header bell count. */
export async function getMyMentions(): Promise<Mention[]> {
  const { data, error } = await supabase.rpc("get_my_mentions");
  if (error) throw error;
  return ((data ?? []) as MentionRow[]).map((r) => ({
    id: r.mention_id,
    postId: r.post_id,
    commentId: r.comment_id,
    mentionedBy: r.mentioned_by,
    mentionedByDisplayName: r.mentioned_by_display_name,
    preview: r.preview,
    createdAt: r.created_at,
    seenAt: r.seen_at,
  }));
}

/** Acknowledges a mention on the Dashboard's notifications section — never deletes it, same "Got it" pattern connections/assignments already use. */
export async function markMentionSeen(mentionId: string): Promise<void> {
  const { error } = await supabase.rpc("mark_mention_seen", { p_mention_id: mentionId });
  if (error) throw error;
}

// ── Post activity notifications (comments/replies/reactions) ──────────
// Written server-side as a side effect of addPostComment/setPostReaction/
// setCommentReaction — there's no client-callable "create" here, unlike
// addMention which the composer calls directly.

export type PostActivityType = "comment" | "reply" | "post_reaction" | "comment_reaction";

export type PostActivityNotification = {
  id: string;
  postId: string;
  commentId: string | null;
  actorId: string;
  actorDisplayName: string | null;
  activityType: PostActivityType;
  reaction: GlimpseReaction | null;
  preview: string | null;
  createdAt: string;
  seenAt: string | null;
};

type PostActivityNotificationRow = {
  notification_id: string;
  post_id: string;
  comment_id: string | null;
  actor_id: string;
  actor_display_name: string | null;
  activity_type: string;
  reaction: string | null;
  preview: string | null;
  created_at: string;
  seen_at: string | null;
};

/** Every comment/reply/reaction notification for the current user, newest first — powers the Dashboard notifications section and the header bell count. */
export async function getMyPostActivityNotifications(): Promise<PostActivityNotification[]> {
  const { data, error } = await supabase.rpc("get_my_post_activity_notifications");
  if (error) throw error;
  return ((data ?? []) as PostActivityNotificationRow[]).map((r) => ({
    id: r.notification_id,
    postId: r.post_id,
    commentId: r.comment_id,
    actorId: r.actor_id,
    actorDisplayName: r.actor_display_name,
    activityType: r.activity_type as PostActivityType,
    reaction: r.reaction as GlimpseReaction | null,
    preview: r.preview,
    createdAt: r.created_at,
    seenAt: r.seen_at,
  }));
}

/** Acknowledges a post activity notification on the Dashboard — never deletes it, same "Got it" pattern as mentions/connections/assignments. */
export async function markPostActivityNotificationSeen(notificationId: string): Promise<void> {
  const { error } = await supabase.rpc("mark_post_activity_notification_seen", { p_notification_id: notificationId });
  if (error) throw error;
}

/** Pass reaction: null to remove the viewer's current reaction. */
export async function setPostReaction(postId: string, reaction: GlimpseReaction | null): Promise<void> {
  const { error } = await supabase.rpc("set_post_reaction", { p_post_id: postId, p_reaction: reaction });
  if (error) throw error;
}

export type PostComment = {
  id: string;
  postId: string;
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
  parentCommentId: string | null;
  body: string;
  createdAt: string;
  myReaction: GlimpseReaction | null;
  reactionCounts: Record<string, number>;
};

type CommentRow = {
  comment_id: string;
  post_id: string;
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
  parent_comment_id: string | null;
  body: string;
  created_at: string;
  my_reaction: GlimpseReaction | null;
  reaction_counts: Record<string, number> | null;
};

function commentRowToComment(r: CommentRow): PostComment {
  return {
    id: r.comment_id,
    postId: r.post_id,
    userId: r.user_id,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    parentCommentId: r.parent_comment_id,
    body: r.body,
    createdAt: r.created_at,
    myReaction: r.my_reaction,
    reactionCounts: r.reaction_counts ?? {},
  };
}

/** Every comment + reply on one post, oldest first (threads read top-down). */
export async function getPostComments(postId: string): Promise<PostComment[]> {
  const { data, error } = await supabase.rpc("get_post_comments", { p_post_id: postId });
  if (error) throw error;
  return ((data ?? []) as CommentRow[]).map(commentRowToComment);
}

// ── Admin moderation ─────────────────────────────────────────────────
// Full visibility into Community regardless of a post's own visibility
// setting, plus removal — for enforcing the community guidelines, not for
// everyday feed browsing (see getFeed for that). Every RPC these call
// throws server-side if the caller isn't an admin.

export type AdminFeedPost = Post & { reactionCount: number; commentCount: number };

type AdminFeedRow = FeedRow & { reaction_count: number; comment_count: number };

/** Every post ever published, any visibility, newest first — admin-only. */
export async function getAdminFeed(before?: string): Promise<AdminFeedPost[]> {
  const { data, error } = await supabase.rpc("admin_get_feed", {
    p_limit: 50,
    p_before: before ?? null,
  });
  if (error) throw error;
  return ((data ?? []) as AdminFeedRow[]).map((r) => ({
    id: r.post_id,
    userId: r.user_id,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    type: r.type,
    visibility: r.visibility,
    createdAt: r.created_at,
    planDate: r.plan_date,
    achievementId: r.achievement_id,
    body: r.body,
    myReaction: null,
    goals: r.goals,
    targetUserId: r.target_user_id,
    targetDisplayName: r.target_display_name,
    imagePath: r.image_path,
    videoPath: r.video_path,
    sharedById: null,
    sharedByDisplayName: null,
    reactionCounts: {},
    reactionCount: r.reaction_count,
    commentCount: r.comment_count,
    // admin_get_feed only resolves enough of a team_goal post to identify
    // it for moderation (id/title/status) — the full checklist/
    // participant data isn't needed to review or delete a post.
    teamGoalId: r.team_goal_id,
    teamGoalTitle: r.team_goal_title,
    teamGoalDetails: null,
    teamGoalStatus: r.team_goal_status,
    teamGoalParticipantCount: null,
    teamGoalJoined: null,
    teamGoalItems: null,
  }));
}

/** Removes any post (not just your own) and logs it to the admin audit log — admin-only. */
export async function adminDeletePost(postId: string): Promise<void> {
  const { error } = await supabase.rpc("admin_delete_post", { p_post_id: postId });
  if (error) throw error;
}

/** Every comment on one post regardless of the post's own visibility — admin-only. */
export async function getAdminPostComments(postId: string): Promise<PostComment[]> {
  const { data, error } = await supabase.rpc("admin_get_post_comments", { p_post_id: postId });
  if (error) throw error;
  return ((data ?? []) as Omit<CommentRow, "my_reaction">[]).map((r) => ({
    id: r.comment_id,
    postId: r.post_id,
    userId: r.user_id,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    parentCommentId: r.parent_comment_id,
    body: r.body,
    createdAt: r.created_at,
    myReaction: null,
    reactionCounts: {},
  }));
}

/** Removes any comment (not just your own) and logs it to the admin audit log — admin-only. */
export async function adminDeleteComment(commentId: string): Promise<void> {
  const { error } = await supabase.rpc("admin_delete_comment", { p_comment_id: commentId });
  if (error) throw error;
}

/** Batched comment counts for a page of posts, keyed by post id — powers the collapsed "Comments (N)" toggle without a query per post. */
export async function getPostCommentCounts(postIds: string[]): Promise<Record<string, number>> {
  if (postIds.length === 0) return {};
  const { data, error } = await supabase.rpc("get_post_comment_counts", { p_post_ids: postIds });
  if (error) throw error;
  const counts: Record<string, number> = {};
  for (const row of (data ?? []) as { post_id: string; comment_count: number }[]) {
    counts[row.post_id] = row.comment_count;
  }
  return counts;
}

/**
 * parentCommentId omitted (or null) for a top-level comment, set for a
 * reply — replies can't themselves be replied to (enforced server-side).
 * The RPC returns the raw inserted row (no profiles join), so
 * displayName/avatarUrl come back null; fill those in client-side from
 * the current user's already-known profile for optimistic display.
 */
export async function addPostComment(postId: string, body: string, parentCommentId?: string | null): Promise<PostComment> {
  const { data, error } = await supabase.rpc("add_post_comment", {
    p_post_id: postId,
    p_body: body,
    p_parent_comment_id: parentCommentId ?? null,
  });
  if (error) throw error;
  const row = data as {
    id: string;
    post_id: string;
    user_id: string;
    parent_comment_id: string | null;
    body: string;
    created_at: string;
  };
  return {
    id: row.id,
    postId: row.post_id,
    userId: row.user_id,
    displayName: null,
    avatarUrl: null,
    parentCommentId: row.parent_comment_id,
    body: row.body,
    createdAt: row.created_at,
    myReaction: null,
    reactionCounts: {},
  };
}

export async function deletePostComment(commentId: string): Promise<void> {
  const { error } = await supabase.rpc("delete_post_comment", { p_comment_id: commentId });
  if (error) throw error;
}

/** Pass reaction: null to remove the viewer's current reaction. */
export async function setCommentReaction(commentId: string, reaction: GlimpseReaction | null): Promise<void> {
  const { error } = await supabase.rpc("set_comment_reaction", { p_comment_id: commentId, p_reaction: reaction });
  if (error) throw error;
}

export async function markShared() {
  const userId = await getCurrentUserId();
  await supabase
    .from("profiles")
    .update({ shared_at: new Date().toISOString() })
    .eq("id", userId)
    .is("shared_at", null);
}

export async function updateDisplayName(name: string) {
  const userId = await getCurrentUserId();
  const trimmed = name.trim();

  const { data, error } = await supabase
    .from("profiles")
    .update({ display_name: trimmed || null })
    .eq("id", userId)
    .select("*")
    .single();

  if (error) throw error;
  return data as Profile;
}

export type PersonalInfo = {
  firstName: string;
  lastName: string;
  dateOfBirth: string; // YYYY-MM-DD, or "" to clear
  address: string;
  phoneNumber: string;
  bio: string;
};

/**
 * All fields optional — an empty string clears that field to null rather
 * than being rejected, since nothing here is required.
 */
export async function updatePersonalInfo(info: PersonalInfo) {
  const userId = await getCurrentUserId();

  const { data, error } = await supabase
    .from("profiles")
    .update({
      first_name: info.firstName.trim() || null,
      last_name: info.lastName.trim() || null,
      date_of_birth: info.dateOfBirth || null,
      address: info.address.trim() || null,
      phone_number: info.phoneNumber.trim() || null,
      bio: info.bio.trim() || null,
    })
    .eq("id", userId)
    .select("*")
    .single();

  if (error) throw error;
  return data as Profile;
}

const AVATAR_MAX_BYTES = 5 * 1024 * 1024; // 5MB

/**
 * Uploads to the "avatars" storage bucket under "<user_id>/<filename>" (the
 * bucket's RLS policies key off that path shape — see
 * supabase/migrations/20260102000100_profile_personal_info.sql) and saves
 * the resulting public URL onto the profile.
 */
export async function uploadAvatar(file: File) {
  const userId = await getCurrentUserId();

  if (!file.type.startsWith("image/")) {
    throw new Error("Please choose an image file.");
  }
  if (file.size > AVATAR_MAX_BYTES) {
    throw new Error("Image must be under 5MB.");
  }

  const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
  const path = `${userId}/avatar-${Date.now()}.${ext}`;

  const { error: uploadErr } = await supabase.storage.from("avatars").upload(path, file, {
    cacheControl: "3600",
    upsert: false,
  });
  if (uploadErr) throw uploadErr;

  const { data: publicUrlData } = supabase.storage.from("avatars").getPublicUrl(path);

  const { data, error: updateErr } = await supabase
    .from("profiles")
    .update({ avatar_url: publicUrlData.publicUrl })
    .eq("id", userId)
    .select("*")
    .single();

  if (updateErr) throw updateErr;
  return data as Profile;
}

/**
 * Pure: given the set of plan_date strings (YYYY-MM-DD) that are "closed"
 * (reviewed_at is set) and today's date, counts consecutive closed days
 * walking backward. Today itself doesn't break the streak if it isn't
 * closed yet (the day may simply still be in progress) — it's just not
 * counted until it is.
 */
export function computeStreak(reviewedDates: Set<string>, todayISO: string): number {
  let streak = 0;
  let cursor = new Date(`${todayISO}T00:00:00`);

  if (reviewedDates.has(toISODate(cursor))) {
    streak += 1;
  }
  cursor = addDays(cursor, -1);

  while (reviewedDates.has(toISODate(cursor))) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }

  return streak;
}

const CLOSURE_BASE_POINTS = 5;
const CLOSURE_STREAK_BONUS_CAP = 10;

/**
 * Pure: today's closure bonus, given the unbroken streak going into today
 * (i.e. not counting today itself — see getStreak's timing note below).
 * Always at least the base amount, so losing a streak never drops you to
 * zero; the bonus just ramps back down with it.
 */
export function computeClosurePoints(streakBeforeToday: number): number {
  const bonus = Math.min(Math.max(streakBeforeToday, 0), CLOSURE_STREAK_BONUS_CAP);
  return CLOSURE_BASE_POINTS + bonus;
}

export type StreakPassBalance = { earned: number; used: number; available: number };

/**
 * Weekly streak passes: reviewing >=5 of 7 days in a Sunday-Saturday week
 * earns 2 passes (see the get_streak_pass_balance RPC for the week-bucketing
 * logic). Never stored as a balance — earned/used/available are all
 * computed on read from daily_plans.reviewed_at and streak_pass_uses.
 */
export async function getStreakPassBalance(): Promise<StreakPassBalance> {
  const { data, error } = await supabase.rpc("get_streak_pass_balance");
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return { earned: row?.earned ?? 0, used: row?.used ?? 0, available: row?.available ?? 0 };
}

export type StreakPassUse = {
  id: string;
  user_id: string;
  plan_id: string;
  plan_date: string;
  covered_at: string;
};

/** Spends one streak pass to cover planId's day. Never auto-applied — always an explicit user action. */
export async function useStreakPass(planId: string): Promise<StreakPassUse> {
  const todayISO = toISODate(new Date());
  const { data, error } = await supabase.rpc("use_streak_pass", { p_plan_id: planId, p_today: todayISO });
  if (error) throw error;
  return data as StreakPassUse;
}

/** Plan dates (within [startISO, endISO]) the current user has covered with a streak pass. */
export async function getStreakPassCoveredDates(startISO: string, endISO: string): Promise<Set<string>> {
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from("streak_pass_uses")
    .select("plan_date")
    .eq("user_id", userId)
    .gte("plan_date", startISO)
    .lte("plan_date", endISO);
  if (error) throw error;
  return new Set((data ?? []).map((row) => row.plan_date as string));
}

/**
 * Looks back up to 400 days for closed daily_plans and computes the current
 * streak. 400 days is a documented limit, not a real cap — a streak longer
 * than that will undercount rather than fail.
 *
 * A day counts toward streak continuity if EITHER it was explicitly closed
 * (reviewed_at set, via Today's own Close Out Day) OR every one of its
 * goals was individually handled (reviewed or postponed) — the same
 * "fully handled" rule the Calendar page's own checkmark already uses
 * (see its allCommitmentsHandled). Close Out Day only exists on Today's
 * page, for TODAY's plan — there is no way to go back and explicitly close
 * a past day, so a day whose goals were all reviewed but which rolled past
 * midnight before the user closed it would otherwise permanently break the
 * streak despite nothing actually being missed. Closure points and
 * Tomorrow-unlocking still require the real explicit close — this only
 * widens what counts for the streak NUMBER, matching what the Calendar
 * already visually tells the user is "done."
 *
 * A day covered by a streak pass (see getStreakPassCoveredDates) also
 * counts toward streak *continuity* here, same as a reviewed/handled day —
 * but none of this union ever applies to totalDaysClosed/achievements (see
 * getLifetimeStats) or to earning more passes (get_streak_pass_balance is
 * keyed to reviewed_at only) — those stay strictly tied to an explicit
 * close, this function is the streak-display number alone.
 */
export async function getStreak(): Promise<number> {
  const userId = await getCurrentUserId();
  const todayISO = toISODate(new Date());
  const windowStartISO = toISODate(addDays(new Date(), -400));

  const [{ data: plans, error: plansErr }, coveredDates] = await Promise.all([
    supabase
      .from("daily_plans")
      .select("id, plan_date, reviewed_at, cleared_at")
      .eq("user_id", userId)
      .gte("plan_date", windowStartISO)
      .lte("plan_date", todayISO),
    getStreakPassCoveredDates(windowStartISO, todayISO),
  ]);
  if (plansErr) throw plansErr;

  const reviewedDates = new Set(
    (plans ?? []).filter((p) => !!p.reviewed_at).map((p) => p.plan_date as string)
  );

  const planIds = (plans ?? []).map((p) => p.id);
  if (planIds.length > 0) {
    const { data: goals, error: goalsErr } = await supabase
      .from("goals")
      .select("id, plan_id, status, reviewed_at")
      .in("plan_id", planIds);
    if (goalsErr) throw goalsErr;

    // Same orphaned-continuation reconciliation Calendar's own
    // allCommitmentsHandled uses (see findOrphanedContinuationIds) — an
    // auto-canceled stale continuation must not read as "an unreviewed
    // goal" and wrongly deny a day that's actually fully handled.
    let goalsData = goals ?? [];
    const canceledIds = new Set(goalsData.filter((g) => g.status === "canceled").map((g) => g.id));
    if (canceledIds.size > 0) {
      const { data: edgeRows } = await supabase
        .from("goal_reschedules")
        .select("from_goal_id, materialized_goal_id")
        .eq("materialized", true)
        .in("materialized_goal_id", Array.from(canceledIds));
      const edges = edgeRows ?? [];
      if (edges.length > 0) {
        const sourceIds = [...new Set(edges.map((e) => e.from_goal_id))];
        const { data: sourceRows } = await supabase.from("goals").select("id, status").in("id", sourceIds);
        const sourceStatusById = new Map((sourceRows ?? []).map((g) => [g.id, g.status as string]));
        const orphanIds = findOrphanedContinuationIds(edges, sourceStatusById);
        if (orphanIds.size > 0) {
          goalsData = goalsData.filter((g) => !orphanIds.has(g.id));
        }
      }
    }

    const goalsByPlanId = new Map<string, typeof goalsData>();
    for (const g of goalsData) {
      const list = goalsByPlanId.get(g.plan_id) ?? [];
      list.push(g);
      goalsByPlanId.set(g.plan_id, list);
    }

    for (const plan of plans ?? []) {
      if (reviewedDates.has(plan.plan_date)) continue;
      if (plan.cleared_at) {
        reviewedDates.add(plan.plan_date);
        continue;
      }
      const planGoals = goalsByPlanId.get(plan.id) ?? [];
      if (planGoals.length > 0 && planGoals.every((g) => g.status === "postponed" || !!g.reviewed_at)) {
        reviewedDates.add(plan.plan_date);
      }
    }
  }

  for (const d of coveredDates) reviewedDates.add(d);

  return computeStreak(reviewedDates, todayISO);
}

export type OverdueSummary = {
  count: number;
  oldestDate: string | null;
};

export type OverdueDay = {
  date: string;
  goalCount: number;
};

/**
 * Past days that were planned (submitted) but never reviewed/closed. These
 * can't be reviewed retroactively — /standup/date/[date] is view-only for
 * past days — so this exists purely to flag the gap; the user's only
 * recourse for anything still worth pursuing is re-attempting (rescheduling)
 * individual goals forward from that day's view-only page.
 *
 * A day drops out of this list once every one of its goals has either been
 * reviewed or re-attempted (rescheduled forward, which sets status to
 * "postponed" but never touches reviewed_at), once it's been manually
 * cleared via the "Clear this day" button, or once it's been covered by a
 * streak pass — matches the Calendar page's "Missed"/"Cleared"/"Covered"
 * distinction, so all three stay consistent.
 */
export async function getOverdueDays(todayISO: string): Promise<OverdueDay[]> {
  const userId = await getCurrentUserId();

  const [{ data: candidatePlans, error: plansErr }, coveredDates] = await Promise.all([
    supabase
      .from("daily_plans")
      .select("id, plan_date")
      .eq("user_id", userId)
      .eq("status", "submitted")
      .is("reviewed_at", null)
      .is("cleared_at", null)
      .lt("plan_date", todayISO)
      .order("plan_date", { ascending: true }),
    getStreakPassCoveredDates("0001-01-01", todayISO),
  ]);

  if (plansErr) throw plansErr;
  const plans = (candidatePlans ?? []).filter((p) => !coveredDates.has(p.plan_date as string));
  if (plans.length === 0) return [];

  const { data: goalsData, error: goalsErr } = await supabase
    .from("goals")
    .select("plan_id, status, reviewed_at")
    .in(
      "plan_id",
      plans.map((p) => p.id)
    );

  if (goalsErr) throw goalsErr;
  const goals = goalsData ?? [];

  return plans
    .filter((plan) => {
      const planGoals = goals.filter((g) => g.plan_id === plan.id);
      if (planGoals.length === 0) return true;
      return !planGoals.every((g) => g.status === "postponed" || !!g.reviewed_at);
    })
    .map((plan) => ({
      date: plan.plan_date as string,
      goalCount: goals.filter((g) => g.plan_id === plan.id).length,
    }));
}

export async function getOverdueSummary(todayISO: string): Promise<OverdueSummary> {
  const days = await getOverdueDays(todayISO);
  return {
    count: days.length,
    oldestDate: days.length > 0 ? days[0].date : null,
  };
}

/**
 * ✅ UPDATED GATING LOGIC:
 * Allow planning if:
 * 1. No plan exists for prev day (first time use), OR
 * 2. Prev day plan has no goals (nothing to review), OR
 * 3. Prev day plan is reviewed (reviewed_at is set), OR
 * 4. Prev day was covered by a streak pass applied in advance -- a
 *    pass-covered day closes itself the moment it becomes "today" (see
 *    Today page's dayClosed), so planning ahead must unlock the same way
 *    a genuine review would.
 */
export async function isPrevDayReviewedForPlan(planDateISO: string) {
  const userId = await getCurrentUserId();

  const planDate = new Date(`${planDateISO}T00:00:00`);
  const prevDateISO = toISODate(addDays(planDate, -1));

  const { data: plan, error } = await supabase
    .from("daily_plans")
    .select("id, reviewed_at")
    .eq("user_id", userId)
    .eq("plan_date", prevDateISO)
    .maybeSingle();

  if (error) throw error;

  // If no plan existed on prev day, allow (no gating)
  if (!plan) return true;
  if (plan.reviewed_at) return true;

  const coveredDates = await getStreakPassCoveredDates(prevDateISO, prevDateISO);
  if (coveredDates.has(prevDateISO)) return true;

  // Check if prev day has any goals
  const { data: goals, error: goalsErr } = await supabase
    .from("goals")
    .select("id")
    .eq("plan_id", plan.id)
    .limit(1);

  if (goalsErr) throw goalsErr;

  // If no goals exist for prev day, allow (nothing to review)
  if (!goals || goals.length === 0) return true;

  // If goals exist and none of the above applied, require reviewed_at.
  return false;
}

/**
 * ✅ COMPAT EXPORT:
 * Your Tomorrow pages import `isYesterdayReviewed()` with no args.
 * We map that to "is the previous day reviewed for TOMORROW's plan?"
 */
export async function isYesterdayReviewed() {
  const tomorrowISO = toISODate(addDays(new Date(), 1));
  return isPrevDayReviewedForPlan(tomorrowISO);
}

/**
 * ✅ RESCHEDULE (store intent; materialize on target day open)
 */
export async function rescheduleGoalToDate(params: {
  goal: Goal;
  toDateISO: string;
  reason?: string;
}) {
  const userId = await getCurrentUserId();
  // TASK-RESCHEDULE-16: checked before anything is written.
  if (await isAlreadyMovedThere(supabase, params.goal.id, params.toDateISO)) return;
  const fromDateISO = await planDateOf(supabase, params.goal.plan_id, toISODate(new Date()));

  // Steps 1+2 run concurrently rather than sequentially — neither reads
  // the other's result, and a mid-way failure already left the same
  // "postponed but no intent recorded" possibility either way (if step 2
  // ever failed after step 1 succeeded under the old sequential code, this
  // is the same broken state), so parallelizing doesn't add a new failure
  // mode, just cuts the round-trip time roughly in half.
  const [{ error: statusErr }, { error: logErr }] = await Promise.all([
    // 1) mark old goal postponed — a raw update, not updateGoalStatus(),
    // since that would also log its own "Status changed to Rescheduled"
    // timeline entry, duplicating the more detailed "Rescheduled to
    // <date> — <reason>" entry logged via logGoalEvent below.
    supabase.from("goals").update({ status: "postponed" }).eq("id", params.goal.id),
    // 2) store intent + snapshot
    supabase.from("goal_reschedules").insert({
      user_id: userId,
      from_goal_id: params.goal.id,
      to_goal_id: params.goal.id, // legacy keep
      from_date: fromDateISO,
      to_date: params.toDateISO,
      reason: (params.reason ?? "").trim() || null,

      materialized: false,
      materialized_goal_id: null,
      snapshot_title: params.goal.title,
      snapshot_details: params.goal.details ?? null,
      snapshot_priority:
        typeof (params.goal as any).priority === "number"
          ? (params.goal as any).priority
          : 3,
    }),
  ]);
  if (statusErr) throw statusErr;
  if (logErr) throw logErr;

  const reason = (params.reason ?? "").trim();
  // Not awaited — see updateGoalStatus's own comment on logGoalEvent.
  logGoalEvent(
    params.goal.id,
    "rescheduled",
    `Rescheduled to ${formatDateDisplay(params.toDateISO)}${reason ? ` — "${reason}"` : ""}`
  );

  // 3) If rescheduled to tomorrow, ensure it appears quickly by opening tomorrow plan
  const tomorrowISO = toISODate(addDays(new Date(), 1));
  if (params.toDateISO === tomorrowISO) {
    await getOrCreatePlan(tomorrowISO); // materializes via RPC
  }
}