import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, act } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider } from "@/components/AssistantProvider";
import StanOutfitSync from "@/components/stan-world/StanOutfitSync";
import StanMascot from "@/components/StanMascot";
import StanWardrobePage from "./page";

// STAN-WORLD-02. Auth is an in-memory stand-in: no network, no real account.
type User = { id: string; user_metadata: Record<string, unknown> };
const auth = vi.hoisted(() => ({
  session: null as { user: { id: string; user_metadata: Record<string, unknown> } } | null,
  server: null as { id: string; user_metadata: Record<string, unknown> } | null,
  listeners: new Set<(event: string, session: unknown) => void>(),
  updates: [] as unknown[],
  fail: false,
  from: vi.fn(),
}));
const emit = (event: string) => auth.listeners.forEach((l) => l(event, auth.session));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/standup/stan/wardrobe",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    from: auth.from,
    rpc: auth.from,
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => ({ data: { user: auth.server }, error: null }),
      onAuthStateChange: (l: (event: string, session: unknown) => void) => {
        auth.listeners.add(l);
        queueMicrotask(() => l("INITIAL_SESSION", auth.session));
        return { data: { subscription: { unsubscribe: () => auth.listeners.delete(l) } } };
      },
      // Like GoTrue: metadata is merged, and a null removes its key.
      updateUser: async ({ data }: { data: Record<string, unknown> }) => {
        auth.updates.push(data);
        if (auth.fail) return { data: { user: null }, error: new Error("offline") };
        const meta = { ...auth.server!.user_metadata, ...data };
        for (const k of Object.keys(meta)) if (meta[k] === null) delete meta[k];
        auth.server = { ...auth.server!, user_metadata: meta };
        auth.session = { user: auth.server };
        emit("USER_UPDATED");
        return { data: { user: auth.server }, error: null };
      },
    },
  },
}));

const account = (id: string, meta: Record<string, unknown> = {}): User => ({ id, user_metadata: meta });
function signIn(user: User, serverUser: User = user) {
  auth.session = { user };
  auth.server = serverUser;
}
function mount() {
  return render(
    <LanguageProvider>
      <StanOutfitSync />
      <AssistantProvider>
        <StanWardrobePage />
        <div data-testid="elsewhere">
          <StanMascot state="idle" height={38} />
        </div>
      </AssistantProvider>
    </LanguageProvider>
  );
}
const radio = (name: RegExp) => screen.getByRole("radio", { name }) as HTMLInputElement;
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const fitting = () => screen.getByTestId("stan-fitting").querySelector(".stan-mascot")!;
const elsewhere = () => screen.getByTestId("elsewhere").querySelector(".stan-mascot")!;
const ready = () => waitFor(() => expect(screen.getByRole("group", { name: "Looks" })).not.toHaveProperty("disabled", true));

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  auth.session = null;
  auth.server = null;
  auth.updates = [];
  auth.fail = false;
  auth.from.mockClear();
  auth.listeners.clear();
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Stan's Wardrobe", () => {
  it("offers the classic look and three accessories, starting on classic with nothing to apply", async () => {
    signIn(account("a"));
    mount();
    await ready();
    expect(screen.getAllByRole("radio")).toHaveLength(4);
    expect(radio(/Classic/).checked).toBe(true);
    expect(fitting().querySelector(".stan-wear")).toBeNull();
    expect(button("Apply").disabled).toBe(true);
    expect(button("Restore default").disabled).toBe(true);
    expect(screen.getByRole("link", { name: "Back to Stan's World" }).getAttribute("href")).toBe("/standup/stan");
  });

  it("previewing changes only the fitting Stan and saves nothing", async () => {
    signIn(account("a"));
    mount();
    await ready();
    fireEvent.click(radio(/Gold glasses/));
    expect(fitting().getAttribute("data-outfit")).toBe("glasses");
    expect(screen.getByRole("img", { name: "Preview of Stan: Gold glasses" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Previewing Gold glasses. Not saved yet.");
    expect(elsewhere().querySelector(".stan-wear")).toBeNull();
    expect(auth.updates).toEqual([]);
  });

  it("Apply saves to the account and every Stan wears it", async () => {
    signIn(account("a", { display_name: "Tester" }));
    mount();
    await ready();
    fireEvent.click(radio(/Red bow tie/));
    fireEvent.click(button("Apply"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved. Stan is wearing it."));
    expect(auth.updates).toEqual([{ stan_outfit: "bowtie" }]);
    expect(auth.server!.user_metadata).toEqual({ display_name: "Tester", stan_outfit: "bowtie" }); // other preferences untouched
    expect(elsewhere().querySelector('[data-accessory="bowtie"]')).toBeTruthy();
    expect(radio(/Red bow tie.*Wearing/).checked).toBe(true);
    expect(button("Apply").disabled).toBe(true);
    expect(auth.from).not.toHaveBeenCalled(); // no table is read or written
    expect(fetch).not.toHaveBeenCalled(); // and the Assistant is not involved
  });

  it("shows the saved look after a reload, and Restore default removes it", async () => {
    signIn(account("a", { stan_outfit: "scarf" }));
    mount();
    await waitFor(() => expect(elsewhere().getAttribute("data-outfit")).toBe("scarf"));
    expect(radio(/Teal scarf/).checked).toBe(true);
    fireEvent.click(button("Restore default"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Stan is back to his classic look."));
    expect(auth.updates).toEqual([{ stan_outfit: null }]);
    expect(elsewhere().querySelector(".stan-wear")).toBeNull();
    expect(radio(/Classic/).checked).toBe(true);
  });

  it("with nothing saved, Restore default only drops the preview", async () => {
    signIn(account("a"));
    mount();
    await ready();
    fireEvent.click(radio(/Teal scarf/));
    fireEvent.click(button("Restore default"));
    expect(radio(/Classic/).checked).toBe(true);
    expect(auth.updates).toEqual([]);
  });

  it("a failed save changes nothing, says so, and can be retried", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    signIn(account("a"));
    auth.fail = true;
    mount();
    await ready();
    fireEvent.click(radio(/Gold glasses/));
    fireEvent.click(button("Apply"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Couldn't save"));
    expect(elsewhere().querySelector(".stan-wear")).toBeNull();
    expect(fitting().getAttribute("data-outfit")).toBe("glasses");
    auth.fail = false;
    fireEvent.click(button("Apply"));
    await waitFor(() => expect(elsewhere().getAttribute("data-outfit")).toBe("glasses"));
    vi.mocked(console.error).mockRestore();
  });

  it("takes the account's current choice over an older stored session, and keeps it through a repeated sign-in event", async () => {
    signIn(account("a"), account("a", { stan_outfit: "glasses" })); // changed on another device
    mount();
    await waitFor(() => expect(elsewhere().getAttribute("data-outfit")).toBe("glasses"));
    act(() => emit("SIGNED_IN"));
    expect(elsewhere().getAttribute("data-outfit")).toBe("glasses");
  });

  it("never carries one account's look to another, or to a signed-out visitor", async () => {
    signIn(account("a", { stan_outfit: "scarf" }));
    mount();
    await waitFor(() => expect(elsewhere().getAttribute("data-outfit")).toBe("scarf"));
    signIn(account("b"));
    act(() => emit("SIGNED_IN"));
    expect(elsewhere().hasAttribute("data-outfit")).toBe(false);
    signIn(account("a", { stan_outfit: "scarf" }));
    act(() => emit("SIGNED_IN"));
    auth.session = null;
    auth.server = null;
    act(() => emit("SIGNED_OUT"));
    expect(elsewhere().hasAttribute("data-outfit")).toBe(false);
  });

  it("treats an unknown saved value as the default", async () => {
    signIn(account("a", { stan_outfit: "<script>" }));
    mount();
    await ready();
    expect(elsewhere().querySelector(".stan-wear")).toBeNull();
    expect(radio(/Classic/).checked).toBe(true);
  });

  it("is translated", async () => {
    window.localStorage.setItem("standup-language", "es");
    signIn(account("a"));
    mount();
    expect(await screen.findByRole("heading", { level: 1, name: "Armario" })).toBeTruthy();
    for (const name of [/Clásico/, /Gafas doradas/, /Pajarita roja/, /Bufanda turquesa/]) expect(radio(name)).toBeTruthy();
    expect(button("Aplicar")).toBeTruthy();
    expect(button("Restaurar original")).toBeTruthy();
  });
});

describe("accessories on the shared mascot", () => {
  it("the default look adds nothing to Stan", () => {
    const { container } = render(<StanMascot expressive />);
    expect(container.querySelector(".stan-wear")).toBeNull();
    expect(container.querySelector(".stan-mascot")!.hasAttribute("data-outfit")).toBe(false);
  });

  it("on the rig, glasses ride on the head and neckwear sits under the arms", () => {
    const glasses = render(<StanMascot expressive outfit="glasses" />).container;
    expect(glasses.querySelectorAll(".stan-wear")).toHaveLength(1);
    expect(glasses.querySelector('.sr-head > [data-accessory="glasses"]')).toBeTruthy();
    for (const outfit of ["bowtie", "scarf"] as const) {
      const c = render(<StanMascot expressive outfit={outfit} />).container;
      const wear = c.querySelector(`.sr-all > [data-accessory="${outfit}"]`)!;
      expect(wear.previousElementSibling?.classList.contains("sr-head")).toBe(true);
      expect(wear.nextElementSibling?.classList.contains("sa")).toBe(true);
    }
  });

  it.each(["glasses", "bowtie", "scarf"] as const)("the plain sprite wears the %s once, in every state", (outfit) => {
    for (const state of ["idle", "greeting", "speaking"] as const) {
      const c = render(<StanMascot state={state} outfit={outfit} />).container;
      expect(c.querySelectorAll(`.stan-mascot-body > [data-accessory="${outfit}"]`)).toHaveLength(1);
    }
  });
});
