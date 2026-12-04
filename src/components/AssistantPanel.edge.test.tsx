import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import VoiceSettingsPanel from "@/components/VoiceSettingsPanel";

// jsdom has no layout: these pin the structure and rules. The rendered widths and clearances were measured in a browser.
const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8").replace(/\r\n/g, "\n");
const edge = css.slice(css.indexOf("STAN-UI-07G: keep phone text"), css.indexOf("STAN-UI-07G voice picker"));
const picker = css.slice(css.indexOf("STAN-UI-07G voice picker"));
const PHONE = "@media (max-width: 600px), (max-height: 600px)";

const character = { id: "stan", name: "Stan", icon: "zap", description: { en: "Youthful, witty and energetic.", es: "Juvenil." } };
const device = { id: "en-us-x-tpf-network-variant-0", name: "English en-US", lang: "en-US", local: true };
const fakeVoice = () => ({
  characters: [{ character, voice: device, fidelity: "distinct", quality: "approved" }],
  voices: [device], characterId: "stan", deviceVoiceId: null, enabled: true, supported: true, active: false, playing: null, lastPlayback: null,
  setEnabled: vi.fn(), stop: vi.fn(), preview: vi.fn(), previewDevice: vi.fn(), selectCharacter: vi.fn(), selectDeviceVoice: vi.fn(),
});
function open() {
  const voice = fakeVoice(), onBack = vi.fn();
  render(
    <LanguageProvider>
      <VoiceSettingsPanel voice={voice as unknown as Parameters<typeof VoiceSettingsPanel>[0]["voice"]} onBack={onBack} />
    </LanguageProvider>,
  );
  return { voice, onBack };
}
beforeEach(() => window.localStorage.clear());

describe("STAN-UI-07G voice picker", () => {
  it("keeps Back outside the one area that scrolls on phones", () => {
    const { onBack } = open();
    const body = screen.getByTestId("vs-body");
    const head = screen.getByTestId("voice-settings").querySelector(".vs-head") as HTMLElement;
    expect(body.contains(head)).toBe(false);
    for (const id of ["vs-auto", "vs-stop", "vs-tab-characters", "vs-tab-accents", "voice-card-stan"]) expect(body.contains(screen.getByTestId(id))).toBe(true);
    fireEvent.click(within(head).getByRole("button"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("still previews and selects in both tabs", () => {
    const { voice } = open();
    fireEvent.click(screen.getByTestId("voice-preview-stan"));
    fireEvent.click(screen.getByTestId("voice-select-stan"));
    expect(voice.preview).toHaveBeenCalledWith("stan");
    expect(voice.selectCharacter).toHaveBeenCalledWith("stan");
    fireEvent.click(screen.getByTestId("vs-tab-accents"));
    expect(screen.getByTestId("vs-body").contains(screen.getByTestId("accent-list"))).toBe(true);
    fireEvent.click(screen.getByTestId(`device-preview-${device.id}`));
    fireEvent.click(screen.getByTestId(`device-select-${device.id}`));
    expect(voice.previewDevice).toHaveBeenCalledWith(device.id);
    expect(voice.selectDeviceVoice).toHaveBeenCalledWith(device.id);
  });

  it("adds no box on large screens and gives the words the card's width on phones", () => {
    expect(picker.slice(0, picker.indexOf(PHONE))).toContain(".assistant-orb-vs .vs-body { display: contents; }");
    const phone = picker.slice(picker.indexOf(PHONE));
    expect(phone).toMatch(/\.vs-card \{ grid-template-columns: auto minmax\(0, 1fr\);/);
    expect(phone).toMatch(/\.vs-card--device \{ grid-template-columns: minmax\(0, 1fr\); \}/);
    expect(phone).toMatch(/\.vs-card-actions \{ grid-column: 1 \/ -1;/);
    expect(phone).toMatch(/\.vs-body \{ display: flex;[^}]*overflow-y: auto/);
    expect(phone).toMatch(/\.vs-body > \.vs-accents \{ flex: none; overflow: visible;/);
  });
});

describe("STAN-UI-07G round edge", () => {
  it("changes nothing outside the phone and small-screen rules", () => {
    expect(edge.slice(edge.indexOf("*/") + 2, edge.indexOf("@media")).trim()).toBe("");
    const queries = edge.match(/@media [^{]+/g) ?? [];
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) expect(query).toMatch(/max-width: (600|359)px|max-height: (600|420)px/);
  });

  it("moves the typing history up and the outer voice buttons with the curve, without resizing anything", () => {
    expect(edge).toMatch(/:has\(\.assistant-orb-output \.vt-msg\) > \.assistant-orb-actions \{ order: 1; \}/);
    expect(edge).toMatch(/> \.assistant-orb-voicebar > button:last-child \{ translate: 0 calc\(var\(--orb-size\) \* -0\.042\); \}/);
    expect(edge).not.toMatch(/animation|font-size|min-width: \d+px;|min-height: \d+px;/);
  });

  it("fits an ordinary task name's four-line question on the narrowest phones, only while a delete is waiting", () => {
    const start = edge.indexOf("/* the narrowest phones: a waiting delete");
    const rules = edge.slice(edge.indexOf("@media (max-width: 359px)", start)).split("\n}")[0].split("\n").slice(1);
    expect(rules).toHaveLength(2);
    for (const rule of rules) expect(rule.split("{")[0]).toContain("vt-msg--confirm");
    expect(rules[0]).toContain("line-height: 1.08");
    // the buttons keep their size
    expect(rules.join()).not.toMatch(/assistant-orb-(danger|secondary)|min-height/);
  });

  it("gives a waiting delete the room the edge fade used", () => {
    expect(edge).toMatch(/> \.assistant-orb-output,\n[^\n]*> \.assistant-orb-transcript \{ padding-top: 0; padding-bottom: 2px; \}/);
  });
});
