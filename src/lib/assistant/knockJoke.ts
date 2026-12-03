// STAN-EGG-01: the hidden "knock clock" joke. A user-invoked Easter egg resolved locally: no AI request, no usage credit.
// Pure functions + a tiny state machine; the Assistant panel only delivers the lines.

export const KNOCK_LINES = {
  opener: "Knock, knock!!",
  whoThere: "Stan Ding.",
  punchlines: ["Ding Guemmak!!", "Ding bavak!!"] as const,
} as const;

/** How long the joke waits for the user's next line before it is forgotten. */
export const KNOCK_TIMEOUT_MS = 120_000;

export type KnockStage = "who" | "dingWho";
export type KnockState = { stage: KnockStage; at: number } | null;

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

const ASK = /\b(tell|do|say|play|give|hear|know|want|crack|sing|cuenta|cuentame|di|dime|haz|hazme|quiero)\b/;
const KNOCK = /\b(knock ?knock|knock ?clock|toc ?toc)\b/;
const DING = /\bding (joke|riddle|chiste)\b/;
const JOKE = /\b(joke|riddle|one|chiste)\b/;

/** "Stan, tell me the knock-knock joke", "tell me your knock clock joke", "Stan, do the Ding joke". */
export function isKnockJokeRequest(text: string): boolean {
  const n = normalize(text);
  if (!n || n.length > 90) return false;
  if (!ASK.test(n)) return false;
  return DING.test(n) || (KNOCK.test(n) && JOKE.test(n));
}

/** "Who's there?" in the ways people (and speech recognition) say or type it. Only consulted at the first stage. */
export function isWhosThere(text: string): boolean {
  const n = normalize(text).replace(/^(stan|hey stan|ok stan) /, "");
  return /^(knock ?knock )?(who ?s there|who is there|who there|whos there|hoos there|hoo s there|who ?s ther|who|quien es|quien)( then| please| now| is it)?$/.test(n);
}

/** "Ding who?" including common mis-hearings. Only consulted at the second stage, so "king who" is read as "Ding who" only there. */
export function isDingWho(text: string): boolean {
  const n = normalize(text).replace(/^(stan|stan ding|stan king) /, "");
  return /^(ding|king) ?(who|hoo|hu|whom|hooo)( is it| is there| then| please| there)?$/.test(n);
}

const TOPIC_START =
  /^(add|create|make|delete|remove|open|go|show|read|list|schedule|remind|move|reschedule|rename|mark|complete|finish|set|plan|call|what|whats|when|wheres|hows|where|why|how|which|can you|could you|please|help|navigate|take me|abre|agrega|anade|crea|elimina|borra|muestra|ve a|lee|que|cuando|donde|por que|como|cual)\b/;

/** A message that is clearly about something else: a command, a question, or a long sentence. */
export function looksLikeTopicChange(text: string): boolean {
  const n = normalize(text);
  return TOPIC_START.test(n) || n.split(" ").length >= 7;
}

export function isCancel(text: string): boolean {
  const n = normalize(text);
  return /^(cancel|stop|never ?mind|forget it|enough|quit|exit|no thanks|cancelar|para|basta|olvidalo|ya no|deja lo)( it| that| the joke| please)?$/.test(n);
}

/** Picks one of the two approved punchlines. `random` is injectable for tests. */
export function pickPunchline(random: () => number = Math.random): string {
  return KNOCK_LINES.punchlines[random() < 0.5 ? 0 : 1];
}

export type KnockStep =
  | { kind: "none" } // no joke in progress / expired
  | { kind: "reply"; state: KnockState; line: string; punchline?: boolean }
  | { kind: "cancel" }
  | { kind: "clarify"; stage: KnockStage; state: KnockState } // not a joke reply, not a topic change: stay on this stage and say what is expected
  | { kind: "pass" }; // the user clearly changed topic: drop the joke and handle the message normally

/** Advances an in-progress joke with the user's message. Never advances on its own. */
export function stepKnockJoke(
  state: KnockState,
  text: string,
  now: number,
  random: () => number = Math.random,
  /** Extra "this is clearly another request" check supplied by the caller (navigation, tasks). */
  isTopicChange: (text: string) => boolean = () => false
): KnockStep {
  if (!state || now - state.at > KNOCK_TIMEOUT_MS) return { kind: "none" };
  if (isCancel(text)) return { kind: "cancel" };
  if (state.stage === "who" && isWhosThere(text)) return { kind: "reply", state: { stage: "dingWho", at: now }, line: KNOCK_LINES.whoThere };
  if (state.stage === "dingWho" && isDingWho(text)) return { kind: "reply", state: null, line: pickPunchline(random), punchline: true };
  if (isTopicChange(text) || looksLikeTopicChange(text)) return { kind: "pass" };
  return { kind: "clarify", stage: state.stage, state: { stage: state.stage, at: now } };
}

export function startKnockJoke(now: number): { state: KnockState; line: string } {
  return { state: { stage: "who", at: now }, line: KNOCK_LINES.opener };
}
