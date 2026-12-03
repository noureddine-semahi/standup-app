import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import { AssistantProvider, useAssistant } from "@/components/AssistantProvider";

const push = vi.fn();
const back = vi.fn();
let pathname = "/standup/dashboard";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, back, replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(),
}));

// Reaching the AI would need a session; navigation must never get that far.
const getSession = vi.fn(async () => ({ data: { session: null } }));
vi.mock("@/lib/supabase/client", () => ({ supabase: { auth: { getSession: () => getSession() } } }));

const fetchSpy = vi.fn();

function Launcher() {
  const { openAssistant } = useAssistant();
  return <button onClick={openAssistant}>launch</button>;
}

function mount() {
  window.localStorage.setItem("standup.assistant.introSeen", "1");
  return render(
    <LanguageProvider>
      <AssistantProvider>
        <Launcher />
      </AssistantProvider>
    </LanguageProvider>
  );
}

async function openAndSend(text: string) {
  fireEvent.click(screen.getByText("launch"));
  const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  return box;
}

beforeEach(() => {
  push.mockReset();
  back.mockReset();
  getSession.mockClear();
  fetchSpy.mockReset();
  pathname = "/standup/dashboard";
  window.localStorage.clear();
  vi.stubGlobal("fetch", fetchSpy);
});

describe("Assistant navigation (local, no AI)", () => {
  it("opens a page, confirms it, makes no AI request, and stays open", async () => {
    mount();
    await openAndSend("Take me to my calendar");
    expect(push).toHaveBeenCalledWith("/standup/calendar");
    expect(await screen.findByText("Calendar opened.")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
    // still open and ready for the next instruction
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  });

  it("handles several commands in a row in the same open Assistant", async () => {
    mount();
    const box = await openAndSend("open notes");
    await screen.findByText("Notes opened.");
    fireEvent.change(box, { target: { value: "go to my dashboard" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText("Dashboard opened.");
    expect(push.mock.calls.map((c) => c[0])).toEqual(["/standup/tools?tab=notes", "/standup/dashboard"]);
  });

  it("tells an already-open Tools page to switch tab instead of relying on a reload", async () => {
    pathname = "/standup/tools";
    const heard: any[] = [];
    window.addEventListener("standup:tab", (e) => heard.push((e as CustomEvent).detail));
    mount();
    await openAndSend("show me my backlog");
    await screen.findByText("Backlog opened.");
    expect(push).toHaveBeenCalledWith("/standup/tools?tab=backlog");
    expect(heard).toContainEqual({ page: "/standup/tools", tab: "backlog" });
  });

  it("opens the Financial Planner tab in Finances, stays open, and uses no AI credits", async () => {
    pathname = "/standup/finances";
    const heard: any[] = [];
    const listener = (e: Event) => heard.push((e as CustomEvent).detail);
    window.addEventListener("standup:tab", listener);
    mount();
    await openAndSend("take me to the financial planner");
    expect(await screen.findByText("Finances › Planner opened.")).toBeTruthy();
    expect(push).toHaveBeenCalledWith("/standup/finances?tab=planner");
    expect(heard).toContainEqual({ page: "/standup/finances", tab: "planner" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByText(/free actions left/i)).toBeNull();
    window.removeEventListener("standup:tab", listener);
  });

  it("goes back with the router", async () => {
    mount();
    window.history.pushState({}, "", "/a");
    window.history.pushState({}, "", "/b");
    await openAndSend("go back");
    expect(back).toHaveBeenCalled();
    expect(await screen.findByText("Went back.")).toBeTruthy();
  });

  it("asks which one for an ambiguous request and navigates when an option is chosen", async () => {
    mount();
    await openAndSend("show my tasks");
    expect(await screen.findByText("Which one do you mean?")).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Plan Tomorrow" }));
    expect(push).toHaveBeenCalledWith("/standup/tomorrow");
    expect(await screen.findByText("Plan Tomorrow opened.")).toBeTruthy();
  });

  it("explains when it can't open something, still without an AI request", async () => {
    mount();
    await openAndSend("open the moon");
    expect(await screen.findByText(/I can't open that/)).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a date opens that day's page and names the date", async () => {
    mount();
    await openAndSend("open 2026-12-25");
    expect(push).toHaveBeenCalledWith("/standup/date/2026-12-25");
    expect(await screen.findByText(/^Opened .*25/)).toBeTruthy();
  });

  it("a non-navigation request still goes to the normal Assistant path (needs a session -> not signed in)", async () => {
    mount();
    await openAndSend("add a task to call the dentist tomorrow");
    await waitFor(() => expect(getSession).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
  });
});
