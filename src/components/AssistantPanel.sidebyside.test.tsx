import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) } } }));

class FakeRec {
  continuous = false; interimResults = false; lang = ""; maxAlternatives = 1;
  onresult: unknown = null; onerror: unknown = null; onend: unknown = null; onspeechstart: unknown = null; onspeechend: unknown = null;
  start() {} stop() {} abort() {}
}
function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}
const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");
const block = css.slice(css.indexOf("STAN-UI-07E"), css.indexOf("STAN-UI-07F: a delete waiting"));
const face = () => document.querySelector(".assistant-orb-face") as HTMLElement;
const childClasses = () => [...face().children].map((c) => c.className);

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
  vi.unstubAllGlobals();
});

async function open() {
  render(<LanguageProvider><AssistantProvider><Launcher /></AssistantProvider></LanguageProvider>);
  fireEvent.click(screen.getByText("launch"));
  await screen.findByTestId("stan-tap");
}

describe("the grid areas have the right children to place (STAN-UI-07E)", () => {
  it("typing view: head, input, actions and output are direct children of the circle's face", async () => {
    await open();
    const cls = childClasses().join(" | ");
    for (const c of ["assistant-orb-head", "stan-compact", "assistant-orb-actions", "assistant-orb-output"]) expect(cls).toContain(c);
  });
  it("voice view: vhead, transcript, activity and the control bar are direct children", async () => {
    await open();
    fireEvent.click(screen.getByTestId("stan-tap"));
    await screen.findByTestId("voice-transcript");
    const cls = childClasses().join(" | ");
    for (const c of ["assistant-orb-vhead", "assistant-orb-transcript", "assistant-orb-activity", "assistant-orb-voicebar"]) expect(cls).toContain(c);
  });
});

describe("side-by-side CSS", () => {
  it("applies only where the phone rules (07D) do not: min-width and min-height 601px", () => {
    expect(block).toContain("@media (min-width: 601px) and (min-height: 601px)");
    // everything lives inside that one media block
    expect(block.slice(0, block.indexOf("@media (min-width"))).not.toMatch(/grid-template/);
  });
  it("places Stan on the left and the conversation on the right, with input and controls underneath, in both views", () => {
    expect(block).toContain('grid-template-areas: "head output" "input input" "actions actions"');
    expect(block).toContain('grid-template-areas: "vhead transcript" "notice notice" "activity activity" "bar bar"');
    expect(block).toMatch(/> \.assistant-orb-output \{[^}]*grid-area: output/);
    expect(block).toMatch(/> \.assistant-orb-transcript \{[^}]*grid-area: transcript/);
  });
  it("starts the conversation below the close button and keeps it scrollable (min-height: 0, no truncation)", () => {
    expect(block).toMatch(/> \.assistant-orb-output \{[^}]*min-height: 0/);
    expect(block).toMatch(/margin-top: calc\(var\(--orb-size\) \* 0\.165\)/);
    expect(block).toMatch(/margin-top: calc\(var\(--orb-size\) \* 0\.12\)/);
    expect(block).not.toMatch(/overflow: hidden|text-overflow|line-clamp|-webkit-line-clamp/);
  });
  it("leaves the animation engine, the artwork and the tasks stage alone", () => {
    expect(block).not.toMatch(/\.sr\b|\.sa\b|\.sx\b|animation|rotate|assistant-orb-stage|assistant-tasks/);
  });
});
