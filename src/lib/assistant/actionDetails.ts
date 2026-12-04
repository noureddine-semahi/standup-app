// STAN-SAFETY-15: checkAction decides whether the words ask for this kind of action on this task. These checks compare
// every detail the model filled in with the words as well: a status, a date, a field or a checklist item it was not
// told waits for a tap, and a checklist request never finishes its Task unless finishing the Task was asked for.
import { parseDatePhrase } from "@/lib/assistant/navigation";
import { asksForPending, checkAction, mentions, normalize, type GuardGoal, type GuardInput, type ToolInput, type Verdict } from "@/lib/assistant/intentGuard";

const has = (text: string, alternatives: string) => new RegExp(`\\b(?:${alternatives})\\b`).test(text);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ── finishing a whole Task ──

const DONE = "(?:done|complete|completed|finished|closed|completad[oa]|terminad[oa]|hech[oa])";
const FINISH = "(?:complete|completed|finish|finished|close|closed|done with|completa|completar|complete|termina|terminar|termine)";
const EVERYTHING = "all|everything|every|whole|entire|todo|todos|todas";
const NOT_FINISH = /\b(?:dont|do not|didnt|did not|havent|have not|without|never|not|no) (?:\w+ ){0,2}?(?:complet\w*|finish\w*|clos\w*|done|termin\w*|mark\w*|marc\w*)/;

/** True only when the words ask to finish the Task itself, not just things on its list. */
export function asksToComplete(message: string, title: string): boolean {
  const text = normalize(message);
  if (NOT_FINISH.test(text)) return false;
  const name = normalize(title);
  // The Task: called a task or goal, or by its own name -- but not "milk on Groceries", and not "the groceries list".
  const task = `(?<!\\b(?:on|from|in|off|en|de) (?:the |my |la |el )?)(?:task|goal|whole thing|tarea|objetivo${name ? `|${escape(name)}` : ""})(?! (?:list|items?|checklist|lista))`;
  const det = "(?:(?:the|my|this|that|whole|entire|la|el|mi|esta|este) )*";
  const patterns = [
    `\\b${FINISH} (?:off |out |up )?${det}${task}\\b`,
    `\\b(?:mark|set|marca|marcar) ${det}${task} (?:(?:as|como) )?${DONE}\\b`,
    `\\b${task} (?:(?:is|as|esta|como) )?${DONE}\\b`,
  ];
  // "check everything and mark it done": with the whole list already spoken for, "it" can only be the Task.
  if (has(text, EVERYTHING)) {
    patterns.push(`\\b(?:mark|set) (?:it|that) (?:as )?${DONE}\\b`, `\\band (?:complete|finish|close) it\\b`, `\\bmarcal[ao] como ${DONE}\\b`);
  }
  return patterns.some((p) => new RegExp(p).test(text));
}

// ── a status ──

const STATUS: Record<string, string> = {
  completed: "complet\\w*|done|finish\\w*|termin\\w*|hech[oa]",
  in_progress: "start\\w*|begin\\w*|began|in progress|working on|empec\\w*|empiez\\w*|comienz\\w*|comenz\\w*|en progreso|en curso",
  blocked: "block\\w*|stuck|bloque\\w*|atascad[oa]",
  canceled: "cancel\\w*",
  missed: "miss\\w*|skip\\w*|didnt|did not|perdi\\w*|no (?:hice|fui|pude)",
  not_started: "reset|undo|pending|not started|pendiente|sin empezar",
};

function statusMatches(status: string, text: string): boolean {
  if (status === "not_started") return asksForPending(text) || has(text, STATUS.not_started);
  if (status === "completed" && NOT_FINISH.test(text) && !has(text, "mark\\w*|marc\\w*")) return false;
  return !!STATUS[status] && has(text, STATUS[status]);
}

// ── a date ──

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** The days the words name. Those after "to", "until", "on"... win, so "from tomorrow to Monday" means Monday. */
export function statedDates(message: string, todayISO: string): string[] {
  const iso = message.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [];
  if (iso.length) return iso;
  const text = normalize(message).replace(/\b(tomorrow|today)s\b/g, "$1");
  if (has(text, "day after tomorrow|pasado manana")) return [addDays(todayISO, 2)];
  const inDays = /\b(?:in|en) (\d{1,2}) (?:days?|dias?)\b/.exec(text);
  if (inDays) return [addDays(todayISO, Number(inDays[1]))];
  const words = text.replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/g, "$1").split(" ");
  const found: { date: string; destination: boolean }[] = [];
  for (let start = 0; start < words.length; ) {
    let used = 0;
    for (let length = Math.min(4, words.length - start); length > 0 && !used; length--) {
      const phrase = words.slice(start, start + length);
      if (/^(?:to|until|till|for|on|the|al|a|para|el|de|in|en)$/.test(phrase[0])) continue;
      const date = parseDatePhrase(phrase.join(" "), todayISO);
      if (!date) continue;
      const before = words.slice(Math.max(0, start - 2), start).join(" ");
      found.push({ date, destination: /\b(?:to|until|till|for|on|al|a|para|el)(?: next| the)?$/.test(before) });
      used = length;
    }
    start += used || 1;
  }
  const ordinal = /\bthe (\d{1,2})(?:st|nd|rd|th)\b/.exec(normalize(message));
  if (!found.length && ordinal) {
    for (let i = 0; i < 62; i++) if (Number(addDays(todayISO, i).slice(8)) === Number(ordinal[1])) return [addDays(todayISO, i)];
  }
  const destinations = found.filter((f) => f.destination);
  return (destinations.length ? destinations : found).map((f) => f.date);
}

// ── edited fields ──

function timeMatches(value: string, text: string): boolean {
  if (value === "") return has(text, "remove|clear|delete|no|quita\\w*|borra\\w*") && has(text, "time|hora");
  const m = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!m) return false;
  const hour = Number(m[1]);
  if (has(text, "noon|midday|mediodia")) return hour === 12;
  if (has(text, "midnight|medianoche")) return hour === 0;
  const said = new Set((text.match(/\d+/g) ?? []).map(Number));
  const pm = /\d ?pm\b|\bp m\b|\btarde\b|\bnoche\b/.test(text);
  const am = /\d ?am\b|\ba m\b/.test(text);
  if ((pm && hour < 12) || (am && hour >= 12)) return false;
  return said.has(hour) || said.has(hour % 12 || 12) || said.has(Number(`${hour % 12 || 12}${m[2]}`)) || said.has(Number(`${hour}${m[2]}`));
}

const PRIORITY_WORDS = "priority|prioridad|p[1-5]|urgent|urgente|important|importante";

function priorityMatches(value: unknown, text: string): boolean {
  if (!has(text, PRIORITY_WORDS)) return false;
  const said = /\bp ?([1-5])\b|\b(?:priority|prioridad) (?:to |of |a )?([1-5])\b/.exec(text);
  return !said || Number(said[1] ?? said[2]) === Number(value);
}

function editMatches(input: ToolInput, text: string): boolean {
  const checks: [unknown, () => boolean][] = [
    [input.title, () => has(text, "rename|change|edit|call|title|name|renombra\\w*|cambia\\w*|titulo|nombre|llama\\w*") && mentions(text, String(input.title))],
    [input.priority, () => priorityMatches(input.priority, text)],
    [input.time_of_day, () => timeMatches(String(input.time_of_day), text)],
    [input.all_day, () => has(text, "all day|todo el dia")],
    [input.link_url, () => (input.link_url === "" ? has(text, "remove|clear|delete|quita\\w*|borra\\w*") && has(text, "link|url|enlace") : has(text, "link|url|enlace|http\\w*|www"))],
  ];
  return checks.every(([value, ok]) => value === undefined || value === null || value === false || ok());
}

// ── a checklist ──

const LIST_ACTIONS: Record<string, string> = {
  missing: "missing|couldnt find|could not find|cant find|out of stock|sold out|falta|faltan|no encontre|no habia",
  uncheck: "uncheck\\w*|untick\\w*|unmark\\w*|pending|not (?:done|bought)|desmarca\\w*|pendiente",
  remove: "remove\\w*|delete\\w*|take off|get rid|quita\\w*|borra\\w*|elimina\\w*",
  add: "add|adds|added|also need|we need|i need|include|put|anade|anadir|agrega\\w*|necesit\\w*",
  check: "check|checked|tick|ticked|got|bought|picked up|grabbed|cross\\w* off|compre|compramos|consegui",
};
const PLAIN_CHECK = "mark\\w*|done|complete\\w*|finish\\w*|marca\\w*|completa\\w*|termin\\w*|tengo|everything";

function checklistMatches(input: ToolInput, text: string): boolean {
  const action = String(input.action);
  const named = Object.keys(LIST_ACTIONS).filter((a) => has(text, LIST_ACTIONS[a]));
  // Two different things asked at once: the model can only do one, so the user sees which before it happens.
  if (named.length > 1) return false;
  if (named.length === 1 ? named[0] !== action : !(action === "check" && has(text, PLAIN_CHECK))) return false;
  const items = Array.isArray(input.items) ? input.items : [];
  if (items.length === 0) return input.all === true && has(text, EVERYTHING);
  return items.every((item) => mentions(text, String(item)));
}

export type Review = { verdict: Verdict; input: ToolInput; leftOpen: boolean };

/** The whole decision: whether the proposed action may run, and the input it may run with. */
export function reviewAction(request: GuardInput & { todayISO: string }): Review {
  const { tool, goals, history, todayISO } = request;
  let { message } = request;
  const input: ToolInput = { ...request.input };
  const asked = !!history && history.assistant.includes("?");
  const words = normalize(asked ? `${history!.user} ${message}` : message);
  const goal: GuardGoal | undefined = goals.find((g) => g.id === input.goal_id);

  let leftOpen = false;
  if (tool === "edit_checklist") {
    if (input.complete_goal && !asksToComplete(words, goal?.title ?? "")) {
      delete input.complete_goal;
      leftOpen = true;
    }
    // "...but don't complete the task" is a limit on the request, not a reason to refuse the rest of it.
    message = normalize(message).replace(/\b(?:but |and )?(?:dont|do not|without) (?:mark\w*|complet\w*|finish\w*|clos\w*)\b.*$/, "").trim();
  }
  // An unasked priority would also push another Task down from P1.
  if (tool === "add_goal" && input.priority !== undefined && !priorityMatches(input.priority, words)) delete input.priority;

  let verdict = checkAction({ ...request, message, input });
  if (verdict !== "run") return { verdict, input, leftOpen };

  const dates = () => statedDates(asked ? `${history!.user} . ${request.message}` : request.message, todayISO);
  let matches = true;
  if (tool === "update_goal_status") {
    matches = statusMatches(String(input.status), words);
    // Naming something on the list ("mark the milk done") is not asking to finish the Task that holds it.
    const item = (goal?.checklist ?? []).some((i) => normalize(i.text) !== normalize(goal!.title) && mentions(words, i.text));
    if (item && !asksToComplete(words, goal!.title) && input.status === "completed") matches = false;
  } else if (tool === "reschedule_goal") matches = dates().includes(String(input.to_date_iso));
  else if (tool === "move_goal_to_backlog") matches = has(words, "backlog|unschedule|someday|algun dia") || dates().length === 0;
  else if (tool === "edit_goal") matches = editMatches(input, words);
  else if (tool === "edit_checklist") matches = checklistMatches(input, words);
  else if (tool === "add_goal" && input.date_iso) matches = dates().length === 0 || dates().includes(String(input.date_iso));
  if (!matches) verdict = "confirm";
  return { verdict, input, leftOpen };
}
