import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import VoiceTranscript from "./VoiceTranscript";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";

// jsdom has no layout engine, so the geometry itself is checked in a real browser (see the PR). These tests pin the pieces the
// layout depends on: complete text in the DOM, a scrollable region, and the phone rules that give the text room.
const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");
const block = css.slice(css.indexOf("STAN-UI-07D"));
const LONG = Array.from({ length: 40 }, (_, i) => `Sentence number ${i + 1} of a long reply.`).join(" ") + " END-OF-REPLY-MARKER";

describe("transcript content", () => {
  it("renders the whole reply (nothing truncated or hidden) in a labelled scrolling log", () => {
    render(
      <LanguageProvider>
        <VoiceTranscript messages={[{ id: 1, role: "user", text: "tell me everything" }, { id: 2, role: "stan", text: LONG }]} interim="" />
      </LanguageProvider>,
    );
    const log = screen.getByTestId("voice-transcript");
    expect(log.getAttribute("role")).toBe("log");
    expect(log.textContent).toContain("END-OF-REPLY-MARKER");
    expect(log.textContent).toContain("Sentence number 1 of");
  });
});

describe("phone layout rules (STAN-UI-07D)", () => {
  it("the text regions can shrink and scroll instead of overflowing the circle", () => {
    for (const sel of [".assistant-orb-transcript {", ".assistant-orb-output {"]) {
      const rule = css.slice(css.indexOf(sel), css.indexOf("}", css.indexOf(sel)));
      expect(rule).toContain("min-height: 0");
      expect(rule).toContain("overflow-y: auto");
      expect(rule).toContain("flex: 1 1 0");
    }
  });
  it("on phones Stan eases down once there is a reply, in both the voice and typing views", () => {
    expect(block).toContain("@media (max-width: 600px), (max-height: 600px)");
    expect(block).toMatch(/:has\(\.vt-msg\) \.stan-mascot\.stan-voice-mascot/);
    expect(block).toMatch(/:has\(\.assistant-orb-output \.assistant-orb-msg\) \.stan-mascot\.stan-orb-mascot/);
    expect(block).toMatch(/--stan-h: clamp\(54px, calc\(var\(--orb-size\) \* 0\.2\), 96px\)/);
  });
  it("the last line clears the bottom fade, and the change is phone-only and respects reduced motion", () => {
    expect(block).toMatch(/\.assistant-orb-transcript \{ padding-bottom: 14px; \}/);
    expect(block).toMatch(/\.assistant-orb-output \{\s*padding-bottom: 16px;/);
    expect(block).toMatch(/\.assistant-orb-output \.assistant-orb-remaining \{ font-size: 0\.62rem/);
    expect(block).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*stan-orb-mascot \{ transition: none; \}/);
    // nothing in the new block applies to wider screens
    const outside = block.replace(/@media \(max-width: 600px\)[\s\S]*$/, "");
    expect(outside).not.toMatch(/stan-voice-mascot|stan-orb-mascot/);
  });
  it("the animation engine and character assets are not touched by this block", () => {
    expect(block).not.toMatch(/\.sr\b|\.sa\b|\.sx\b|animation|rotate/);
  });
});
