// One photo or screenshot of a list -> the item texts read from it. Resizes in the browser, asks /api/checklist-scan,
// and saves nothing. Shared by a Task's "Scan a list" and by task import.
import { supabase } from "@/lib/supabase/client";
import { resizeImageForScan } from "@/lib/imageResize";

export type ScanMessages = { failed: string; timeout: string };

export async function scanListImage(file: File, messages: ScanMessages): Promise<string[]> {
  // Never spin forever: each slow step (auth lock, resize, model call) gets a deadline.
  const withDeadline = <T,>(p: Promise<T>, ms: number): Promise<T> =>
    Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(messages.timeout)), ms))]);
  const {
    data: { session },
  } = await withDeadline(supabase.auth.getSession(), 8000);
  if (!session?.access_token) throw new Error(messages.failed);
  // A file the browser cannot decode would otherwise surface as the browser’s own technical message.
  const readable = resizeImageForScan(file).catch(() => {
    throw new Error(messages.failed);
  });
  const { base64, mimeType } = await withDeadline(readable, 15000);
  const res = await withDeadline(
    fetch("/api/checklist-scan", {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ imageBase64: base64, mimeType }),
    }),
    60000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message ?? messages.failed);
  return Array.isArray(data.items) ? data.items : [];
}
