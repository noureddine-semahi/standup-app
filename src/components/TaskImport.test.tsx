import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { LanguageProvider } from "@/lib/i18n/LanguageProvider";
import TaskImport from "@/components/TaskImport";
import { TaskImportError, type ImportDay } from "@/lib/taskImport";
import { addDays, toISODate } from "@/lib/supabase/db";
import { en } from "@/lib/i18n/en";
import { es } from "@/lib/i18n/es";

// TASK-IMPORT-01C: the import pop-up. The scan and the saving are both stand-ins: no image leaves, nothing is written.
vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));
const scan = vi.fn();
vi.mock("@/lib/scanListImage", () => ({ scanListImage: (...a: unknown[]) => scan(...a) }));
const importTasks = vi.fn();
const loadImportDay = vi.fn();
vi.mock("@/lib/taskImport", async (original) => ({
  ...(await original<typeof import("@/lib/taskImport")>()),
  importTasks: (...a: unknown[]) => importTasks(...a),
  loadImportDay: (...a: unknown[]) => loadImportDay(...a),
}));

const today = toISODate(new Date());
const tomorrow = toISODate(addDays(new Date(), 1));
const open: ImportDay = { blocked: null, remaining: 8, tasks: [{ id: "g1", title: "Errands" }] };
const onImported = vi.fn();

const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const items = () => screen.queryAllByRole("textbox", { name: /^Item \d+$/ }).map((x) => (x as HTMLInputElement).value);
const pickFile = (testid = "task-import-upload") => fireEvent.change(screen.getByTestId(testid), { target: { files: [new File(["x"], "list.png", { type: "image/png" })] } });
function show(props: Partial<React.ComponentProps<typeof TaskImport>> = {}) {
  render(<LanguageProvider><TaskImport pageDateISO={today} onImported={onImported} {...props} /></LanguageProvider>);
}
async function toReview(props: Partial<React.ComponentProps<typeof TaskImport>> = {}) {
  show(props);
  fireEvent.click(button("Import from photo"));
  await screen.findByRole("dialog");
  pickFile();
  await screen.findByRole("textbox", { name: "Item 1" });
}
async function toDestination(props: Partial<React.ComponentProps<typeof TaskImport>> = {}) {
  await toReview(props);
  fireEvent.click(button(/^Next/));
  await screen.findByText(/Room for/);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  scan.mockResolvedValue(["Milk", "Eggs", "Bread"]);
  loadImportDay.mockResolvedValue(open);
  importTasks.mockImplementation(async (r: { mode: string; dateISO: string; items: string[] }) => ({ mode: r.mode, dateISO: r.dateISO, count: r.items.length }));
});

describe("opening", () => {
  it("offers a photo or an upload, and says where the image goes", async () => {
    show();
    fireEvent.click(button("Import from photo"));
    await screen.findByRole("dialog");
    expect(screen.getByTestId("task-import-camera").getAttribute("capture")).toBe("environment");
    expect(screen.getByTestId("task-import-upload").hasAttribute("capture")).toBe(false);
    expect(screen.getByText(/is sent to the AI service/)).toBeTruthy();
  });

  it("saves the page's draft first, and stays closed if that fails", async () => {
    const onBeforeOpen = vi.fn().mockResolvedValue(false);
    show({ onBeforeOpen });
    fireEvent.click(button("Import from photo"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn't be saved/);
    expect(screen.queryByRole("dialog")).toBeNull();
    onBeforeOpen.mockResolvedValue(true);
    fireEvent.click(button("Import from photo"));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it.each([
    ["finds nothing", () => scan.mockResolvedValue([]), /Couldn't find a list/],
    ["fails", () => scan.mockRejectedValue(new Error("Scan limit reached.")), /Scan limit reached/],
  ])("stays on the first step when the scan %s", async (_n, arrange, text) => {
    arrange();
    show();
    fireEvent.click(button("Import from photo"));
    pickFile();
    expect((await screen.findByRole("alert")).textContent).toMatch(text);
    expect(screen.getByTestId("task-import-upload")).toBeTruthy();
  });

  it("ignores a result that arrives after cancelling", async () => {
    let reply!: (v: string[]) => void;
    scan.mockReturnValue(new Promise<string[]>((r) => (reply = r)));
    show();
    fireEvent.click(button("Import from photo"));
    pickFile();
    fireEvent.click(button("Cancel"));
    await act(async () => reply(["Late"]));
    expect(items()).toEqual([]);
    expect(screen.getByTestId("task-import-upload")).toBeTruthy();
  });
});

describe("review and create", () => {
  it("saves exactly what was edited, added, removed, reordered and ticked, and only on Create", async () => {
    await toReview();
    fireEvent.change(screen.getByRole("textbox", { name: "Item 1" }), { target: { value: "Oat milk" } });
    fireEvent.click(button("Add a line"));
    fireEvent.change(screen.getByRole("textbox", { name: "Item 4" }), { target: { value: "Jam" } });
    fireEvent.click(button("Move item 4 up"));
    fireEvent.click(button("Remove item 2"));
    expect(items()).toEqual(["Oat milk", "Jam", "Bread"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Include: Bread" }));
    fireEvent.click(button("Next (2)"));
    await screen.findByText("Room for 8 more tasks on this date.");
    expect(importTasks).not.toHaveBeenCalled();
    fireEvent.click(button("Create 2 tasks"));
    await screen.findByText(/^Created 2 tasks on/);
    expect(importTasks).toHaveBeenCalledWith({ mode: "tasks", dateISO: today, items: ["Oat milk", "Jam"] }, today);
    expect(onImported).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link", { name: /^View/ })).toBeNull();
    fireEvent.click(button("Done"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("can untick and tick everything", async () => {
    await toReview();
    const all = screen.getByRole("checkbox", { name: /Select all/ });
    fireEvent.click(all);
    expect(button("Next (0)").disabled).toBe(true);
    fireEvent.click(all);
    expect(button("Next (3)").disabled).toBe(false);
  });

  it("creates on another date and links to it", async () => {
    await toDestination();
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: tomorrow } });
    await waitFor(() => expect(button("Create 3 tasks").disabled).toBe(false));
    expect(loadImportDay).toHaveBeenLastCalledWith(tomorrow, today);
    fireEvent.click(button("Create 3 tasks"));
    expect((await screen.findByRole("link", { name: /^View/ })).getAttribute("href")).toBe("/standup/tomorrow");
  });

  it("needs a name for one task with a checklist", async () => {
    await toDestination();
    fireEvent.click(screen.getByRole("radio", { name: "One task with a checklist" }));
    expect(button("Create task with 3 items").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Task name"), { target: { value: "Groceries" } });
    fireEvent.click(button("Create task with 3 items"));
    await screen.findByText(/^Created a task with 3 items/);
    expect(importTasks.mock.calls[0][0]).toMatchObject({ mode: "checklist", title: "Groceries" });
  });

  it("needs a chosen task to add to", async () => {
    await toDestination();
    fireEvent.click(screen.getByRole("radio", { name: /existing task/ }));
    expect(button("Add 3 items").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Task"), { target: { value: "g1" } });
    fireEvent.click(button("Add 3 items"));
    await screen.findByText(/^Added 3 items/);
    expect(importTasks.mock.calls[0][0]).toMatchObject({ mode: "append", goalId: "g1" });
  });

  it.each([
    [{ blocked: null, remaining: 2, tasks: [] }, /A day holds 10 tasks. There's room for 2 more/],
    [{ blocked: "locked", remaining: 0, tasks: [] }, /locked/],
    [{ blocked: "closed", remaining: 0, tasks: [] }, /already finished/],
  ])("will not create on a date that can't take them: %j", async (day, text) => {
    loadImportDay.mockResolvedValue(day);
    await toReview();
    fireEvent.click(button(/^Next/));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(button("Create 3 tasks").disabled).toBe(true);
  });

  it("saves once however often Create is tapped, and can't be dismissed meanwhile", async () => {
    let finish!: (v: unknown) => void;
    importTasks.mockReturnValue(new Promise((r) => (finish = r)));
    await toDestination();
    const create = button("Create 3 tasks");
    fireEvent.click(create);
    fireEvent.click(create);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(button("Close").disabled).toBe(true);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(importTasks).toHaveBeenCalledTimes(1);
    await act(async () => finish({ mode: "tasks", dateISO: today, count: 3 }));
  });

  it("keeps the list when saving fails, and reads the date again", async () => {
    importTasks.mockRejectedValueOnce(new TaskImportError("limit", 1));
    await toDestination();
    fireEvent.click(button("Create 3 tasks"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/room for 1 more/);
    expect(onImported).not.toHaveBeenCalled();
    expect(loadImportDay).toHaveBeenCalledTimes(2);
    fireEvent.click(button("Back"));
    expect(items()).toEqual(["Milk", "Eggs", "Bread"]);
  });
});

describe("privacy disclosure", () => {
  it("says in both languages that chosen images go to the AI provider", () => {
    expect(en["privacy.providersBody"]).toMatch(/image you choose .* sent to the AI provider configured/);
    expect(es["privacy.providersBody"]).toMatch(/imagen que elijas .* se envía al proveedor de IA configurado/);
  });
});
