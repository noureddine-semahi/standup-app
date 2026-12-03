import { describe, it, expect } from "vitest";
import { CHARACTER_VOICES, assignVoices, assignVoicesClassic, guessGender, guessGenderExtended, voiceTier } from "./characterVoices";
import type { VoiceInfo } from "./speechOutput";

import { PLATFORMS } from "./voicePlatforms.fixture";

const APPROVED = ["max", "atlas", "oliver", "sofia", "echo"];

describe("cross-device: approved voices never move", () => {
  for (const [platform, voices] of Object.entries(PLATFORMS)) {
    for (const lang of ["en", "es"] as const) {
      it(`${platform} / ${lang}: same voice and delivery as the original algorithm`, () => {
        const before = assignVoicesClassic(CHARACTER_VOICES, voices, lang);
        const after = assignVoices(CHARACTER_VOICES, voices, lang);
        for (const id of APPROVED) {
          const b = before.find((x) => x.character.id === id)!;
          const a = after.find((x) => x.character.id === id)!;
          expect([a.voice?.id, a.pitch, a.rate, a.delivery]).toEqual([b.voice?.id, b.pitch, b.rate, "classic"]);
        }
      });
    }
  }
});

describe("cross-device: what is shown is what plays", () => {
  it("every assignment is a voice of the language it will be spoken in (no wrong-language voice behind a label)", () => {
    for (const [, voices] of Object.entries(PLATFORMS)) {
      for (const lang of ["en", "es"] as const) {
        for (const a of assignVoices(CHARACTER_VOICES, voices, lang)) {
          if (a.voice) expect(a.voice.lang.toLowerCase().replace("_", "-").startsWith(lang)).toBe(true);
        }
      }
    }
  });
  it("no language voice available -> no voice is claimed (fallback, voice null)", () => {
    for (const a of assignVoices(CHARACTER_VOICES, PLATFORMS["Windows (Chrome/Edge, local voices)"], "es")) {
      expect([a.voice, a.fidelity]).toEqual([null, "fallback"]);
    }
  });
  it("improved characters never get a known wrong-gender voice on any platform", () => {
    for (const voices of Object.values(PLATFORMS)) {
      for (const a of assignVoices(CHARACTER_VOICES, voices, "en")) {
        const want = a.character.profile.gender;
        if (a.character.quality !== "approved" && a.voice && want !== "any" && a.fidelity !== "fallback") {
          expect(guessGenderExtended(`${a.voice.name} ${a.voice.id}`)).not.toBe(want === "male" ? "female" : "male");
        }
      }
    }
  });
  it("Android voice ids carry a gender hint and iOS ids carry the quality", () => {
    expect(guessGenderExtended("English United States en-us-x-iol#male_1-local")).toBe("male");
    expect(guessGenderExtended("English United States en-us-x-sfg#female_1-local")).toBe("female");
    expect(guessGender("English United States")).toBe("unknown"); // the name alone cannot tell
    expect(guessGender("English United States en-us-x-iol#male_1-local")).toBe("male"); // the id can
    expect(voiceTier({ name: "Samantha", id: "com.apple.voice.compact.en-US.Samantha", localService: true })).toBe("compact");
    expect(voiceTier({ name: "Daniel (Enhanced)", id: "x", localService: true })).toBe("neural");
  });
});

describe.runIf(process.env.VOICE_REPORT)("report", () => {
  it("prints how each approved voice resolves per platform", () => {
    const rows: string[] = [];
    for (const [platform, voices] of Object.entries(PLATFORMS)) {
      for (const lang of ["en", "es"] as const) {
        for (const a of assignVoices(CHARACTER_VOICES, voices, lang)) {
          rows.push(`${platform} | ${lang} | ${a.character.name.padEnd(7)} | ${a.quality.padEnd(12)} | ${(a.voice ? `${a.voice.name} [${a.voice.lang}] id=${a.voice.id}` : "(none: engine default)").padEnd(95)} | ${a.fidelity}${a.sharesWith ? " of " + a.sharesWith.name : ""} | pitch ${a.pitch} rate ${a.rate} ${a.delivery}`);
        }
      }
    }
    console.log("\n" + rows.join("\n"));
  });
});
