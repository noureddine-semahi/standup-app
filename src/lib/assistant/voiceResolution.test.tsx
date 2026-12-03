import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useStanVoice } from "./voice";
import { CHARACTER_VOICES, assignVoices, guessGender } from "./characterVoices";
import type { SpeechOutput, VoiceInfo, SpeakParams } from "./speechOutput";
import { PLATFORMS } from "./voicePlatforms.fixture";

const v = (id: string, name: string, lang: string): VoiceInfo => ({ id, name, lang, localService: true, isDefault: false });
const VOICES = [v("m", "Microsoft David", "en-US"), v("f", "Microsoft Zira", "en-US"), v("gb", "Google UK English Male", "en-GB")];

/** A controllable engine: tests decide when voices "load" and what voice the engine really uses. */
function fakeOutput(opts: { initial: VoiceInfo[]; late?: VoiceInfo[]; actualVoice?: "requested" | "default" }) {
  let list = opts.initial;
  let release: () => void = () => {};
  const spoken: { text: string; params: SpeakParams }[] = [];
  const out: SpeechOutput = {
    kind: "fake",
    isSupported: () => true,
    listVoices: () => list,
    onVoicesChanged: () => () => {},
    whenVoicesReady: () => new Promise<void>((res) => (release = res)),
    speak: (text, params) => {
      spoken.push({ text, params });
      const used = opts.actualVoice === "default" ? null : (list.find((x) => x.id === params.voiceId) ?? null);
      return { voice: used };
    },
    cancel: () => {},
  };
  return { out, spoken, loadVoices: () => { list = opts.late ?? list; release(); } };
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("voice resolution is honest", () => {
  it("waits for a late-loading voice list instead of silently speaking with the engine default", async () => {
    const f = fakeOutput({ initial: [], late: VOICES });
    const { result } = renderHook(() => useStanVoice("en", () => false, f.out));
    act(() => result.current.preview("oliver"));
    expect(f.spoken.length).toBe(0); // nothing spoken with a guessed/default voice
    await act(async () => f.loadVoices());
    await waitFor(() => expect(f.spoken.length).toBe(1));
    expect(f.spoken[0].params.voiceId).toBe("gb"); // Oliver: the British male, as on any device that has it
  });

  it("reports the voice the engine actually used", async () => {
    const f = fakeOutput({ initial: VOICES });
    const { result } = renderHook(() => useStanVoice("en", () => false, f.out));
    act(() => result.current.preview("luna"));
    expect(result.current.lastPlayback).toMatchObject({ characterId: "luna", source: "character" });
    expect(result.current.lastPlayback?.actual?.id).toBe("f"); // Zira: the female voice
  });

  it("says so when the engine fell back to its own default voice", async () => {
    const f = fakeOutput({ initial: VOICES, actualVoice: "default" });
    const { result } = renderHook(() => useStanVoice("en", () => false, f.out));
    act(() => result.current.preview("oliver"));
    expect(result.current.lastPlayback).toMatchObject({ source: "engine-default", actual: null });
  });

  it("a directly chosen device voice is reported as such", async () => {
    const f = fakeOutput({ initial: VOICES });
    const { result } = renderHook(() => useStanVoice("en", () => false, f.out));
    act(() => result.current.previewDevice("gb"));
    expect(result.current.lastPlayback).toMatchObject({ characterId: null, source: "device-voice" });
    expect(result.current.lastPlayback?.actual?.id).toBe("gb");
  });
});

describe("approved voices have the right gender on every platform", () => {
  it("Android (ids carry the gender): Atlas/Oliver/Max male, Sofia/Echo female", () => {
    const a = assignVoices(CHARACTER_VOICES, PLATFORMS["Android (Chrome)"], "en");
    const g = (id: string) => guessGender(`${a.find((x) => x.character.id === id)!.voice!.name} ${a.find((x) => x.character.id === id)!.voice!.id}`);
    for (const id of ["max", "atlas", "oliver"]) expect(g(id)).toBe("male");
    for (const id of ["sofia", "echo"]) expect(g(id)).toBe("female");
  });
});
