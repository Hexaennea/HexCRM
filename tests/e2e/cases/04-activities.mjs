// Tasks, meetings, calls, calendar.
import { w, go, act, createViaForm, doc, text } from "../lib.mjs";

const createCase = (id, title, m, tag) => ({
  id, module: "Activities", title,
  steps: ["Activities → Create " + m.replace(/s$/, ""), "Fill the required fields", "Save"], expected: "Saved and listed under Activities",
  async run(t) {
    await go(t.A, "activities");
    t.state[m] = await createViaForm(t.A, m, tag);
    t.check(!!t.state[m], "saved");
  },
});

export default [
  createCase("ACT-01", "Create a task", "tasks", "QA Task"),
  {
    id: "ACT-02", module: "Activities", title: "Complete a task",
    steps: ["Task → Complete"], expected: "Status Completed",
    async run(t) {
      await act(t.A, { act: "completeTask", id: t.state.tasks }); await w(1200);
      t.check((await doc("tasks", t.state.tasks))?.status === "Completed", "task completed");
    },
  },
  createCase("ACT-03", "Create a meeting", "meetings", "QA Meeting"),
  createCase("ACT-04", "Log a call", "calls", "QA Call"),
  {
    id: "ACT-05", module: "Activities", title: "Calendar view",
    steps: ["Activities → Calendar"], expected: "Month grid with the meeting on its day",
    async run(t) {
      await go(t.A, "activities"); await act(t.A, { act: "actTab", v: "calendar" }); await w(700);
      t.check((await t.A.$$(".cal .day, .cal td")).length >= 28, "month grid shown");
      t.check((await text(t.A, "#content")).includes("QA Meeting"), "meeting on the calendar");
    },
  },
];
