import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider } from "@/components/AssistantProvider";
import { resolveNavigation } from "@/lib/assistant/navigation";
import StanWorldPage from "./page";

// STAN-WORLD-01: the page is a place around the existing Stan and Assistant; it reads and writes no data.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/stan",
  useSearchParams: () => new URLSearchParams(),
}));
const from = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) }, from: (...a: unknown[]) => from(...a), rpc: (...a: unknown[]) => from(...a) } }));
const fetchSpy = vi.fn();

function mount() {
  return render(
    <LanguageProvider>
      <AssistantProvider>
        <StanWorldPage />
      </AssistantProvider>
    </LanguageProvider>
  );
}
const section = (id: string) => document.querySelector<HTMLElement>(`[data-section="${id}"]`)!;

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  from.mockClear();
  fetchSpy.mockReset();
  vi.stubGlobal("fetch", fetchSpy);
});

describe("Stan's World", () => {
  it("shows the existing Stan in his room, with a way back", () => {
    mount();
    expect(screen.getByRole("heading", { level: 1, name: "Stan's World" })).toBeTruthy();
    expect(screen.getByTestId("stan-room").querySelector(".stan-mascot[data-expressive='true']")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Dashboard" }).getAttribute("href")).toBe("/standup/dashboard");
  });

  it("tapping Stan opens the one global Assistant, once", async () => {
    mount();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByTestId("stan-room-stan"));
    await screen.findByRole("textbox");
    fireEvent.click(screen.getByTestId("stan-room-stan"));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("offers Room and Shop as Coming Soon, with no functionality behind them", () => {
    mount();
    for (const [id, name, body] of [
      ["room", "Room", "Decorating Stan's room isn't available yet."],
      ["shop", "Shop", "There's nothing to buy yet."],
    ]) {
      const card = section(id);
      expect(card.tagName).toBe("BUTTON");
      expect(within(card).getByText(name)).toBeTruthy();
      expect(within(card).getByText("Coming Soon")).toBeTruthy();
      fireEvent.click(card);
      expect(card.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("status").textContent).toContain(body);
    }
    fireEvent.click(section("shop"));
    expect(screen.getByRole("status").textContent).toBe("");
    expect(from).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("opens the Wardrobe", () => {
    mount();
    const card = section("wardrobe");
    expect(card.getAttribute("href")).toBe("/standup/stan/wardrobe");
    expect(within(card).getByText("Change his look")).toBeTruthy();
    expect(within(card).queryByText("Coming Soon")).toBeNull();
  });

  it("sends Achievements to the existing ones in the Profile", () => {
    mount();
    const card = section("achievements");
    expect(card.getAttribute("href")).toBe("/standup/profile#achievements");
    expect(within(card).queryByText("Coming Soon")).toBeNull();
  });

  it("is translated", async () => {
    window.localStorage.setItem("standup-language", "es");
    mount();
    expect(await screen.findByRole("heading", { level: 1, name: "El mundo de Stan" })).toBeTruthy();
    expect(screen.getAllByText("Próximamente")).toHaveLength(2);
  });
});

describe("asking Stan to go there (local, no AI)", () => {
  it.each(["open Stan's World", "go to Stan's world", "take me to Stan world", "Stan, show me Stan's world", "abre el mundo de Stan"])("%s", (words) => {
    expect(resolveNavigation(words, "2026-12-04")).toMatchObject({ kind: "go", path: "/standup/stan" });
  });

  it("leaves other requests alone", () => {
    expect(resolveNavigation("add a task to see the world", "2026-12-04")).toEqual({ kind: "none" });
    expect(resolveNavigation("open today", "2026-12-04")).toMatchObject({ path: "/standup/today" });
  });
});
