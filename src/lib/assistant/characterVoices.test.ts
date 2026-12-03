import { describe, it, expect, afterEach } from "vitest";
import { CHARACTER_VOICES, assignVoices, registerCharacterVoice, getCharacter, guessGender, PREVIEW_SENTENCE, type CharacterVoice } from "./characterVoices";
import type { VoiceInfo } from "./speechOutput";

const v = (id: string, name: string, lang: string): VoiceInfo => ({ id, name, lang, localService: true, isDefault: false });
const DEVICE = [
  v("us-m", "Microsoft David", "en-US"),
  v("us-f", "Microsoft Zira", "en-US"),
  v("gb-m", "Google UK English Male", "en-GB"),
  v("gb-f", "Microsoft Hazel", "en-GB"),
  v("au-m", "Microsoft James", "en-AU"),
  v("es-m", "Microsoft Pablo", "es-ES"),
  v("es-f", "Microsoft Helena", "es-ES"),
  v("mx-f", "Microsoft Sabina", "es-MX"),
];
const by = (a: ReturnType<typeof assignVoices>, id: string) => a.find((x) => x.character.id === id)!;

afterEach(() => {
  const i = CHARACTER_VOICES.findIndex((c) => c.id === "test-extra");
  if (i >= 0) CHARACTER_VOICES.splice(i, 1);
});

describe("character library", () => {
  it("has the twelve launch characters, covering every voice kind, with EN and ES descriptions", () => {
    expect(CHARACTER_VOICES.map((c) => c.name)).toEqual(["Stan", "Max", "Luna", "Atlas", "Pixel", "Nova", "Oliver", "Sofia", "Bolt", "Titan", "Echo", "Buddy"]);
    expect(new Set(CHARACTER_VOICES.map((c) => c.kind))).toEqual(new Set(["human-male", "human-female", "robotic", "futuristic", "cartoon"]));
    for (const c of CHARACTER_VOICES) expect(Boolean(c.description.en && c.description.es)).toBe(true);
  });

  it("is expandable and independent of avatar naming", () => {
    const extra: CharacterVoice = { id: "test-extra", name: "Zed", icon: "smile", kind: "cartoon", description: { en: "x", es: "x" }, profile: { gender: "any", accents: { en: ["en-us"], es: ["es-es"] }, prosody: { pitch: 1, rate: 1 } } };
    registerCharacterVoice(extra);
    expect(getCharacter("test-extra").name).toBe("Zed");
    expect(assignVoices(CHARACTER_VOICES, DEVICE, "en").some((a) => a.character.id === "test-extra")).toBe(true);
  });
});

describe("assignVoices", () => {
  it("never gives a character a known wrong-gender voice, and uses each device voice for at most one 'distinct' character", () => {
    const a = assignVoices(CHARACTER_VOICES, DEVICE, "en");
    for (const x of a) {
      const g = x.character.profile.gender;
      if (x.voice && g !== "any") expect(guessGender(x.voice.name)).not.toBe(g === "male" ? "female" : "male");
    }
    const distinct = a.filter((x) => x.fidelity === "distinct").map((x) => x.voice!.id);
    expect(new Set(distinct).size).toBe(distinct.length);
  });

  it("prefers the accent a character is about: Oliver gets the British male voice", () => {
    expect(by(assignVoices(CHARACTER_VOICES, DEVICE, "en"), "oliver").voice?.id).toBe("gb-m");
  });

  it("marks a character that had to reuse a voice as a variation of the character that holds it", () => {
    const a = assignVoices(CHARACTER_VOICES, DEVICE, "en");
    const variations = a.filter((x) => x.fidelity === "variation");
    expect(variations.length).toBeGreaterThan(0);
    for (const x of variations) {
      expect(x.sharesWith).toBeTruthy();
      expect(a.find((y) => y.character.id === x.sharesWith!.id)!.voice!.id).toBe(x.voice!.id);
    }
  });

  it("only ever uses voices of the requested language (English and Spanish)", () => {
    for (const x of assignVoices(CHARACTER_VOICES, DEVICE, "es")) expect(x.voice?.lang.toLowerCase().startsWith("es")).toBe(true);
    for (const x of assignVoices(CHARACTER_VOICES, DEVICE, "en")) expect(x.voice?.lang.toLowerCase().startsWith("en")).toBe(true);
  });

  it("with no voice for the language there is nothing to claim: no voice, fallback", () => {
    const a = assignVoices(CHARACTER_VOICES, [v("x", "Only English", "en-US")], "es");
    for (const x of a) expect([x.voice, x.fidelity]).toEqual([null, "fallback"]);
    expect(assignVoices(CHARACTER_VOICES, [], "en").every((x) => x.voice === null)).toBe(true);
  });

  it("one single voice: exactly one character owns it; same-gender characters are honest variations; the rest fall back", () => {
    const a = assignVoices(CHARACTER_VOICES, [v("only", "Alex", "en-US")], "en");
    expect(a.filter((x) => x.fidelity === "distinct").length).toBe(1);
    expect(a.filter((x) => x.fidelity === "variation").every((x) => x.character.profile.gender !== "female")).toBe(true);
    expect(a.find((x) => x.character.id === "luna")!.fidelity).toBe("fallback");
  });
});

describe("preview sentence", () => {
  it("is the one standard sentence in English, with a Spanish equivalent", () => {
    expect(PREVIEW_SENTENCE.en).toBe("Hey! I'm your personal AI assistant. Ready to get things done?");
    expect(PREVIEW_SENTENCE.es).toMatch(/asistente personal/);
  });
});
