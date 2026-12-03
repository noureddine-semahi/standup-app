import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { computeUsageState, hasUsesRemaining, remainingUses, ASSISTANT_FREE_CAP } from "@/lib/assistant/usage";
import { getActiveProvider, getProviderApiKeyEnvVar, readImage } from "@/lib/assistant/providers";
import { parseScannedItems, SCAN_LIST_PROMPT } from "@/lib/assistant/scanList";

// Reads a photo/screenshot of a list and returns the item texts. Nothing is
// saved here: the client shows the result for review, then adds the items it
// keeps. Shares the assistant's auth and free-use cap, since it is the same
// kind of paid model call.

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
// Vercel's request body limit is ~4.5MB; the client downsizes to well under this.
const MAX_BASE64_CHARS = 4_000_000;

export async function POST(req: NextRequest) {
  const provider = getActiveProvider();
  const apiKeyEnvVar = getProviderApiKeyEnvVar(provider);
  const apiKey = process.env[apiKeyEnvVar];
  if (!apiKey) {
    return NextResponse.json({ message: `Scanning isn't configured yet — no ${apiKeyEnvVar} is set on the server.` }, { status: 503 });
  }

  const accessToken = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!accessToken) return NextResponse.json({ message: "Not signed in." }, { status: 401 });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.json({ message: "Server misconfigured (missing Supabase env vars)." }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData.user) return NextResponse.json({ message: "Not signed in." }, { status: 401 });
  const userId = userData.user.id;

  let body: { imageBase64?: string; mimeType?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: "Invalid request." }, { status: 400 });
  }

  const imageBase64 = (body.imageBase64 ?? "").replace(/^data:[^;]+;base64,/, "");
  const mimeType = body.mimeType ?? "";
  if (!imageBase64 || !ALLOWED_MIME.has(mimeType) || !/^[A-Za-z0-9+/=]+$/.test(imageBase64)) {
    return NextResponse.json({ message: "Please send a JPEG, PNG or WebP image." }, { status: 400 });
  }
  if (imageBase64.length > MAX_BASE64_CHARS) {
    return NextResponse.json({ message: "That image is too large. Try a smaller photo or a cropped screenshot." }, { status: 413 });
  }

  const { data: profile, error: profileErr } = await supabase
    .from("profiles")
    .select("assistant_uses_this_period, assistant_period_reset_at")
    .eq("id", userId)
    .single();
  if (profileErr) return NextResponse.json({ message: profileErr.message }, { status: 500 });

  const usage = computeUsageState(profile, new Date());
  if (usage.didReset) {
    await supabase
      .from("profiles")
      .update({ assistant_uses_this_period: usage.uses, assistant_period_reset_at: usage.resetAt })
      .eq("id", userId);
  }
  if (!hasUsesRemaining(usage.uses)) {
    return NextResponse.json(
      {
        message: `You've used all ${ASSISTANT_FREE_CAP} free assistant actions for this period. It resets ${new Date(usage.resetAt).toLocaleDateString()}.`,
        remaining: 0,
      },
      { status: 429 }
    );
  }

  let reply: string;
  try {
    reply = await readImage(provider, apiKey, SCAN_LIST_PROMPT, imageBase64, mimeType);
  } catch (e) {
    return NextResponse.json({ message: e instanceof Error ? e.message : "Couldn't read that image." }, { status: 502 });
  }

  const items = parseScannedItems(reply);
  // Only a scan that found something counts against the cap.
  if (items.length === 0) return NextResponse.json({ items, remaining: remainingUses(usage.uses) });

  const newUses = usage.uses + 1;
  await supabase.from("profiles").update({ assistant_uses_this_period: newUses }).eq("id", userId);
  return NextResponse.json({ items, remaining: remainingUses(newUses) });
}
