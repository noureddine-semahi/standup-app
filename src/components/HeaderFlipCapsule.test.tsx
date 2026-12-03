import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider } from "@/components/AssistantProvider";
import HeaderFlipCapsule, { FLIP_INTERVAL_MS } from "@/components/HeaderFlipCapsule";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/today",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));

function setViewport(mobile: boolean) {
  window.matchMedia = ((q: string) => ({ matches: mobile && q.includes("760"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null })) as any;
}
function mount() {
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  return render(
    <LanguageProvider>
      <AssistantProvider>
        <HeaderFlipCapsule clock={<div className="standup-header-datetime">03 1:52 AM</div>} />
      </AssistantProvider>
    </LanguageProvider>
  );
}
const capsule = () => document.querySelector(".header-center-capsule") as HTMLElement;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("HeaderFlipCapsule (phones)", () => {
  it("alternates clock and Stan Ding every 5 seconds", () => {
    setViewport(true);
    mount();
    expect(capsule().dataset.face).toBe("clock");
    act(() => { vi.advanceTimersByTime(FLIP_INTERVAL_MS); });
    expect(capsule().dataset.face).toBe("stan");
    act(() => { vi.advanceTimersByTime(FLIP_INTERVAL_MS); });
    expect(capsule().dataset.face).toBe("clock");
  });

  it("tapping the clock reveals Stan immediately; tapping Stan opens the Assistant and pauses rotation", () => {
    setViewport(true);
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Show Stan Ding" }));
    expect(capsule().dataset.face).toBe("stan");
    fireEvent.click(screen.getByTestId("stan-header-btn"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(capsule().dataset.paused).toBe("true");
    act(() => { vi.advanceTimersByTime(FLIP_INTERVAL_MS * 3); });
    expect(capsule().dataset.face).toBe("stan");
  });

  it("the pause toggle stops automatic rotation and a second press resumes it", () => {
    setViewport(true);
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Pause rotation" }));
    act(() => { vi.advanceTimersByTime(FLIP_INTERVAL_MS * 2); });
    expect(capsule().dataset.face).toBe("clock");
    fireEvent.click(screen.getByRole("button", { name: "Resume rotation" }));
    act(() => { vi.advanceTimersByTime(FLIP_INTERVAL_MS); });
    expect(capsule().dataset.face).toBe("stan");
  });

  it("does not rotate while the user is touching or focused on the capsule", () => {
    setViewport(true);
    mount();
    fireEvent.pointerEnter(capsule());
    act(() => { vi.advanceTimersByTime(FLIP_INTERVAL_MS * 2); });
    expect(capsule().dataset.face).toBe("clock");
    fireEvent.pointerLeave(capsule());
    act(() => { vi.advanceTimersByTime(1); }); // the release fires, then a fresh 5 s countdown starts
    act(() => { vi.advanceTimersByTime(FLIP_INTERVAL_MS); });
    expect(capsule().dataset.face).toBe("stan");
  });
});

describe("HeaderFlipCapsule (desktop)", () => {
  it("never rotates and shows no pause control or button role on the clock", () => {
    setViewport(false);
    mount();
    act(() => { vi.advanceTimersByTime(FLIP_INTERVAL_MS * 3); });
    expect(capsule().dataset.face).toBe("clock");
    expect(screen.queryByRole("button", { name: "Pause rotation" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show Stan Ding" })).toBeNull();
    expect(screen.getByTestId("stan-header-btn")).toBeTruthy();
  });
});
