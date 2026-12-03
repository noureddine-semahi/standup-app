import { describe, expect, it } from "vitest";
import { isTodayTasksRequest } from "./todayTasksIntent";

describe("isTodayTasksRequest", () => {
  it.each([
    "Stan, show me today's tasks.",
    "What are my goals today?",
    "Read my tasks for today",
    "muéstrame las tareas de hoy",
    "¿Cuáles son mis objetivos de hoy?",
    "lee mis tareas de hoy",
  ])("matches %s", (s) => expect(isTodayTasksRequest(s)).toBe(true));

  it.each([
    "open today",
    "show my tasks",
    "add a task today",
    "mark my task for today as complete",
    "what is the weather today",
    "",
  ])("does not match %s", (s) => expect(isTodayTasksRequest(s)).toBe(false));
});
