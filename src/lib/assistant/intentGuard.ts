// STAN-SAFETY-14: the model proposes an action; these checks decide whether the user's own words allow it.
// run     -- the message asks for this kind of action and plainly names the task.
// confirm -- it asks for the action, but which task is a guess: nothing happens without a tap.
// refuse  -- nothing in the message asks for it (a mis-heard word, small talk, a question): nothing happens.

export type ToolInput = Record<string, string | number | boolean | string[] | null | undefined>;
export type GuardGoal = { id: string; title: string; checklist?: { text: string }[] };
export type Verdict = "run" | "confirm" | "refuse";
export type GuardInput = {
  tool: string;
  input: ToolInput;
  message: string;
  goals: GuardGoal[];
  history?: { user: string; assistant: string };
  /** The task changed by the immediately preceding request, which is what "it" may refer to. */
  recentGoalId?: string;
};

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const words = (alternatives: string) => new RegExp(`\\b(?:${alternatives})\\b`);

const INTENT: Record<string, RegExp> = {
  add_goal: words(
    "add|create|new task|new goal|remind me|schedule|put|make a|set up|include|i need to|i have to|i want to|i gotta|plan to|anade|anadir|agrega|agregar|crea|crear|recuerdame|apunta|programa|pon|tengo que|necesito|quiero"
  ),
  update_goal_status: words(
    "mark|set|change|put|reset|undo|move it back|back to|complete|completed|completes|done|finish|finished|start|started|begin|began|working on|in progress|pending|not started|block|blocked|stuck|cancel|cancelled|canceled|skip|skipped|miss|missed|didnt|did not|marca\\w*|completa\\w*|complete|termine|termina\\w*|hecho|hecha|empece|empieza\\w*|comienza\\w*|bloquea\\w*|cancela\\w*|perdi|pendiente|sin empezar|pon\\w*|cambia\\w*|devuelve\\w*"
  ),
  reschedule_goal: words(
    "reschedule|rescheduled|move|push|postpone|delay|defer|shift|put|mueve\\w*|mover|reprograma\\w*|pospon\\w*|aplaza\\w*|pasa\\w*|cambia\\w*"
  ),
  move_goal_to_backlog: words("backlog|unschedule|someday|postpone|not sure|desprograma\\w*|algun dia|no estoy segur[oa]"),
  edit_checklist: words(
    "check|checked|uncheck|tick|untick|mark|got|bought|picked up|add|remove|delete|missing|couldnt find|could not find|out of stock|done|complete|completed|finish|finished|pending|marca\\w*|desmarca\\w*|compre|consegui|quita\\w*|borra\\w*|elimina\\w*|anade\\w*|agrega\\w*|falta\\w*|no encontre|completa\\w*|termine"
  ),
  edit_goal: words(
    "rename|change|edit|set|update|make|priority|p[1-5]|time|all day|link|call it|cambia\\w*|renombra\\w*|edita\\w*|actualiza\\w*|pon\\w*|prioridad|hora|enlace|todo el dia"
  ),
  add_goal_note: words("note|jot|write down|nota|anota\\w*|apunta\\w*"),
  remove_goal: words("remove|delete|get rid|erase|trash|elimina\\w*|borra\\w*|quita\\w*"),
  close_day: /\b(?:close|finish|end|complete|wrap up|done with|cierra\w*|cerrar|termina\w*|finaliza\w*)\b.*\b(?:day|today|dia|hoy)\b/,
  reopen_day: /\breopen\b|\bopen\b.*\b(?:day|today)\b.*\bagain\b|\breabr\w*/,
  save_plan: /\b(?:save|guarda\w*)\b.*\b(?:plan|tomorrow|it|manana)\b/,
  submit_plan: /\bsubmit\b|\bsend\b.*\bplan\b|\benvia\w*\b.*\bplan\b/,
};

// "Did I finish the gym?" and "don't delete it" contain action words without asking for anything.
const ASKING = /^(?:did|have i|has|is|are|was|were|what|when|why|how|which|do i|should|am i)\b/;
const FORBIDDING = /\b(?:dont|do not|never|no)\s+(?:mark|set|add|create|move|delete|remove|cancel|complete|finish|reschedule|change|close|submit|save|check|marques|borres|elimines|muevas|canceles)\b/;

export function hasIntent(tool: string, message: string): boolean {
  const text = normalize(message);
  return !!INTENT[tool] && !ASKING.test(text) && !FORBIDDING.test(text) && INTENT[tool].test(text);
}

const PENDING_TARGET = /\b(?:to|as|a|como|en) (?:pending|not started|pendiente|sin empezar)\b|\b(?:pending|not started|pendiente|sin empezar)(?: again| please| por favor| otra vez)?$/;

/** True when the words say where the task should end up: pending, which the app stores as not_started. */
export function asksForPending(message: string): boolean {
  return PENDING_TARGET.test(normalize(message));
}

const FILLER = new Set(
  "a an the to my for of on in at and or with it that this task goal one please me i el la los las un una de del en y o mi para con tarea".split(" ")
);
// Words that are as likely to be the command as part of a title ("finish report"): they count for little.
const COMMAND = new Set(
  "add mark set put move change check done finish complete start cancel delete remove save submit close open note back pending today tomorrow".split(" ")
);
const stem = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);

function nameScore(name: string, text: string, said: Set<string>): number {
  const phrase = normalize(name);
  if (!phrase) return 0;
  if (` ${text} `.includes(` ${phrase} `)) return 1000 + phrase.length;
  const all = phrase.split(" ").filter((w) => !FILLER.has(w));
  const hits = all.filter((w) => said.has(stem(w)));
  const strong = hits.filter((w) => !COMMAND.has(w)).length;
  return strong * 10 + (hits.length - strong);
}

/** True when the words include the name, or at least one of its telling words. */
export function mentions(message: string, name: string): boolean {
  const text = normalize(message);
  return nameScore(name, text, new Set(text.split(" ").map(stem))) >= 10;
}

function scores(goals: GuardGoal[], message: string, withItems: boolean): Map<string, number> {
  const text = normalize(message);
  const said = new Set(text.split(" ").map(stem));
  return new Map(
    goals.map((g) => {
      const names = [g.title, ...(withItems ? (g.checklist ?? []).map((i) => i.text) : [])];
      return [g.id, Math.max(0, ...names.map((n) => nameScore(n, text, said)))];
    })
  );
}

function namesOnly(goalId: string, goals: GuardGoal[], message: string, withItems: boolean): boolean {
  const all = scores(goals, message, withItems);
  const mine = all.get(goalId) ?? 0;
  return mine >= 10 && [...all].every(([id, s]) => id === goalId || s < mine);
}

const REFERS_BACK = /\b(?:it|that|this one|that one|eso|esa|ese)\b|\b(?:pon|marca|mueve|cambia|completa|cancela|devuelve|reprograma|borra|elimina)(?:lo|la)\b/;
const YES = /^(?:yes|yeah|yep|yup|sure|correct|ok|okay|do it|please do|si|claro|vale)\b/;

const DAY_ACTIONS = new Set(["close_day", "reopen_day", "save_plan", "submit_plan"]);

export function checkAction({ tool, input, message, goals, history, recentGoalId }: GuardInput): Verdict {
  if (!INTENT[tool]) return "refuse";
  const text = normalize(message);
  const now = hasIntent(tool, message) || (tool === "update_goal_status" && asksForPending(message));
  // The previous request only counts while the Assistant is still asking about it.
  const asked = !!history && history.assistant.includes("?") && hasIntent(tool, history.user);

  if (tool === "add_goal" || DAY_ACTIONS.has(tool)) return now ? "run" : asked ? "confirm" : "refuse";

  const goalId = String(input.goal_id ?? "");
  if (!goals.some((g) => g.id === goalId)) return "refuse";
  const withItems = tool === "edit_checklist";
  const named = namesOnly(goalId, goals, message, withItems);

  if (now) {
    if (named) return "run";
    const nothingNamed = [...scores(goals, message, withItems).values()].every((s) => s < 10);
    return nothingNamed && recentGoalId === goalId && REFERS_BACK.test(text) ? "run" : "confirm";
  }
  if (!asked) return "refuse";
  if (named) return "run"; // "which one?" -- "the cottage one"
  return YES.test(text) || namesOnly(goalId, goals, history!.user, withItems) ? "confirm" : "refuse";
}

const STATUS_WORDS: Record<string, string> = { not_started: "not started", in_progress: "in progress" };

function describeEdit(input: ToolInput): string {
  const parts = [
    input.title !== undefined && `rename to "${input.title}"`,
    input.priority !== undefined && `priority P${input.priority}`,
    input.time_of_day !== undefined && (input.time_of_day ? `time ${input.time_of_day}` : "clear the time"),
    input.all_day === true && "all day",
    input.link_url !== undefined && (input.link_url ? `link ${input.link_url}` : "remove the link"),
  ];
  return parts.filter(Boolean).join(", ") || "no changes";
}

/** What a tap would do, in words, so the user can judge it. */
export function describeAction(tool: string, input: ToolInput, goals: GuardGoal[]): string {
  const title = `"${goals.find((g) => g.id === input.goal_id)?.title ?? "this task"}"`;
  switch (tool) {
    case "add_goal":
      return `Add "${input.title}"${input.date_iso ? ` on ${input.date_iso}` : ""}?`;
    case "update_goal_status":
      return `Mark ${title} as ${STATUS_WORDS[String(input.status)] ?? input.status}?`;
    case "reschedule_goal":
      return `Move ${title} to ${input.to_date_iso}?`;
    case "move_goal_to_backlog":
      return `Move ${title} to your Backlog?`;
    case "edit_checklist":
      return `Change the checklist of ${title} (${input.action}${Array.isArray(input.items) && input.items.length ? `: ${input.items.join(", ")}` : input.all ? " all" : ""})${input.complete_goal ? " and complete the task" : ""}?`;
    case "edit_goal":
      return `Edit ${title} (${describeEdit(input)})?`;
    case "add_goal_note":
      return `Add a note to ${title}?`;
    case "close_day":
      return "Finish today?";
    case "reopen_day":
      return "Reopen today?";
    case "save_plan":
      return "Save tomorrow's plan?";
    case "submit_plan":
      return "Submit tomorrow's plan?";
    default:
      return "Make this change?";
  }
}
