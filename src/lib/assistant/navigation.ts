// Natural-language navigation for the Assistant (English + Spanish), resolved locally: no AI request, no
// usage credit. Everything it can open is a real route/tab that already exists in the app -- the
// registry below is the only source of destinations, and nothing the model (or the user) types can add
// a URL to it.
//
// Admin pages, per-goal pages and other people's profiles are deliberately not in the registry.
// Every destination is also still guarded by the app's own AuthGate/page checks when the page loads.

import type { TranslationKey } from "@/lib/i18n/en";

/** A tab on a page that reads ?tab= only on first load; `calc` picks the Finances calculator (standard | salary). */
export type NavTab = { page: string; tab: string; calc?: string };

export type NavDestination = {
  id: string;
  path: string; // the real route, including ?tab= for a tab
  /** Translation keys joined with " › " for display. */
  names: TranslationKey[];
  /** Normalised phrases (accents/filler words removed) that name this destination, EN + ES. */
  synonyms: string[];
  /** For tab destinations: the page and tab value, so an already-open page can switch tab without a reload. */
  tab?: NavTab;
  /** Set when the destination only approximates what was asked (e.g. Team Goals live inside the Community feed). */
  note?: "teamGoals";
};

export const NAV_DESTINATIONS: NavDestination[] = [
  { id: "today", path: "/standup/today", names: ["today.title"], synonyms: ["today", "review today", "todays plan", "hoy", "revisar hoy"] },
  {
    id: "tomorrow",
    path: "/standup/tomorrow",
    names: ["nav.planTomorrow"],
    synonyms: ["tomorrow", "plan tomorrow", "tomorrows plan", "manana", "planificar manana", "planear manana"],
  },
  { id: "dashboard", path: "/standup/dashboard", names: ["nav.dashboard"], synonyms: ["dashboard", "home", "main", "panel", "inicio", "tablero"] },
  { id: "calendar", path: "/standup/calendar", names: ["nav.calendar"], synonyms: ["calendar", "calendario"] },
  {
    id: "history",
    path: "/standup/history",
    names: ["nav.progressInsights"],
    synonyms: ["progress", "insights", "progress insights", "progress and insights", "history", "stats", "statistics", "progreso", "perspectivas", "progreso y perspectivas", "historial", "estadisticas"],
  },
  { id: "profile", path: "/standup/profile", names: ["nav.profileAriaLabel"], synonyms: ["profile", "perfil"] },
  { id: "settings", path: "/standup/settings", names: ["settings.title"], synonyms: ["settings", "setting", "preferences", "configuracion", "ajustes", "preferencias"] },
  {
    id: "assignments",
    path: "/standup/assignments",
    names: ["nav.assignments"],
    synonyms: ["assigned tasks", "assigned goals", "assigned", "assignments", "goal assignments", "tasks assigned to me", "tareas asignadas", "objetivos asignados", "asignaciones"],
  },
  {
    id: "stan-world",
    path: "/standup/stan",
    names: ["stanWorld.title"],
    // "mundo": a closing "de Stan" is read as calling him by name, so only "mundo" is left of "el mundo de Stan".
    synonyms: ["stans world", "stan world", "mundo", "mundo stan"],
  },
  { id: "tools", path: "/standup/tools", names: ["nav.tools"], synonyms: ["tools", "herramientas"] },
  {
    id: "tools-goals",
    path: "/standup/tools?tab=goals",
    names: ["backlog.tabGoals"],
    synonyms: ["goals", "tools goals", "objetivos", "herramientas objetivos"],
    tab: { page: "/standup/tools", tab: "goals" },
  },
  {
    id: "tools-backlog",
    path: "/standup/tools?tab=backlog",
    names: ["backlog.tabBacklog"],
    synonyms: ["backlog", "back log", "tools backlog", "herramientas backlog"],
    tab: { page: "/standup/tools", tab: "backlog" },
  },
  {
    id: "tools-routines",
    path: "/standup/tools?tab=routines",
    names: ["backlog.tabRecurring"],
    synonyms: ["routines", "routine", "recurring", "recurring tasks", "recurring goals", "rutinas", "rutina", "recurrentes", "tareas recurrentes"],
    tab: { page: "/standup/tools", tab: "routines" },
  },
  {
    id: "tools-lists",
    path: "/standup/tools?tab=lists",
    names: ["backlog.tabLists"],
    synonyms: ["lists", "list", "listas", "lista"],
    tab: { page: "/standup/tools", tab: "lists" },
  },
  {
    id: "tools-notes",
    path: "/standup/tools?tab=notes",
    names: ["backlog.tabNotes"],
    synonyms: ["notes", "note", "notebook", "notas", "nota"],
    tab: { page: "/standup/tools", tab: "notes" },
  },
  { id: "finances", path: "/standup/finances", names: ["nav.finances"], synonyms: ["finances", "finance", "financial", "money", "finanzas", "finanzas personales", "dinero"] },
  {
    id: "finances-overview",
    path: "/standup/finances?tab=overview",
    names: ["nav.finances", "fin.tabOverview"],
    synonyms: ["finances overview","finance overview","financial overview","resumen financiero","resumen finanzas","finanzas resumen"],
    tab: { page: "/standup/finances", tab: "overview" },
  },
  {
    id: "finances-bills",
    path: "/standup/finances?tab=bills",
    names: ["nav.finances", "fin.tabBills"],
    synonyms: ["bills","bill","facturas","factura","cuentas por pagar","recibos"],
    tab: { page: "/standup/finances", tab: "bills" },
  },
  {
    id: "finances-payments",
    path: "/standup/finances?tab=payments",
    names: ["nav.finances", "fin.tabPayments"],
    synonyms: ["payments","payment","pagos","pago"],
    tab: { page: "/standup/finances", tab: "payments" },
  },
  {
    id: "finances-subscriptions",
    path: "/standup/finances?tab=subscriptions",
    names: ["nav.finances", "fin.tabSubscriptions"],
    synonyms: ["subscriptions","subscription","subs","suscripciones","suscripcion"],
    tab: { page: "/standup/finances", tab: "subscriptions" },
  },
  {
    id: "finances-planner",
    path: "/standup/finances?tab=planner",
    names: ["nav.finances", "backlog.tabPlanner"],
    synonyms: ["financial planner","finance planner","finances planner","budget planner","planner","planificador financiero","planificador finanzas","planificador","planeador financiero"],
    tab: { page: "/standup/finances", tab: "planner" },
  },
  {
    id: "finances-calculators",
    path: "/standup/finances?tab=calculators",
    names: ["nav.finances", "fin.tabCalculators"],
    synonyms: ["calculators","calculator","calculadoras","calculadora"],
    tab: { page: "/standup/finances", tab: "calculators" },
  },
  {
    id: "finances-salary",
    path: "/standup/finances?tab=calculators&calc=salary",
    names: ["nav.finances", "backlog.tabSalary"],
    synonyms: ["salary","salary calculator","paycheck calculator","salario","calculadora salario","calculadora sueldo","sueldo"],
    tab: { page: "/standup/finances", tab: "calculators", calc: "salary" },
  },
  { id: "social", path: "/standup/social", names: ["nav.social"], synonyms: ["community", "social", "comunidad"] },
  {
    id: "social-feed",
    path: "/standup/social?tab=myFeed",
    names: ["nav.social", "social.tabMyFeed"],
    synonyms: ["feed", "community feed", "muro"],
    tab: { page: "/standup/social", tab: "myFeed" },
  },
  {
    id: "social-global",
    path: "/standup/social?tab=global",
    names: ["nav.social", "social.tabGlobal"],
    synonyms: ["global", "global feed"],
    tab: { page: "/standup/social", tab: "global" },
  },
  {
    id: "social-circle",
    path: "/standup/social?tab=circle",
    names: ["nav.social", "social.tabCircle"],
    synonyms: ["circle", "circulo"],
    tab: { page: "/standup/social", tab: "circle" },
  },
  {
    id: "social-posts",
    path: "/standup/social?tab=myPosts",
    names: ["nav.social", "social.tabMyPosts"],
    synonyms: ["posts", "publicaciones"],
    tab: { page: "/standup/social", tab: "myPosts" },
  },
  {
    id: "social-friends",
    path: "/standup/social?tab=friends",
    names: ["nav.social", "social.tabFriends"],
    synonyms: ["connections", "connection", "friends", "conexiones", "amigos"],
    tab: { page: "/standup/social", tab: "friends" },
  },
  {
    id: "social-goals",
    path: "/standup/social?tab=goals",
    names: ["nav.social", "social.tabGoals"],
    synonyms: ["community goals", "objetivos de la comunidad"],
    tab: { page: "/standup/social", tab: "goals" },
  },
  {
    // Team Goals have no page or tab of their own: they appear as cards in the Community feed.
    id: "team-goals",
    path: "/standup/social?tab=myFeed",
    names: ["nav.social", "social.tabMyFeed"],
    synonyms: ["team goals", "team goal", "objetivos de equipo", "objetivos en equipo", "metas de equipo"],
    tab: { page: "/standup/social", tab: "myFeed" },
    note: "teamGoals",
  },
];

/** Words that are plainly "which of these?" -- the user must pick. */
const CHOICES: { synonyms: string[]; ids: string[] }[] = [{ synonyms: ["tasks", "task", "my tasks", "tareas", "tarea", "commitments", "compromisos"], ids: ["today", "tomorrow", "assignments"] }];

export type NavOption = { path: string; names: TranslationKey[]; tab?: NavTab; note?: "teamGoals" };

export type NavResult =
  | { kind: "none" } // not a navigation request: let the normal Assistant handle it
  | { kind: "unknown" } // clearly "open something" but nothing in the app matches
  | { kind: "back" }
  | { kind: "go"; path: string; names: TranslationKey[]; tab?: NavTab; note?: "teamGoals"; dateISO?: string }
  | { kind: "ambiguous"; options: NavOption[] };

// ── text normalisation ──

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // accents
    .replace(/['’`]/g, "") // today's -> todays
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\-/ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const FILLER = new Set([
  "my", "the", "a", "an", "to", "page", "tab", "section", "screen", "view", "please", "me", "up", "mi", "mis", "el", "la", "los", "las", "de", "del", "al", "pagina", "pestana",
  "seccion", "pantalla", "por", "favor", "your", "tu",
]);

// Longest first, so "take me to" wins over "take".
const STRICT_VERBS = [
  "take me to", "bring me to", "go to", "navigate to", "switch to", "jump to", "head to", "open up", "open", "llevame a", "llevame al", "ve a", "ve al", "ir a", "ir al", "vamos a",
  "navega a", "cambia a", "abreme", "abre", "abrir",
].sort((a, b) => b.length - a.length);
const SOFT_VERBS = ["show me", "show", "display", "see", "view", "pull up", "bring up", "muestrame", "muestra", "mostrar", "ver"].sort((a, b) => b.length - a.length);
const POLITE = ["please", "can you", "could you", "would you", "i want to", "i would like to", "id like to", "quiero", "me puedes", "puedes", "por favor"];
// Calling him by name, and the little words speech recognition keeps, before or after a command.
const ADDRESS = ["hey stan", "hi stan", "hello stan", "ok stan", "okay stan", "oye stan", "hola stan", "stan"];
const LEAD_INS = [...ADDRESS, ...POLITE, "um", "uhm", "uh", "so", "hey", "okay", "ok", "alright", "just", "lets"].sort((a, b) => b.length - a.length);
const TRAILERS = ["please", "thank you", "thanks", "for me", "right now", "now", "stan", "por favor"];

function stripPrefix(text: string, prefixes: string[]): string | null {
  for (const p of prefixes) {
    if (text === p) return "";
    if (text.startsWith(p + " ")) return text.slice(p.length + 1).trim();
  }
  return null;
}

/** The command itself: normalised, without Stan's name, polite wording or filler around it. */
export function commandText(input: string): string {
  let text = normalize(input);
  for (let changed = true; changed && text; ) {
    changed = false;
    const rest = stripPrefix(text, LEAD_INS);
    if (rest !== null) {
      text = rest;
      changed = true;
    }
    const tail = TRAILERS.find((w) => text === w || text.endsWith(" " + w));
    if (tail) {
      text = text.slice(0, -tail.length).trim();
      changed = true;
    }
  }
  return text;
}

function cleanPhrase(text: string): string {
  return text
    .split(" ")
    .filter((w) => w && !FILLER.has(w))
    .join(" ");
}

// ── dates ──

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, domingo: 0,
  monday: 1, mon: 1, lunes: 1,
  tuesday: 2, tue: 2, tues: 2, martes: 2,
  wednesday: 3, wed: 3, miercoles: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, jueves: 4,
  friday: 5, fri: 5, viernes: 5,
  saturday: 6, sat: 6, sabado: 6,
};
const MONTHS: Record<string, number> = {
  january: 1, jan: 1, enero: 1, february: 2, feb: 2, febrero: 2, march: 3, mar: 3, marzo: 3, april: 4, apr: 4, abril: 4, may: 5, mayo: 5,
  june: 6, jun: 6, junio: 6, july: 7, jul: 7, julio: 7, august: 8, aug: 8, agosto: 8, september: 9, sep: 9, sept: 9, septiembre: 9, setiembre: 9,
  october: 10, oct: 10, octubre: 10, november: 11, nov: 11, noviembre: 11, december: 12, dec: 12, diciembre: 12,
};
/** "today's page", "tomorrow's goals": the apostrophe is already gone by now. */
const POSSESSIVE_DAYS: Record<string, string> = { todays: "today", tomorrows: "tomorrow", yesterdays: "yesterday" };
/** "(show me) what I have planned for tomorrow" names a day's page. Only reached after an opening or showing verb. */
const PLANNED_FOR = /^(?:what (?:i have|ive got|i got|is)(?: planned| scheduled| on my plan| coming up| lined up)?|whats (?:planned|scheduled|on my plan))(?: for)? (today|tomorrow)$/;
const DATE_NOISE = new Set(["goals", "goal", "tasks", "task", "plan", "commitments", "day", "schedule", "agenda", "for", "on", "of", "tareas", "tarea", "compromisos", "dia", "para", "en", "in", "calendar", "calendario"]);

function pad(n: number) {
  return String(n).padStart(2, "0");
}
function toISO(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function fromISO(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function addDaysISO(iso: string, n: number) {
  const d = fromISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}
function validISO(y: number, m: number, d: number) {
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? toISO(dt) : null;
}
/** Next occurrence of month/day on or after today (this year, else next year). */
function monthDayISO(todayISO: string, m: number, d: number) {
  const y = fromISO(todayISO).getFullYear();
  const thisYear = validISO(y, m, d);
  if (thisYear && thisYear >= todayISO) return thisYear;
  return validISO(y + 1, m, d);
}

/** Parses a whole phrase that is only a date ("next monday", "dec 5", "5 de diciembre", "2026-12-05", "tomorrow"). */
export function parseDatePhrase(raw: string, todayISO: string): string | null {
  const words = raw.split(" ").map((w) => POSSESSIVE_DAYS[w] ?? w).filter((w) => w && !DATE_NOISE.has(w) && !FILLER.has(w) && w !== "st" && w !== "nd" && w !== "rd" && w !== "th");
  if (words.length === 0) return null;
  const text = words.join(" ");

  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(text)) {
    const [y, m, d] = text.split("-").map(Number);
    return validISO(y, m, d);
  }
  if (text === "today" || text === "hoy") return todayISO;
  if (text === "tomorrow" || text === "manana") return addDaysISO(todayISO, 1);
  if (text === "yesterday" || text === "ayer") return addDaysISO(todayISO, -1);

  // [next|this|proximo|este|que viene] weekday
  const m1 = /^(?:(next|this|proximo|proxima|este|esta) )?([a-z]+)(?: (que viene|siguiente))?$/.exec(text);
  if (m1 && WEEKDAYS[m1[2]] !== undefined) {
    const target = WEEKDAYS[m1[2]];
    const todayDow = fromISO(todayISO).getDay();
    let delta = (target - todayDow + 7) % 7;
    const wantsNext = m1[1] === "next" || m1[1] === "proximo" || m1[1] === "proxima" || !!m1[3];
    if (wantsNext && delta === 0) delta = 7;
    return addDaysISO(todayISO, delta);
  }

  // "december 5", "dec 5 2027", "5 december", "5 de diciembre" (de is filler, removed above)
  const m2 = /^([a-z]+) (\d{1,2})(?: (\d{4}))?$/.exec(text);
  if (m2 && MONTHS[m2[1]]) {
    if (m2[3]) return validISO(Number(m2[3]), MONTHS[m2[1]], Number(m2[2]));
    return monthDayISO(todayISO, MONTHS[m2[1]], Number(m2[2]));
  }
  const m3 = /^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/.exec(text);
  if (m3 && MONTHS[m3[2]]) {
    if (m3[3]) return validISO(Number(m3[3]), MONTHS[m3[2]], Number(m3[1]));
    return monthDayISO(todayISO, MONTHS[m3[2]], Number(m3[1]));
  }
  return null;
}

function pathForDate(iso: string, todayISO: string) {
  if (iso === todayISO) return { path: "/standup/today", names: ["today.title"] as TranslationKey[] };
  if (iso === addDaysISO(todayISO, 1)) return { path: "/standup/tomorrow", names: ["nav.planTomorrow"] as TranslationKey[] };
  return { path: `/standup/date/${iso}`, names: [] as TranslationKey[] };
}

// ── main entry ──

const SECTION_WORDS = new Set(["in", "en", "of", "from", "finances", "finance", "finanzas", "tools", "herramientas", "community", "comunidad"]);

const BACK = new Set(["go back", "back", "previous page", "previous", "go to previous page", "atras", "volver", "regresar", "ir atras", "vuelve", "regresa", "pagina anterior"]);

/** Longer ways of saying back. The whole command must be one of these: "go back to sleep" is not. */
const BACK_PHRASE = /^(?:(?:go|take me|bring me|head|navigate) back(?: (?:a|one) (?:page|screen))?|(?:(?:go|take me|bring me|head|navigate) back|go|return|back) to (?:the )?(?:previous|last) (?:page|screen|view))$/;

export function resolveNavigation(input: string, todayISO: string): NavResult {
  // Stan's name, polite wording and filler don't change meaning.
  let text = commandText(input);
  if (!text) return { kind: "none" };
  if (BACK.has(text) || BACK_PHRASE.test(text)) return { kind: "back" };

  let hasVerb = false;
  let strict = false;
  const s = stripPrefix(text, STRICT_VERBS);
  if (s !== null) {
    hasVerb = true;
    strict = true;
    text = s;
  } else {
    const soft = stripPrefix(text, SOFT_VERBS);
    if (soft !== null) {
      hasVerb = true;
      text = soft;
    }
  }
  if (!text) return hasVerb && strict ? { kind: "unknown" } : { kind: "none" };
  if (hasVerb) text = PLANNED_FOR.exec(text)?.[1] ?? text;

  const phrase = cleanPhrase(text);

  // A date (only with a verb: "open tomorrow", "show my tasks for next monday").
  if (hasVerb) {
    const iso = parseDatePhrase(text, todayISO);
    if (iso) {
      const target = pathForDate(iso, todayISO);
      return { kind: "go", path: target.path, names: target.names, dateISO: iso };
    }
  }

  let matches = NAV_DESTINATIONS.filter((d) => d.synonyms.includes(phrase));
  if (matches.length === 0) {
    // "the planner in finances", "payments in finanzas": drop the section name and its linking word, then look again.
    const bare = phrase
      .split(" ")
      .filter((w) => !SECTION_WORDS.has(w))
      .join(" ");
    if (bare && bare !== phrase) matches = NAV_DESTINATIONS.filter((d) => d.synonyms.includes(bare));
  }
  if (matches.length === 1) {
    const d = matches[0];
    return { kind: "go", path: d.path, names: d.names, tab: d.tab, note: d.note };
  }
  if (matches.length > 1) return { kind: "ambiguous", options: matches.map(toOption) };

  const choice = CHOICES.find((c) => c.synonyms.includes(phrase));
  if (choice && (hasVerb || text === phrase)) {
    return { kind: "ambiguous", options: choice.ids.map((id) => toOption(NAV_DESTINATIONS.find((d) => d.id === id)!)) };
  }

  // "Open <something we don't have>" is an unmet navigation request -- but only for a short phrase, so
  // "open a new task for Costco" still goes to the normal Assistant.
  return hasVerb && strict && phrase.split(" ").length <= 3 ? { kind: "unknown" } : { kind: "none" };
}

function toOption(d: NavDestination): NavOption {
  return { path: d.path, names: d.names, tab: d.tab, note: d.note };
}
