import { describe, it, expect } from "vitest";
import { pickVoice, detectReplyLanguage, speakableText } from "./voice";

const v = (name: string, lang: string, localService = true) => ({ name, lang, localService });

describe("pickVoice", () => {
  const voices = [
    v("Microsoft Zira - English (United States)", "en-US"),
    v("Microsoft David - English (United States)", "en-US"),
    v("Google UK English Female", "en-GB", false),
    v("Microsoft Helena - Spanish (Spain)", "es-ES"),
    v("Microsoft Pablo - Spanish (Spain)", "es-ES"),
    v("Paulina", "es-MX"),
  ];
  it("prefers a male voice in the requested language", () => {
    expect(pickVoice(voices, "en")?.name).toContain("David");
    expect(pickVoice(voices, "es")?.name).toContain("Pablo");
  });
  it("falls back to any voice of the language, and to null when none exists", () => {
    expect(pickVoice([v("Samantha", "en-US")], "en")?.name).toBe("Samantha");
    expect(pickVoice([v("Samantha", "en-US")], "es")).toBeNull();
    expect(pickVoice([], "en")).toBeNull();
  });
  it("prefers natural voices", () => {
    expect(pickVoice([v("Microsoft Guy Online (Natural) - English (United States)", "en-US", false), v("Microsoft David", "en-US")], "en")?.name).toContain("Guy");
  });
});

describe("detectReplyLanguage", () => {
  it("follows the text, defaulting to the UI language", () => {
    expect(detectReplyLanguage("Abrí tus notas.", "en")).toBe("es");
    expect(detectReplyLanguage("I opened the planner and added your goal.", "es")).toBe("en");
    expect(detectReplyLanguage("Done.", "es")).toBe("es");
    expect(detectReplyLanguage("Done.", "en")).toBe("en");
  });
});

describe("speakableText", () => {
  it("drops markdown and emoji", () => {
    expect(speakableText("**Added** the goal ✅  for tomorrow")).toBe("Added the goal for tomorrow");
  });
});

describe("speakableText navigation paths", () => {
  it("reads breadcrumb arrows as pauses", () => {
    expect(speakableText("Finances › Planner opened.")).toBe("Finances, Planner opened.");
  });
});

import { sanitizeVoiceSettings, resolveVoice, DEFAULT_VOICE_SETTINGS } from "./voice";

describe("voice settings", () => {
  it("clamps and repairs stored values", () => {
    expect(sanitizeVoiceSettings(null)).toEqual(DEFAULT_VOICE_SETTINGS);
    expect(sanitizeVoiceSettings({ pitch: 99, rate: -3, volume: "x", voiceId: 5 })).toEqual({ voiceId: null, pitch: 1.6, rate: 0.7, volume: 1 });
  });
  it("uses the chosen voice only when it can speak the reply's language, else the best automatic pick", () => {
    const voices = [
      { id: "a", name: "Alpha", lang: "en-US", localService: true, isDefault: false },
      { id: "b", name: "Beta", lang: "es-ES", localService: true, isDefault: false },
    ];
    expect(resolveVoice(voices, "en", "a")?.id).toBe("a");
    expect(resolveVoice(voices, "es", "a")?.id).toBe("b");
    expect(resolveVoice(voices, "en", "gone")?.id).toBe("a");
    expect(resolveVoice([], "en", null)).toBeNull();
  });
});
