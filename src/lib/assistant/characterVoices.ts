import type { Language } from "@/lib/i18n/LanguageProvider";
import type { VoiceInfo } from "@/lib/assistant/speechOutput";

// The character voice library. A "character" is a personality the user picks; it is independent of the
// avatar's name or artwork. Each character says what kind of voice it WANTS (gender, accent, style) and the
// resolver below gives it a real voice from whatever engine is available on the device.
//
// HONESTY RULE: the browser's Speech Synthesis can only use the voices the device already has (typically 2-10
// per language) and cannot create new timbres. So:
//   - a character that got its own device voice is "distinct";
//   - a character that had to share a device voice with an earlier character is a "variation" (same voice,
//     different delivery) and the UI says so -- it is never presented as a separate voice;
//   - no voice for the language at all -> "fallback" (the engine's default).
// Future engines (downloadable Piper / Kokoro voices, a generated Stan voice, ...) plug in by listing their
// voices as `VoiceInfo`s from a `SpeechOutput` and/or by registering characters whose `engine` names them.

export type VoiceKind = "human-male" | "human-female" | "robotic" | "futuristic" | "cartoon";
export type Gender = "male" | "female" | "unknown";
export type IconName = "zap" | "glasses" | "moon" | "mountain" | "gamepad" | "rocket" | "crown" | "heart" | "bolt" | "bot" | "waves" | "laugh" | "smile" | "cpu";

export type CharacterVoice = {
  id: string;
  name: string;
  icon: IconName;
  kind: VoiceKind;
  description: Record<Language, string>;
  /** What the character wants from a voice. All of it is a preference, never a requirement. */
  profile: {
    gender: Gender | "any";
    accents: Record<Language, string[]>; // preferred BCP-47 tags, best first
    /** Generic name hints (e.g. "synth", "robot"); never a specific brand voice name. */
    hint?: RegExp;
    /** Delivery applied on top of the underlying voice. Kept small so a variation is not passed off as a new voice. */
    prosody: { pitch: number; rate: number };
    /** Characters defined by something rare on a device (e.g. a British accent) pick first. Default 0. */
    priority?: number;
  };
  /** Which engine speaks this character. Only "browser" exists today. */
  engine?: string;
};

const both = (en: string, es: string): Record<Language, string> => ({ en, es });
const EN = (...t: string[]) => t;

export const CHARACTER_VOICES: CharacterVoice[] = [
  { id: "stan", name: "Stan", icon: "zap", kind: "human-male", description: both("Youthful, witty and energetic.", "Joven, ingenioso y enérgico."),
    profile: { gender: "male", accents: { en: EN("en-us", "en-gb"), es: EN("es-us", "es-mx", "es-es") }, prosody: { pitch: 1.1, rate: 1.05 } } },
  { id: "max", name: "Max", icon: "glasses", kind: "human-male", description: both("Cool and confident.", "Genial y seguro de sí mismo."),
    profile: { gender: "male", accents: { en: EN("en-au", "en-us"), es: EN("es-mx", "es-es") }, prosody: { pitch: 0.95, rate: 0.98 } } },
  { id: "luna", name: "Luna", icon: "moon", kind: "human-female", description: both("Soft and friendly.", "Suave y amigable."),
    profile: { gender: "female", accents: { en: EN("en-us", "en-gb"), es: EN("es-mx", "es-es") }, prosody: { pitch: 1.0, rate: 0.95 } } },
  { id: "atlas", name: "Atlas", icon: "mountain", kind: "human-male", description: both("Deep and heroic.", "Profundo y heroico."),
    profile: { gender: "male", accents: { en: EN("en-us", "en-gb"), es: EN("es-es", "es-mx") }, prosody: { pitch: 0.75, rate: 0.9 } } },
  { id: "pixel", name: "Pixel", icon: "gamepad", kind: "cartoon", description: both("A playful digital character.", "Un personaje digital y juguetón."),
    profile: { gender: "any", accents: { en: EN("en-us"), es: EN("es-us", "es-mx") }, hint: /synth|robot|novelty|toy/i, prosody: { pitch: 1.45, rate: 1.15 } } },
  { id: "nova", name: "Nova", icon: "rocket", kind: "futuristic", description: both("Bright and futuristic.", "Brillante y futurista."),
    profile: { gender: "female", accents: { en: EN("en-us", "en-au"), es: EN("es-us", "es-mx") }, hint: /neural|natural|online/i, prosody: { pitch: 1.15, rate: 1.08 } } },
  { id: "oliver", name: "Oliver", icon: "crown", kind: "human-male", description: both("A sophisticated British gentleman.", "Un sofisticado caballero británico."),
    profile: { gender: "male", accents: { en: EN("en-gb", "en-ie", "en-au"), es: EN("es-es") }, prosody: { pitch: 0.92, rate: 0.93 }, priority: 1 } },
  { id: "sofia", name: "Sofia", icon: "heart", kind: "human-female", description: both("Warm and expressive.", "Cálida y expresiva."),
    profile: { gender: "female", accents: { en: EN("en-gb", "en-us"), es: EN("es-es", "es-mx") }, prosody: { pitch: 1.05, rate: 1.0 } } },
  { id: "bolt", name: "Bolt", icon: "bolt", kind: "human-male", description: both("Fast and enthusiastic.", "Rápido y entusiasta."),
    profile: { gender: "male", accents: { en: EN("en-us", "en-au"), es: EN("es-mx", "es-us") }, prosody: { pitch: 1.12, rate: 1.3 } } },
  { id: "titan", name: "Titan", icon: "bot", kind: "robotic", description: both("A powerful robotic voice.", "Una potente voz robótica."),
    profile: { gender: "male", accents: { en: EN("en-us", "en-gb"), es: EN("es-es", "es-mx") }, hint: /synth|robot|espeak|novelty/i, prosody: { pitch: 0.55, rate: 0.85 } } },
  { id: "echo", name: "Echo", icon: "waves", kind: "human-female", description: both("Smooth and mysterious.", "Suave y misteriosa."),
    profile: { gender: "female", accents: { en: EN("en-gb", "en-au", "en-us"), es: EN("es-es", "es-mx") }, prosody: { pitch: 0.85, rate: 0.88 } } },
  { id: "buddy", name: "Buddy", icon: "laugh", kind: "cartoon", description: both("Cheerful and humorous.", "Alegre y divertido."),
    profile: { gender: "male", accents: { en: EN("en-us", "en-au"), es: EN("es-us", "es-mx") }, prosody: { pitch: 1.3, rate: 1.1 } } },
];

/** The library is open: add characters (or a whole downloadable pack) at runtime. Same id replaces. */
export function registerCharacterVoice(c: CharacterVoice) {
  const i = CHARACTER_VOICES.findIndex((x) => x.id === c.id);
  if (i >= 0) CHARACTER_VOICES[i] = c;
  else CHARACTER_VOICES.push(c);
}

export const DEFAULT_CHARACTER_ID = "stan";
export const CHARACTER_PREF_KEY = "standup.assistant.characterVoice";
/** One consistent sentence for every preview, so voices can be compared fairly. */
export const PREVIEW_SENTENCE: Record<Language, string> = {
  en: "Hey! I'm your personal AI assistant. Ready to get things done?",
  es: "¡Hola! Soy tu asistente personal de IA. ¿Listo para hacer las cosas?",
};

const MALE = /\b(male|david|mark|daniel|james|george|alex|fred|guy|ryan|christopher|eric|roger|brian|andrew|davis|tony|jason|thomas|oliver|diego|jorge|pablo|raul|raúl|enrique|carlos|juan|alvaro|álvaro|jaime|miguel|pedro|antonio|alberto|ricardo|arnau|gonzalo|tomás|tomas|ralph|daniel)\b/i;
const FEMALE = /\b(female|zira|hazel|susan|samantha|victoria|karen|moira|tessa|fiona|aria|jenny|emma|michelle|monica|mónica|paulina|helena|laura|sabina|elvira|dalia|lucia|lucía|esperanza|ana|sonia|libby|natasha|clara|catherine|heather|kate|serena|amy|joanna|salli|ivy|kendra|kimberly|elena|marisol|isabella|camila|ximena|valentina|jessa|siri)\b/i;

/** A best-effort guess from the voice's name; "unknown" when the name says nothing. */
export function guessGender(name: string): Gender {
  if (FEMALE.test(name)) return "female";
  if (MALE.test(name)) return "male";
  return "unknown";
}

export type Fidelity = "distinct" | "variation" | "fallback";
export type VoiceAssignment = {
  character: CharacterVoice;
  voice: VoiceInfo | null;
  fidelity: Fidelity;
  /** For a "variation": the character whose underlying voice this one shares. */
  sharesWith?: CharacterVoice;
  pitch: number;
  rate: number;
};

const norm = (l: string) => l.toLowerCase().replace("_", "-");

function score(c: CharacterVoice, v: VoiceInfo, lang: Language): number {
  const g = guessGender(v.name);
  let s = 0;
  const want = c.profile.gender;
  if (want !== "any" && g !== "unknown") s += g === want ? 6 : -100; // a known wrong gender is never acceptable
  const rank = c.profile.accents[lang].indexOf(norm(v.lang));
  if (rank >= 0) s += 4 - rank;
  if (/natural|neural|online|premium|enhanced/i.test(v.name)) s += 2;
  if (/compact|espeak|novelty/i.test(v.name) && !c.profile.hint) s -= 3;
  if (c.profile.hint?.test(v.name)) s += 5;
  if (v.localService) s += 0.5;
  return s;
}

/**
 * Gives each character the best voice the device has for `lang`, using every underlying voice at most once while
 * suitable ones remain. A character left without a suitable unused voice reuses the best one already handed out
 * and is marked a "variation" of it.
 */
export function assignVoices(characters: readonly CharacterVoice[], devices: readonly VoiceInfo[], lang: Language): VoiceAssignment[] {
  const pool = devices.filter((v) => norm(v.lang).startsWith(lang));
  const used = new Map<string, CharacterVoice>(); // voice id -> first character that took it
  const order = characters.map((c, i) => ({ c, i })).sort((a, b) => (b.c.profile.priority ?? 0) - (a.c.profile.priority ?? 0) || a.i - b.i);
  const result = new Map<string, VoiceAssignment>();
  for (const { c } of order) {
    const { pitch, rate } = c.profile.prosody;
    const ranked = pool.map((v) => ({ v, s: score(c, v, lang) })).filter((x) => x.s > -50).sort((a, b) => b.s - a.s);
    if (ranked.length === 0) {
      const fallback = pool[0] ?? null;
      result.set(c.id, { character: c, voice: fallback, fidelity: "fallback", pitch, rate });
      continue;
    }
    const fresh = ranked.find((x) => !used.has(x.v.id));
    if (fresh) {
      used.set(fresh.v.id, c);
      result.set(c.id, { character: c, voice: fresh.v, fidelity: "distinct", pitch, rate });
      continue;
    }
    const reuse = ranked[0].v;
    result.set(c.id, { character: c, voice: reuse, fidelity: "variation", sharesWith: used.get(reuse.id), pitch, rate });
  }
  return characters.map((c) => result.get(c.id)!);
}

export function getCharacter(id: string | null | undefined): CharacterVoice {
  return CHARACTER_VOICES.find((c) => c.id === id) ?? CHARACTER_VOICES.find((c) => c.id === DEFAULT_CHARACTER_ID) ?? CHARACTER_VOICES[0];
}
