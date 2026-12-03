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

export type SpeakHandlers = {
  onStart: () => void;
  onEnd: () => void;
  onError: (reason: string) => void;
  /** Word timing, when the engine provides it (many local voices do, most network voices do not). */
  onBoundary?: (e: { charIndex: number; charLength?: number }) => void;
};

/** The voice the engine was really given. `null` means the engine's own default voice for the language (nothing matched). */
export type SpeakResult = { voice: VoiceInfo | null };

export interface SpeechOutput {
  readonly kind: string;
  isSupported(): boolean;
  listVoices(): VoiceInfo[];
  /** Voices often load late; subscribe to be told when the list changes. Returns an unsubscribe function. */
  onVoicesChanged(cb: () => void): () => void;
  /** Starts speaking. Handlers fire from real playback events only. */
  speak(text: string, params: SpeakParams, handlers: SpeakHandlers): SpeakResult;
  /**
   * Resolves once the engine has a voice list (some browsers, notably Chrome on Android, fill it in a moment after
   * page load) or after `timeoutMs`. Speaking before then would silently use the engine's default voice.
   */
  whenVoicesReady(timeoutMs: number): Promise<void>;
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
  whenVoicesReady(timeoutMs) {
    const s = engine();
    if (!s || s.getVoices().length > 0 || typeof s.addEventListener !== "function") return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        s.removeEventListener("voiceschanged", done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      s.addEventListener("voiceschanged", done);
    });
  },
  speak(text, params, handlers) {
    const s = engine();
    if (!s) {
      handlers.onError("unsupported");
      return { voice: null };
    }
    s.cancel(); // never overlap
    const u = new SpeechSynthesisUtterance(text);
    const voice = params.voiceId ? s.getVoices().find((v) => voiceId(v) === params.voiceId) : undefined;
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = params.lang; // no matching voice: the engine picks its own default for this language
    }
    u.pitch = params.pitch;
    u.rate = params.rate;
    u.volume = params.volume;
    u.onstart = handlers.onStart;
    u.onend = handlers.onEnd;
    u.onerror = (e: any) => handlers.onError(String(e?.error ?? "error"));
    if (handlers.onBoundary) {
      const cb = handlers.onBoundary;
      u.onboundary = (e: SpeechSynthesisEvent) => {
        if (!e.name || e.name === "word") cb({ charIndex: e.charIndex, charLength: (e as any).charLength });
      };
    }
    s.speak(u);
    return { voice: voice ? { id: voiceId(voice), name: voice.name, lang: voice.lang, localService: !!voice.localService, isDefault: !!voice.default } : null };
  },
  cancel() {
    engine()?.cancel();
  },
};
