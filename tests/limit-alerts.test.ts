import { test } from "node:test";
import assert from "node:assert/strict";
import { limitAlerts, type AlertState } from "../src/agents/limit-alerts.ts";
import type { LimitRow } from "../src/dashboard/services/agents-model.ts";

const AT = 1_800_000_000_000;
const row = (pct: number, at = AT): LimitRow[] => [{ name: "Claude", main: { label: "5-hour", pct, resetsAt: at, resetsIn: "2 h", tone: "ok" } }];

function run(steps: LimitRow[][]) {
  let state: AlertState = {};
  return steps.map((rows) => { const r = limitAlerts(state, rows); state = r.state; return r.alerts.map((a) => a.title); });
}

test("80 % warns once, 85 % doesn't repeat", () => {
  assert.deepEqual(run([row(70), row(80), row(85), row(85)]), [[], ["Claude 5-hour limit at 80 %"], [], []]);
});

test("79 → 96 gives one 95 % alert, not two", () => {
  assert.deepEqual(run([row(79), row(96), row(99)]), [[], ["Claude 5-hour limit almost used up"], []]);
});

test("a reset brings a 'back' message, then warnings can come again", () => {
  assert.deepEqual(run([row(90), row(3, AT + 5 * 3600_000), row(82, AT + 5 * 3600_000)]),
    [["Claude 5-hour limit at 90 %"], ["Claude 5-hour limit is back"], ["Claude 5-hour limit at 82 %"]]);
  // the reset passed but the time wasn't refreshed yet: the use drops to 0 → back
  assert.deepEqual(run([row(96), row(0)]), [["Claude 5-hour limit almost used up"], ["Claude 5-hour limit is back"]]);
});

test("no back message for a window that never warned; balances and missing reset times are ignored", () => {
  assert.deepEqual(run([row(10), row(5, AT + 1)]), [[], []]);
  const odd: LimitRow[] = [{ name: "DeepSeek", balance: "$4 left" }, { name: "Codex", main: { label: "5-hour", pct: 99, resetsAt: 0, resetsIn: "", tone: "bad" } }];
  assert.deepEqual(run([odd]), [[]]);
});

test("the same window from another source (reset a few seconds off) is not new", () => {
  assert.deepEqual(run([row(96), row(96, AT + 40_000), row(96, AT - 2_000), row(97)]), [["Claude 5-hour limit almost used up"], [], [], []]);
  // a real new window, hours later, still counts
  assert.deepEqual(run([row(96), row(10, AT + 5 * 3600_000)]), [["Claude 5-hour limit almost used up"], ["Claude 5-hour limit is back"]]);
});
