// A small, provider-neutral "speech output" interface. The Assistant talks to this, never to the browser API
// directly, so a dedicated synthetic Stan voice (or any other engine) can be added later by implementing
// `SpeechOutput` without touching the Assistant UI. Today there is exactly one implementation: the browser's
// built-in Speech Synthesis (free, on-device, no network, no paid service).

export type VoiceInfo = { id: string; name: string; lang: string; localService: boolean; isDefault: boolean };

export type SpeakParams = {
  lang: string; // BCP-47 tag of the text being spoken, e.g. "en-US"
  voiceId: string | null; // an id from listVoices(); null = engine default for the language
  pitch: number; // 1 = normal
  rate: number; // 1 = normal
  volume: number; // 0..1
};

export type SpeakHandlers = { onStart: () => void; onEnd: () => void; onError: (reason: string) => void };

export interface SpeechOutput {
  readonly kind: string;
  isSupported(): boolean;
  listVoices(): VoiceInfo[];
  /** Voices often load late; subscribe to be told when the list changes. Returns an unsubscribe function. */
  onVoicesChanged(cb: () => void): () => void;
  /** Starts speaking. Handlers fire from real playback events only. */
  speak(text: string, params: SpeakParams, handlers: SpeakHandlers): void;
  cancel(): void;
}

function engine(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  return "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance !== "undefined" ? window.speechSynthesis : null;
}

const voiceId = (v: SpeechSynthesisVoice) => v.voiceURI || v.name;

export const browserSpeechOutput: SpeechOutput = {
  kind: "browser",
  isSupported: () => engine() !== null,
  listVoices() {
    const s = engine();
    if (!s) return [];
    return s.getVoices().map((v) => ({ id: voiceId(v), name: v.name, lang: v.lang, localService: !!v.localService, isDefault: !!v.default }));
  },
  onVoicesChanged(cb) {
    const s = engine();
    if (!s || typeof s.addEventListener !== "function") return () => {};
    s.addEventListener("voiceschanged", cb);
    return () => s.removeEventListener("voiceschanged", cb);
  },
  speak(text, params, handlers) {
    const s = engine();
    if (!s) return handlers.onError("unsupported");
    s.cancel(); // never overlap
    const u = new SpeechSynthesisUtterance(text);
    const voice = params.voiceId ? s.getVoices().find((v) => voiceId(v) === params.voiceId) : undefined;
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = params.lang;
    }
    u.pitch = params.pitch;
    u.rate = params.rate;
    u.volume = params.volume;
    u.onstart = handlers.onStart;
    u.onend = handlers.onEnd;
    u.onerror = (e: any) => handlers.onError(String(e?.error ?? "error"));
    s.speak(u);
  },
  cancel() {
    engine()?.cancel();
  },
};
