// Local intent: "show / read me today's tasks". Resolved before navigation and before any AI request, so it costs no
// usage credit. It needs a view/read verb, a tasks/goals noun AND the word "today" (or "hoy"), so "open today",
// "show my tasks" (navigation) and "add a task today" (an action) are not captured.

import { commandText } from "./navigation";

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const VIEW = /\b(show|read|list|display|tell|what|whats|which|see|review|mostrar|muestra|muestrame|lee|leeme|leer|enumera|cuales|que|dime|ver)\b/;
const NOUN = /\b(tasks?|goals?|plan|agenda|tareas?|objetivos?|metas?|plan)\b/;
const TODAY = /\b(today|todays|hoy|del dia)\b/;
const MUTATE = /\b(add|create|delete|remove|complete|finish|mark|move|reschedule|rename|anadir|agrega|agregar|crea|crear|elimina|borra|completa|marca|mueve|reprograma)\b/;

/** "Show me today's goals" asks for the page; "today's tasks", questions and "read me ..." keep the list beside Stan. */
const TODAYS_GOALS_PAGE = /^(?:show(?: me)?|display|view|pull up|bring up)(?: (?:my|the))? (?:todays goals|goals (?:for )?today)(?: page)?$/;

export function isTodayTasksRequest(text: string): boolean {
  const n = normalize(text);
  if (!n || n.length > 120 || TODAYS_GOALS_PAGE.test(commandText(text))) return false;
  return VIEW.test(n) && NOUN.test(n) && TODAY.test(n) && !MUTATE.test(n);
}
