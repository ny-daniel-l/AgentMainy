import { test } from "node:test";
import assert from "node:assert/strict";
import * as m from "../src/dashboard/services/agents-model.ts";

const now = Date.parse("2026-11-19T14:00:00");
const s = (sec: number) => Math.round((now + sec * 1000) / 1000); // epoch seconds, as Claude/Codex report

// the shape get_limits returns (limits.rs): epoch seconds for Claude/Codex, an ISO string for Copilot
const full: m.LimitsJson = {
  claude: { main: { used: 62.4, resets: s(2 * 3600 + 600) }, sub: { used: 81, resets: s(3 * 86400) }, main_label: "5-hour", sub_label: "Weekly" },
  codex: { main: { used: 40, resets: s(-60) }, sub: null, main_label: "5-hour", sub_label: "Weekly" },
  copilot: { main: { used: 96, resets: new Date(now + 5 * 86400_000).toISOString() }, sub: { used: 12, resets: new Date(now + 5 * 86400_000).toISOString() }, main_label: "Monthly chat", sub_label: "Premium requests" },
  deepseek: { balance: "3.11", currency: "USD" },
};

test("limit rows: meters with tone and reset text, DeepSeek as a balance", () => {
  const rows = m.limitRows(full, now);
  assert.deepEqual(rows.map((r) => r.name), ["Claude", "Codex", "Copilot", "DeepSeek"]);
  const [claude, codex, copilot, ds] = rows;
  assert.deepEqual([claude.main!.pct, claude.main!.tone, claude.main!.resetsIn, claude.main!.label], [62, "ok", "2 h 10 m", "5-hour"]);
  assert.deepEqual([claude.sub!.pct, claude.sub!.tone, claude.sub!.resetsIn], [81, "warn", "3 d"]);
  assert.equal(copilot.main!.tone, "bad");
  assert.equal(ds.balance, "$3.11 left");
  assert.equal(ds.main, undefined);
  // a reset in the past means the window was not refreshed since: nothing used
  assert.deepEqual([codex.main!.pct, codex.main!.resetsIn, codex.sub], [0, "now", undefined]);
});

test("limit rows: nothing, missing providers, DeepSeek only", () => {
  assert.deepEqual(m.limitRows(null, now), []);
  assert.deepEqual(m.limitRows({ claude: null, codex: null, copilot: null, deepseek: null }, now), []);
  const only = m.limitRows({ deepseek: { balance: "10", currency: "CNY" } }, now);
  assert.deepEqual(only, [{ name: "DeepSeek", balance: "¥10 left" }]);
  assert.equal(m.tightestLimit(only), null);
});

test("tightest limit across main and sub meters", () => {
  const t = m.tightestLimit(m.limitRows(full, now))!;
  assert.deepEqual([t.name, t.meter.label, t.meter.pct], ["Copilot", "Monthly chat", 96]);
  assert.equal(m.tightestLimit([]), null);
});

test("durations", () => {
  assert.equal(m.durationText(20_000), "now");
  assert.equal(m.durationText(12 * 60_000), "12 m");
  assert.equal(m.durationText(65 * 60_000), "1 h 5 m");
  assert.equal(m.durationText(120 * 60_000), "2 h");
  assert.equal(m.durationText((26 * 60 + 3) * 60_000), "1 d 2 h");
  assert.equal(m.runtime(now - 30_000, now), "just now");
  assert.equal(m.runtime(now - 12 * 60_000, now), "12 m");
});

const session = (agent: string, state: string, project: string) =>
  ({ agent, session: `${agent}-1`, state, project, live: "", title: "", tool: "", updatedAt: now, stateSince: now, terminalProgram: "", terminalFocusUrl: "" });

test("filter sessions by state and project; project chips", () => {
  const list = [session("claude", "working", "C:\\dev\\shop-web"), session("codex", "waiting", "C:\\dev\\shop-api"), session("gemini", "done", "C:\\dev\\shop-web")];
  assert.equal(m.filterSessions(list, { state: "all", project: "" }).length, 3);
  assert.deepEqual(m.filterSessions(list, { state: "working", project: "" }).map((x) => x.agent), ["claude"]);
  assert.deepEqual(m.filterSessions(list, { state: "all", project: "C:\\dev\\shop-web" }).map((x) => x.agent), ["claude", "gemini"]);
  assert.deepEqual(m.filterSessions(list, { state: "waiting", project: "C:\\dev\\shop-web" }), []);
  assert.deepEqual(m.projectsOf(list).map(m.folderName), ["shop-api", "shop-web"]);
  assert.equal(m.folderName("/home/ada/notes/"), "notes");
});

test("today's runs: local midnight, newest first, one crossing midnight counts", () => {
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const t = midnight.getTime();
  const run = (id: string, start: number, end: number) => ({ id, agent: "claude", project: "p", title: id, startedAt: start, endedAt: end });
  const runs = m.todayRuns([
    run("yesterday", t - 3 * 3600_000, t - 3600_000),
    run("across-midnight", t - 20 * 60_000, t + 25 * 60_000),
    run("this-morning", t + 9 * 3600_000, t + 9 * 3600_000 + 90 * 60_000),
  ], now);
  assert.deepEqual(runs.map((r) => [r.id, r.duration]), [["this-morning", "1 h 30 m"], ["across-midnight", "45 m"]]);
  assert.deepEqual(m.todayRuns([], now), []);
});

test("an unreadable reset time keeps the use and drops the reset text", () => {
  const [r] = m.limitRows({ claude: { main: { used: 50, resets: "soon" }, sub: null, main_label: "5-hour", sub_label: "Weekly" } }, now);
  assert.deepEqual([r.main!.pct, r.main!.resetsIn], [50, ""]);
});

test("agentsSensor: kinds, states, fullest limit; no project, title or path leaks", () => {
  const sess = (agent: string, state: string) => ({ agent, state, session: "abc123", project: "C:\code\secret-app", live: "Editing secret.ts", title: "Fix secret", tool: "Edit", updatedAt: now, stateSince: now, terminalProgram: "wt", terminalFocusUrl: "hwnd:1" });
  const list = [sess("claude", "working"), sess("codex", "waiting"), sess("gemini", "done"), ...Array.from({ length: 7 }, () => sess("claude", "registered"))];
  const out = m.agentsSensor(list, full, 1234, now);
  assert.equal(out.state, 10);
  assert.equal(out.attributes.agents.length, 8);
  assert.deepEqual(out.attributes.agents.slice(0, 3), [{ kind: "claude", state: "busy" }, { kind: "codex", state: "waiting" }, { kind: "gemini", state: "idle" }]);
  assert.deepEqual(out.attributes.limit, { kind: "copilot", label: "Monthly chat", used: 96 });
  assert.equal(out.attributes.tokens_today, 1234);
  assert.equal(out.attributes.accent, "#22e1ff");
  assert.equal(m.agentsSensor([], null, 0, now, "#7c6cff").attributes.accent, "#7c6cff");
  assert.equal(out.attributes.updated, new Date(now).toISOString());
  assert.doesNotMatch(JSON.stringify(out), /secret|abc123|hwnd|Edit/);
  assert.equal(m.agentsSensor([], null, 0, now).attributes.limit, null);
});
