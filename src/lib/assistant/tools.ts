// Anthropic tool-use schemas for the Dashboard assistant. Kept separate
// from the route handler so the 4 supported actions are easy to review and
// extend on their own. Each tool's `input_schema` follows Anthropic's
// tool-calling JSON Schema format: https://docs.anthropic.com/en/docs/tool-use

export const ASSISTANT_TOOLS = [
  {
    name: "add_goal",
    description:
      "Create a new goal. If the user gives a specific day (today, tomorrow, or a date), schedule it there. If no day is mentioned, add it to the Backlog instead — a holding pen for goals not yet committed to a day.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short goal title." },
        details: { type: "string", description: "Optional extra detail." },
        priority: { type: "integer", minimum: 1, maximum: 5, description: "1 = highest priority, 5 = lowest. Default 3 if unspecified." },
        date_iso: { type: "string", description: "YYYY-MM-DD to schedule on a specific day. Omit entirely to add to the Backlog instead (but see checklist_items)." },
        checklist_items: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional checklist for the goal. When the user gives a list of things (to buy, pack, bring, or steps to do), keep the title short (e.g. 'Go to Costco') and put each thing here as its own short string (e.g. ['Meat', 'Chicken', 'Toilet paper']). A checklist needs a day: if the user gave none, schedule it for today instead of the Backlog.",
        },
      },
      required: ["title"],
    },
  },
  {
    name: "update_goal_status",
    description:
      "Change an existing goal's status. Use the goal_id from the goal list provided in context — match it by title from the user's request. If the new status is 'blocked', you must also ask the user for a reason before calling this (blocked_reason is required for that status). 'missed' is for a goal that simply didn't happen, with no external blocker and no deliberate decision to cancel it — never ask the user for a reason before setting it.",
    input_schema: {
      type: "object",
      properties: {
        goal_id: { type: "string", description: "The id of the goal to update, from the provided goal list." },
        status: {
          type: "string",
          enum: ["not_started", "completed", "in_progress", "blocked", "canceled", "missed"],
          description: "The new status. not_started is what users call 'pending' or 'not started' (also 'reset it'); never use in_progress for that.",
        },
        blocked_reason: { type: "string", description: "Required when status is 'blocked' — why it's blocked." },
      },
      required: ["goal_id", "status"],
    },
  },
  {
    name: "reschedule_goal",
    description: "Move an existing goal to a different day.",
    input_schema: {
      type: "object",
      properties: {
        goal_id: { type: "string", description: "The id of the goal to reschedule, from the provided goal list." },
        to_date_iso: { type: "string", description: "YYYY-MM-DD to move the goal to." },
        reason: { type: "string", description: "Optional reason for rescheduling." },
      },
      required: ["goal_id", "to_date_iso"],
    },
  },
  {
    name: "move_goal_to_backlog",
    description:
      "Move an already-scheduled goal into the undated Backlog — for a goal the user isn't sure they'll get to on any particular day. Notes, checklist items, and attached files on the goal are not preserved; mention that if it seems relevant.",
    input_schema: {
      type: "object",
      properties: {
        goal_id: { type: "string", description: "The id of the goal to move, from the provided goal list." },
      },
      required: ["goal_id"],
    },
  },
  {
    name: "edit_checklist",
    description:
      "Change the checklist of an existing goal: check off items, mark them missing (couldn't find / out of stock), uncheck them (back to pending), remove them, or add new ones. Name items by their text as shown in that goal's checklist (a few words is enough, e.g. 'milk'). Use all=true with no items to apply it to every item. Marking the whole goal done is update_goal_status, not this.",
    input_schema: {
      type: "object",
      properties: {
        goal_id: { type: "string", description: "The id of the goal, from the provided goal list." },
        action: { type: "string", enum: ["check", "missing", "uncheck", "remove", "add"], description: "What to do with the items: check = done, missing = couldn't get it, uncheck = back to pending." },
        items: { type: "array", items: { type: "string" }, description: "Item texts to act on (for 'add', the new items). For check/missing/uncheck/remove, pass each name EXACTLY as the user said it -- one entry per thing they named. Never expand one name into several items yourself: if they said 'cheese', pass ['cheese'] even if the checklist has two cheeses (the app will ask which one they mean)." },
        complete_goal: { type: "boolean", description: "Also mark the whole goal completed -- only when the user asked to finish/complete/close the task as well as its items (e.g. 'check everything and mark it done')." },
        all: { type: "boolean", description: "Apply to every item in the checklist (only with check, uncheck or remove, and no items)." },
      },
      required: ["goal_id", "action"],
    },
  },
  {
    name: "edit_goal",
    description:
      "Edit an existing goal's details: rename it, change its priority (1 is highest, 5 lowest; only one P1 per day), set or clear its time of day, mark it all-day, or set/clear its link. Pass only the fields to change.",
    input_schema: {
      type: "object",
      properties: {
        goal_id: { type: "string", description: "The id of the goal, from the provided goal list." },
        title: { type: "string", description: "The new title." },
        priority: { type: "number", description: "New priority, 1 to 5." },
        time_of_day: { type: "string", description: "24-hour HH:MM (e.g. 14:30). Empty string clears the time." },
        all_day: { type: "boolean", description: "True to make the goal all-day (clears its time)." },
        link_url: { type: "string", description: "A URL to attach. Empty string removes the link." },
      },
      required: ["goal_id"],
    },
  },
  {
    name: "add_goal_note",
    description: "Add a note to an existing goal's 'Actions & notes'.",
    input_schema: {
      type: "object",
      properties: {
        goal_id: { type: "string", description: "The id of the goal, from the provided goal list." },
        note: { type: "string", description: "The note text." },
      },
      required: ["goal_id", "note"],
    },
  },
  {
    name: "close_day",
    description:
      "Finish/close today (the 'Slide to Finish Today' action). Every task must already have a status and none can be in progress -- if not, the app says what's missing; don't try to fix that by guessing statuses.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "reopen_day",
    description: "Reopen today after it was closed (the 'Slide to Reopen Today' action).",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "save_plan",
    description: "Save tomorrow's plan ('Save Plan'). Needs at least 3 tasks and today closed.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "submit_plan",
    description: "Submit tomorrow's plan ('Submit Plan'). Needs 3 to 10 tasks and today closed.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "remove_goal",
    description:
      "Permanently delete a goal — use this when the user asks to remove, delete, or get rid of a goal entirely (not reschedule it, not move it to Backlog). This cannot be undone, and any notes, checklist items, or attached files on the goal are permanently deleted with it.",
    input_schema: {
      type: "object",
      properties: {
        goal_id: { type: "string", description: "The id of the goal to delete, from the provided goal list." },
      },
      required: ["goal_id"],
    },
  },
] as const;
