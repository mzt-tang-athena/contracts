import { Clock, rowId, tickTask } from "../dist/index.js";
import { openSqlite } from "../dist/sqlite.js";

const [, , file, id, point] = process.argv;
const db = openSqlite(file);
const clock = new Clock(db, "kill");
const die = () => process.kill(process.pid, "SIGKILL");
tickTask(db, clock, rowId.parse(id), {
  parent: { completed: "2026-12-09T18:31:00" },
  successor: {
    due: "2026-12-10T18:30",
    cells: {
      kind: "tasks",
      name: "Take supplements 2026-12-10",
      title: "Take supplements",
      created: "2026-12-09T18:31:00",
      recurrence: "FREQ=DAILY",
      previous_id: id,
    },
  },
  hook: (step) => {
    if (step === point) die();
  },
});
if (point === "after-commit") die();
process.exit(0);
