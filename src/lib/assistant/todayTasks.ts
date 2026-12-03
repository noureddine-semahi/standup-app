// Read-only fetch of the signed-in user's tasks for their local day. Deliberately NOT getOrCreatePlan/getPlanWithGoals:
// those create the plan and materialise reschedules, and a presentation must never write.

import { supabase } from "@/lib/supabase/client";
import { getCurrentUserId, toISODate, type GoalStatus } from "@/lib/supabase/db";

export type PresentedTask = {
  id: string;
  title: string;
  status: GoalStatus;
  timeOfDay: string | null;
};

export async function loadTodaysTasks(date: Date = new Date()): Promise<PresentedTask[]> {
  const userId = await getCurrentUserId();
  const { data: plan, error: planErr } = await supabase
    .from("daily_plans")
    .select("id")
    .eq("user_id", userId)
    .eq("plan_date", toISODate(date))
    .maybeSingle();
  if (planErr) throw planErr;
  if (!plan) return [];
  const { data, error } = await supabase
    .from("goals")
    .select("id,title,status,sort_order,time_of_day,is_all_day")
    .eq("plan_id", plan.id)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((g) => ({
    id: g.id as string,
    title: g.title as string,
    status: g.status as GoalStatus,
    timeOfDay: g.is_all_day ? null : ((g.time_of_day as string | null) ?? null),
  }));
}
