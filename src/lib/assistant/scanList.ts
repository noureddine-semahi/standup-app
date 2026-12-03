// Turns the model's reading of a photo/screenshot of a list into clean
// checklist item texts. Pure functions so the cleanup rules are unit-testable
// without a provider call.

export const SCAN_MAX_ITEMS = 100;
export const SCAN_MAX_ITEM_LENGTH = 200;

export const SCAN_LIST_PROMPT = [
  "The image is a photo or screenshot of a list (shopping list, to-do list, notes, a handwritten page, a chat message, etc.).",
  "Extract every list item, in the order they appear, as a JSON array of strings.",
  "Rules: one string per item; keep the original wording and language; do not translate, summarize or invent items;",
  "drop bullets, numbering, checkbox glyphs and crossed-out/already-checked marks (still include the item text);",
  "ignore titles, dates, UI chrome and anything that is not a list item; if a quantity belongs to an item keep it in that item (e.g. \"Milk x2\").",
  "If the image contains no list, return [].",
  "Reply with ONLY the JSON array, no prose, no code fences.",
].join(" ");

// Leading list decoration: -, *, •, ◦, ▪, ☐, ☑, ✓, [ ], [x], "1.", "2)", "a)".
const LEADING_MARKER = /^\s*(?:[-*•◦▪‣·–—☐☑☒✓✔✗✘]+|\[[ xX✓]?\]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s+/;

function cleanItem(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let s = raw.replace(/\s+/g, " ").trim();
  // Strip decoration repeatedly ("- [ ] milk").
  for (let i = 0; i < 3; i++) {
    const next = s.replace(LEADING_MARKER, "").trim();
    if (next === s) break;
    s = next;
  }
  return s.slice(0, SCAN_MAX_ITEM_LENGTH).trim();
}

/** Cleans a list of raw item texts (strips bullets/checkbox glyphs, trims, drops blanks and non-strings, de-duplicates case-insensitively, caps count and length). */
export function normalizeItemList(candidates: unknown): string[] {
  if (!Array.isArray(candidates)) return [];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const c of candidates) {
    const item = cleanItem(c);
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length >= SCAN_MAX_ITEMS) break;
  }
  return items;
}

/** Parses the model's reply (a JSON array, possibly fenced, or plain lines as a fallback) into de-duplicated item texts. */
export function parseScannedItems(reply: string): string[] {
  const text = (reply ?? "").trim();
  if (!text) return [];

  let candidates: unknown[] | null = null;

  const unfenced = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = unfenced.indexOf("[");
  const end = unfenced.lastIndexOf("]");
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(unfenced.slice(start, end + 1));
      if (Array.isArray(parsed)) candidates = parsed;
    } catch {
      // fall through to the line-based fallback
    }
  }
  if (!candidates) candidates = unfenced.split(/\r?\n/);
  return normalizeItemList(candidates);
}
