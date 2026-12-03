import { describe, expect, it } from "vitest";
import { type KnockStep, KNOCK_LINES, KNOCK_TIMEOUT_MS, isCancel, isDingWho, isKnockJokeRequest, isWhosThere, pickPunchline, startKnockJoke, stepKnockJoke } from "./knockJoke";

describe("trigger", () => {
  it.each([
    "Stan, tell me the knock-knock joke.",
    "Tell me your knock clock joke",
    "Stan, do the Ding joke",
    "tell me a knock knock joke",
    "cuéntame el chiste de toc toc",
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
  it.each(["Who's there?", "whos there", "Who is there", "who’s there!", "WHO'S THERE", "Stan, who's there?", "quién es"])("who: %s", (s) => expect(isWhosThere(s)).toBe(true));
  it.each(["who", "ding who", "who's that", ""])("not who: %s", (s) => expect(isWhosThere(s)).toBe(false));
  it.each(["Ding who?", "ding who", "DING WHO??", "Ding, who?", "dingwho", "Stan Ding who?", "ding hu"])("ding who: %s", (s) => expect(isDingWho(s)).toBe(true));
  it.each(["who's there", "ding", "ding dong", "stan ding"])("not ding who: %s", (s) => expect(isDingWho(s)).toBe(false));
  it.each(["cancel", "Stop", "never mind", "forget it", "enough", "cancelar"])("cancel: %s", (s) => expect(isCancel(s)).toBe(true));
});

describe("state machine", () => {
  const t0 = 1_000;
  it("runs the whole exact dialogue, one step per user line", () => {
    const start = startKnockJoke(t0);
    expect(start.line).toBe("Knock clock!!");
    const a = stepKnockJoke(start.state, "Who's there?", t0 + 1, () => 0.1);
    expect(a).toMatchObject({ kind: "reply", line: "Stan Ding.", state: { stage: "dingWho" } });
    const b = stepKnockJoke((a as Extract<KnockStep, { kind: "reply" }>).state, "Ding who??", t0 + 2, () => 0.1);
    expect(b).toMatchObject({ kind: "reply", line: "Ding emmak!!", state: null, punchline: true });
  });

  it("does not advance on its own or on the wrong line", () => {
    const s = startKnockJoke(t0).state;
    expect(stepKnockJoke(s, "Ding who?", t0 + 1)).toEqual({ kind: "pass" }); // skipping a step is not allowed
    expect(stepKnockJoke(s, "what's the weather", t0 + 1)).toEqual({ kind: "pass" });
  });

  it("both punchlines are reachable, with the exact wording", () => {
    expect(pickPunchline(() => 0)).toBe("Ding emmak!!");
    expect(pickPunchline(() => 0.49)).toBe("Ding emmak!!");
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
