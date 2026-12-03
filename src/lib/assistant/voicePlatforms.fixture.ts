import type { VoiceInfo } from "./speechOutput";

// Representative per-platform voice lists. Windows is what Chromium really reports on a Windows machine; the others
// follow each platform's documented naming conventions (they were NOT captured from a physical phone here).
const v = (id: string, name: string, lang: string, localService = true): VoiceInfo => ({ id, name, lang, localService, isDefault: false });

export const PLATFORMS: Record<string, VoiceInfo[]> = {
  "Windows (Chrome/Edge, local voices)": [
    v("Microsoft David - English (United States)", "Microsoft David - English (United States)", "en-US"),
    v("Microsoft Mark - English (United States)", "Microsoft Mark - English (United States)", "en-US"),
    v("Microsoft Zira - English (United States)", "Microsoft Zira - English (United States)", "en-US"),
  ],
  "Windows (Edge, with online Natural voices)": [
    v("a", "Microsoft Aria Online (Natural) - English (United States)", "en-US", false),
    v("b", "Microsoft Guy Online (Natural) - English (United States)", "en-US", false),
    v("c", "Microsoft Ryan Online (Natural) - English (United Kingdom)", "en-GB", false),
    v("d", "Microsoft Sonia Online (Natural) - English (United Kingdom)", "en-GB", false),
    v("e", "Microsoft William Online (Natural) - English (Australia)", "en-AU", false),
    v("f", "Microsoft David - English (United States)", "en-US"),
    v("g", "Microsoft Zira - English (United States)", "en-US"),
  ],
  "Android (Chrome)": [
    v("en-us-x-sfg#female_1-local", "English United States", "en_US"),
    v("en-us-x-iol#male_1-local", "English United States", "en_US"),
    v("en-gb-x-gbb#male_1-local", "English United Kingdom", "en_GB"),
    v("en-gb-x-gba#female_1-local", "English United Kingdom", "en_GB"),
    v("en-au-x-aud#male_1-local", "English Australia", "en_AU"),
    v("es-es-x-eed#female_1-local", "Spanish Spain", "es_ES"),
    v("es-us-x-esf#female_1-local", "Spanish United States", "es_US"),
  ],
  "iOS (Safari)": [
    v("com.apple.voice.compact.en-US.Samantha", "Samantha", "en-US"),
    v("com.apple.voice.compact.en-US.Aaron", "Aaron", "en-US"),
    v("com.apple.voice.compact.en-GB.Daniel", "Daniel", "en-GB"),
    v("com.apple.voice.compact.en-AU.Karen", "Karen", "en-AU"),
    v("com.apple.voice.compact.en-IE.Moira", "Moira", "en-IE"),
    v("com.apple.voice.compact.es-ES.Monica", "Mónica", "es-ES"),
    v("com.apple.voice.compact.es-MX.Paulina", "Paulina", "es-MX"),
    v("com.apple.voice.compact.es-ES.Jorge", "Jorge", "es-ES"),
  ],
};
