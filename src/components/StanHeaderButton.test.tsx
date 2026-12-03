import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";
import StanHeaderButton from "@/components/StanHeaderButton";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/today",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));

function OtherEntry() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>bottom-bar entry</button>;
}

describe("StanHeaderButton", () => {
  it("opens the one global Assistant, and a second entry point reuses it instead of creating another", async () => {
    window.localStorage.setItem("standup.assistant.introSeen", "1");
    render(
      <LanguageProvider>
        <AssistantProvider>
          <StanHeaderButton />
          <OtherEntry />
        </AssistantProvider>
      </LanguageProvider>
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByTestId("stan-header-btn"));
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "half-typed" } });
    fireEvent.click(screen.getByText("bottom-bar entry"));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("half-typed");
  });

  it("is labelled Stan Ding (and shows the name text for desktop)", () => {
    render(
      <LanguageProvider>
        <AssistantProvider>
          <StanHeaderButton />
        </AssistantProvider>
      </LanguageProvider>
    );
    expect(screen.getByRole("button", { name: "Stan Ding" })).toBeTruthy();
  });
});
