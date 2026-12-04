import { describe, it, expect, afterEach, vi } from "vitest";
import { commandText, resolveNavigation } from "./navigation";
import { isTodayTasksRequest } from "./todayTasksIntent";
import { toISODate } from "@/lib/supabase/db";

// STAN-NAV-09: plain requests to go somewhere, as typed or as speech recognition writes them down.
const TODAY = "2026-12-03"; // a Thursday
const outcome = (text: string, today = TODAY) => {
  if (isTodayTasksRequest(text)) return "tasks-presentation"; // the panel asks this first
  const r = resolveNavigation(text, today);
  return r.kind === "go" ? r.path : r.kind;
};

const SUPPORTED: [string, string[]][] = [
  ["/standup/today", ["Take me to today's page.", "Show me today's goals.", "Open today's goals.", "Go to today.", "Show me my goals for today.", "Take me to today’s page.", "Show me what I have planned for today."]],
  ["/standup/tomorrow", ["Go to tomorrow.", "Take me to tomorrow's page.", "Show me what I have planned for tomorrow.", "Open tomorrow's goals.", "Show me my goals for tomorrow.", "Show me what's planned for tomorrow.", "Show me tomorrow."]],
  ["/standup/calendar", ["Open my calendar.", "Show me the calendar.", "Take me to my calendar.", "Go to the calendar.", "Pull up my calendar.", "Could you please bring up the calendar for me?", "Open the calendar now.", "Let's go to the calendar."]],
  ["/standup/tools?tab=routines", ["Open my routines.", "Show me my routines.", "Take me to the routines page."]],
  ["/standup/tools?tab=notes", ["Open my notes.", "Show me my notes.", "Take me to the notes page."]],
  ["back", ["Go back.", "Take me back.", "Return to the previous page.", "Go back to the previous page.", "Take me back to the previous screen", "Go back now.", "Take me back, please."]],
];

/** The ways one command arrives: plain, polite, by name, shouted, and as a transcript with or without punctuation. */
const variants = (command: string) => {
  const bare = command.replace(/[.?!]+$/, "");
  const lower = bare.charAt(0).toLowerCase() + bare.slice(1);
  return [
    command,
    bare.toUpperCase(),
    bare.toLowerCase(),
    `${bare}!!`,
    `Please ${lower}`,
    `Can you ${lower}?`,
    `Stan, could you please ${lower}?`,
    `Hey Stan, ${lower}.`,
    `hey stan ${lower.toLowerCase()}`,
    `Okay Stan. ${bare}, please.`,
    `um, ${lower}`,
    `${bare}, thanks Stan.`,
  ];
};

describe("supported destinations", () => {
  for (const [path, commands] of SUPPORTED) {
    it.each(commands)(`%s -> ${path}`, (command) => {
      expect(outcome(command)).toBe(path);
    });
    it(`every phrasing of those reaches ${path}`, () => {
      // wrappers go around the plain forms; ones that already start politely are covered as written
      const plain = commands.filter((c) => !/^(could|let)/i.test(c));
      const wrong = plain.flatMap(variants).filter((v) => outcome(v) !== path);
      expect(wrong).toEqual([]);
    });
  }

  it("answers the milestone's three examples", () => {
    expect(outcome("Stan, could you please take me to tomorrow's page?")).toBe("/standup/tomorrow");
    expect(outcome("Hey Stan, show me my calendar.")).toBe("/standup/calendar");
    expect(outcome("Can you open my routines?")).toBe("/standup/tools?tab=routines");
  });

  it("keeps the task list beside Stan for tasks, questions and reading aloud", () => {
    for (const c of ["Show me today's tasks.", "Stan, show me today's tasks.", "Read my tasks for today", "What are my goals today?", "Read me today's goals", "muéstrame las tareas de hoy"])
      expect(outcome(c)).toBe("tasks-presentation");
  });
});

describe("requests that must not navigate", () => {
  it.each([
    // creating, editing, rescheduling, completing, deleting
    "Add a goal for tomorrow", "Create a goal to review the budget tomorrow", "Add a note: go back to the store", "Edit tomorrow's goal", "Rename my calendar goal",
    "Move this goal to tomorrow", "Reschedule my workout to tomorrow", "Take my goal back to today", "Mark today's goals complete", "Delete tomorrow's goals", "Stan, delete my notes", "Remove my routines",
    // a destination followed by something to do there
    "Open tomorrow's goals and delete them", "Go to tomorrow and add a task", "Show me the notes and delete them", "Open my calendar and move my workout",
    // questions and statements
    "What is the weather tomorrow?", "What's on my plan for tomorrow?", "Am I busy tomorrow?", "How many goals do I have tomorrow?", "What did I do yesterday?", "Tomorrow I need to call Sam",
    "Show me how to create routines", "Show me what is blocked", "Show me tomorrow's weather", "Show me what I have planned for the team offsite",
    // ambiguous or merely similar
    "Don't open my calendar", "Go back to sleep", "Take me back to the gym tomorrow", "Pull up a chair and add a goal", "Bring up the budget with Sam tomorrow",
    "Stan", "Hey Stan", "please", "Thanks Stan", "tomorrow please add milk",
  ])("%s", (text) => {
    expect(resolveNavigation(text, TODAY).kind).toBe("none");
  });

  it("says it can't open an unsupported destination rather than guessing one", () => {
    for (const c of ["Open the moon", "Hey Stan, open the pod bay doors", "Take me to admin billing"]) expect(outcome(c)).toBe("unknown");
  });

  it("still asks which one when 'tasks' could mean several pages", () => {
    expect(outcome("Stan, show me my tasks")).toBe("ambiguous");
  });

  it("strips only wrapping words, never words inside the command", () => {
    expect(commandText("Hey Stan, um, could you please open my notes now, thanks!")).toBe("open my notes");
    expect(commandText("Add a note called thanks Sam for the help")).toBe("add a note called thanks sam for the help");
  });
});

describe("today and tomorrow follow the user's local date", () => {
  const zone = process.env.TZ;
  afterEach(() => {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const at = (tz: string, instant: string) => {
    process.env.TZ = tz;
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    const today = toISODate(new Date()); // the same call the Assistant makes
    const date = (c: string) => {
      const r = resolveNavigation(c, today);
      return r.kind === "go" ? r.dateISO : r.kind;
    };
    return { today: date("Take me to today's page"), tomorrow: date("Take me to tomorrow's page") };
  };

  it.each([
    ["a normal weekday", "America/Chicago", "2026-12-03T18:00:00Z", "2026-12-03", "2026-12-04"],
    ["the last day of a month", "America/Chicago", "2026-11-30T18:00:00Z", "2026-11-30", "2026-12-01"],
    ["31 December into January", "America/Chicago", "2026-12-31T18:00:00Z", "2026-12-31", "2027-01-01"],
    ["a minute before local midnight", "America/Chicago", "2027-01-01T05:59:00Z", "2026-12-31", "2027-01-01"],
    ["a minute after local midnight", "America/Chicago", "2027-01-01T06:01:00Z", "2027-01-01", "2027-01-02"],
    ["west of UTC, where UTC is already the next day", "America/Los_Angeles", "2027-01-01T02:00:00Z", "2026-12-31", "2027-01-01"],
    ["east of UTC, where UTC is still the day before", "Asia/Tokyo", "2026-12-31T20:00:00Z", "2027-01-01", "2027-01-02"],
    ["the night clocks spring forward", "America/New_York", "2027-03-14T04:30:00Z", "2027-03-13", "2027-03-14"],
    ["a leap day", "Europe/Paris", "2028-02-28T12:00:00Z", "2028-02-28", "2028-02-29"],
  ])("%s", (_name, tz, instant, today, tomorrow) => {
    expect(at(tz, instant)).toEqual({ today, tomorrow });
  });
});
