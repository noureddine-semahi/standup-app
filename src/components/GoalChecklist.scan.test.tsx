import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { useState } from "react";
import type { ChecklistItem } from "@/lib/supabase/db";

const api = vi.hoisted(() => ({
  addChecklistItem: vi.fn(),
  addChecklistItems: vi.fn(),
  deleteChecklistItem: vi.fn(),
  setChecklistItemStatus: vi.fn(),
  updateChecklistItemText: vi.fn(),
  getLists: vi.fn(),
  getListItemsForLists: vi.fn(),
  attachListToGoal: vi.fn(),
}));
vi.mock("@/lib/supabase/db", () => ({ ...api }));
vi.mock("@/lib/supabase/client", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) } },
}));
vi.mock("@/lib/imageResize", () => ({
  resizeImageForScan: async () => ({ base64: "AAAA", mimeType: "image/jpeg" }),
}));

import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import GoalChecklist from "./GoalChecklist";

const mk = (id: string, text: string, position: number): ChecklistItem => ({
  id, goal_id: "g1", user_id: "u1", text, is_checked: false, status: "pending", position, created_at: "2026-11-01T00:00:00Z",
});

let latest: ChecklistItem[] = [];
function Harness() {
  const [items, setItems] = useState<ChecklistItem[]>([mk("a", "Existing", 0)]);
  latest = items;
  return <GoalChecklist goalId="g1" items={items} onItemsChange={setItems} />;
}

function mount() {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} });
  return render(
    <LanguageProvider>
      <Harness />
    </LanguageProvider>
  );
}

function pickImage() {
  const input = screen.getByTestId("checklist-scan-input") as HTMLInputElement;
  const file = new File(["x"], "list.png", { type: "image/png" });
  fireEvent.change(input, { target: { files: [file] } });
}

function mockScanResponse(ok: boolean, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({ ok, json: async () => body });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.addChecklistItems.mockImplementation(async (_goalId: string, texts: string[]) =>
    texts.map((text, i) => mk(`new${i}`, text, 1 + i))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("scan a list from an image", () => {
  it("sends the image with the user's token, lets them review, and adds only the kept lines", async () => {
    const fetchMock = mockScanResponse(true, { items: ["Milk", "Eggs", "Bread"], remaining: 19 });
    mount();
    pickImage();

    await screen.findByTestId("checklist-scan-review");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/checklist-scan");
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body)).toEqual({ imageBase64: "AAAA", mimeType: "image/jpeg" });
    // Nothing is saved before confirmation.
    expect(api.addChecklistItems).not.toHaveBeenCalled();

    // Drop "Eggs", fix "Bread" -> "Whole wheat bread".
    fireEvent.click(screen.getByRole("checkbox", { name: /Eggs/ }));
    const breadInput = screen.getAllByDisplayValue("Bread")[0];
    fireEvent.change(breadInput, { target: { value: "Whole wheat bread" } });

    fireEvent.click(screen.getByRole("button", { name: "Add 2 items" }));
    await waitFor(() => expect(api.addChecklistItems).toHaveBeenCalledWith("g1", ["Milk", "Whole wheat bread"]));
    await waitFor(() => expect(latest.map((i) => i.text)).toEqual(["Existing", "Milk", "Whole wheat bread"]));
    expect(screen.queryByTestId("checklist-scan-review")).toBeNull();
  });

  it("cancel discards the scan without saving", async () => {
    mockScanResponse(true, { items: ["Milk"] });
    mount();
    pickImage();
    await screen.findByTestId("checklist-scan-review");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("checklist-scan-review")).toBeNull();
    expect(api.addChecklistItems).not.toHaveBeenCalled();
  });

  it("shows a message when no list was found", async () => {
    mockScanResponse(true, { items: [] });
    mount();
    pickImage();
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't find a list/i);
    expect(screen.queryByTestId("checklist-scan-review")).toBeNull();
  });

  it("surfaces the server's error message (e.g. usage cap reached)", async () => {
    mockScanResponse(false, { message: "You've used all 20 free assistant actions for this period." });
    mount();
    pickImage();
    expect(await screen.findByRole("alert")).toHaveTextContent(/used all 20/);
  });

  it("keeps the review open and shows an error if saving fails", async () => {
    mockScanResponse(true, { items: ["Milk"] });
    api.addChecklistItems.mockRejectedValue(new Error("db"));
    mount();
    pickImage();
    await screen.findByTestId("checklist-scan-review");
    fireEvent.click(screen.getByRole("button", { name: "Add 1 items" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't add the items/i);
    expect(screen.getByTestId("checklist-scan-review")).toBeTruthy();
    expect(latest.map((i) => i.text)).toEqual(["Existing"]);
  });
});
