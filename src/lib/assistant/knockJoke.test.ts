import { describe, expect, it } from "vitest";
import { type KnockStep, KNOCK_LINES, KNOCK_TIMEOUT_MS, isCancel, isDingWho, isKnockJokeRequest, isWhosThere, pickPunchline, startKnockJoke, stepKnockJoke } from "./knockJoke";

describe("trigger", () => {
  it.each([
    "Stan, tell me the knock-knock joke.",
    "Tell me your knock clock joke",
    "Stan, do the Ding joke",
    "tell me a knock knock joke",
    "cuéntame el chiste de toc toc",
    "Tell me a knock-knock joke",
  ])("matches %s", (s) => expect(isKnockJokeRequest(s)).toBe(true));

  it.each([
    "who's there",
    "knock on the door",
    "Tell me a joke",
    "show me today's tasks",
    "I heard a knock at the door, tell Sam",
    "what is the ding sound",
    "",
  ])("does not match %s", (s) => expect(isKnockJokeRequest(s)).toBe(false));
});

describe("user replies", () => {
  it.each(["Who's there?", "whos there", "Who is there", "who’s there!", "WHO'S THERE", "Stan, who's there?", "quién es", "knock knock who", "Knock, knock, who?", "who's there then", "who is there?", "  who   is   there  "])("who: %s", (s) => expect(isWhosThere(s)).toBe(true));
  it.each(["ding who", "who's that", "king who", "what is there", ""])("not who: %s", (s) => expect(isWhosThere(s)).toBe(false));
  it.each(["Ding who?", "ding who", "DING WHO??", "Ding, who?", "dingwho", "Stan Ding who?", "ding hu", "king who", "King, who?", "ding hoo", "ding who is it", "DING WHO IS IT?"])("ding who: %s", (s) => expect(isDingWho(s)).toBe(true));
  it.each(["who's there", "ding", "ding dong", "stan ding", "king", "kong who"])("not ding who: %s", (s) => expect(isDingWho(s)).toBe(false));
  it.each(["cancel", "Stop", "never mind", "forget it", "enough", "cancelar"])("cancel: %s", (s) => expect(isCancel(s)).toBe(true));
});

describe("King-who is only a Ding-who at the second stage", () => {
  const t0 = 5;
  it("is read as 'Ding who' only while waiting for it", () => {
    const first = startKnockJoke(t0).state;
    expect(stepKnockJoke(first, "king who", t0 + 1)).toMatchObject({ kind: "clarify", stage: "who" });
    const second = { stage: "dingWho" as const, at: t0 };
    expect(stepKnockJoke(second, "king who", t0 + 1, () => 0.9)).toMatchObject({ kind: "reply", line: "Ding bavak!!", state: null });
    expect(isWhosThere("king who")).toBe(false); // no global King -> Ding replacement
  });
});

describe("clarification and topic changes", () => {
  const t0 = 10;
  const who = { stage: "who" as const, at: t0 };
  const ding = { stage: "dingWho" as const, at: t0 };
  it("keeps the stage on an unrecognised reply and refreshes the timer", () => {
    expect(stepKnockJoke(who, "banana", t0 + 500)).toEqual({ kind: "clarify", stage: "who", state: { stage: "who", at: t0 + 500 } });
    expect(stepKnockJoke(ding, "hmm what", t0 + 500)).toMatchObject({ kind: "clarify", stage: "dingWho" });
    expect(stepKnockJoke(ding, "who's there", t0 + 1)).toMatchObject({ kind: "clarify", stage: "dingWho" }); // wrong stage is not an advance
  });
  it.each(["open the financial planner", "add a goal to call Sam", "what is the weather today", "show me today's tasks", "I think we should move the meeting to Thursday afternoon please"])("%s ends the joke and goes on normally", (s) => {
    expect(stepKnockJoke(who, s, t0 + 1)).toEqual({ kind: "pass" });
  });
  it("lets the caller mark a request as a topic change", () => {
    expect(stepKnockJoke(who, "dashboard", t0 + 1, Math.random, (m) => m === "dashboard")).toEqual({ kind: "pass" });
  });
});

describe("state machine", () => {
  const t0 = 1_000;
  it("runs the whole exact dialogue, one step per user line", () => {
    const start = startKnockJoke(t0);
    expect(start.line).toBe("Knock, knock!!");
    const a = stepKnockJoke(start.state, "Who's there?", t0 + 1, () => 0.1);
    expect(a).toMatchObject({ kind: "reply", line: "Stan Ding.", state: { stage: "dingWho" } });
    const b = stepKnockJoke((a as Extract<KnockStep, { kind: "reply" }>).state, "Ding who??", t0 + 2, () => 0.1);
    expect(b).toMatchObject({ kind: "reply", line: "Ding Guemmak!!", state: null, punchline: true });
  });

  it("does not advance on its own or on the wrong line", () => {
    const s = startKnockJoke(t0).state;
    expect(stepKnockJoke(s, "Ding who?", t0 + 1)).toMatchObject({ kind: "clarify", stage: "who" }); // skipping a step is not allowed
    expect(stepKnockJoke(s, "what's the weather", t0 + 1)).toEqual({ kind: "pass" });
  });

  it("both punchlines are reachable, with the exact wording", () => {
    expect(pickPunchline(() => 0)).toBe("Ding Guemmak!!");
    expect(pickPunchline(() => 0.49)).toBe("Ding Guemmak!!");
    expect(pickPunchline(() => 0.5)).toBe("Ding bavak!!");
    expect(pickPunchline(() => 0.99)).toBe("Ding bavak!!");
    const seen = new Set(Array.from({ length: 200 }, () => pickPunchline()));
    expect(seen).toEqual(new Set(KNOCK_LINES.punchlines));
  });

  it("cancels, and forgets a joke nobody finished", () => {
    const s = startKnockJoke(t0).state;
    expect(stepKnockJoke(s, "cancel", t0 + 1)).toEqual({ kind: "cancel" });
    expect(stepKnockJoke(s, "who's there", t0 + KNOCK_TIMEOUT_MS + 1)).toEqual({ kind: "none" });
    expect(stepKnockJoke(null, "who's there", t0)).toEqual({ kind: "none" });
  });
});
