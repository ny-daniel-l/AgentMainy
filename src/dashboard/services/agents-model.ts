// What the Agents page shows, as pure functions (tests/agents-model.test.ts):
// usage limits as meters, the tightest one, filtered sessions, today's runs.
// No DOM, no Tauri: the data comes in as arguments.

import type { Session } from "../../agents/state";
import type { HistoryEntry } from "../../agents/history";

/** One window of a limit as get_limits returns it: `used` %, `resets` epoch s or ISO string. */
export interface LimitWin { used: number; resets: string | number }
export interface Limit { main: LimitWin; sub?: LimitWin | null; main_label: string; sub_label: string }
export interface LimitsJson {
  claude?: Limit | null;
  codex?: Limit | null;
  copilot?: Limit | null;
  deepseek?: { balance: string; currency: string } | null;
}

export type Tone = "ok" | "warn" | "bad";
export interface Meter { label: string; pct: number; resetsAt: number; resetsIn: string; tone: Tone }
export interface LimitRow { name: string; main?: Meter; sub?: Meter; balance?: string }

const resetMs = (r: string | number) => (typeof r === "number" ? r * 1000 : Date.parse(r));

export const tone = (pct: number): Tone => (pct >= 95 ? "bad" : pct >= 80 ? "warn" : "ok");

/** "12 m", "2 h 10 m", "3 d 4 h"; "now" when it's due. */
export function durationText(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m} m`;
  if (m < 1440) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} m` : ""}`;
  const h = Math.floor((m % 1440) / 60);
  return `${Math.floor(m / 1440)} d${h ? ` ${h} h` : ""}`;
}

function meter(label: string, w: LimitWin, now: number): Meter {
  const at = resetMs(w.resets);
  const used = Math.min(100, Math.max(0, Math.round(w.used)));
  // an unreadable reset time: show the use, no reset text
  if (!Number.isFinite(at)) return { label, pct: used, resetsAt: 0, resetsIn: "", tone: tone(used) };
  // a window whose reset has passed was not refreshed since (Codex only reports while it runs): nothing used
  const pct = at <= now ? 0 : used;
  return { label, pct, resetsAt: at, resetsIn: durationText(Math.max(0, at - now)), tone: tone(pct) };
}

const NAMES: [keyof LimitsJson, string][] = [["claude", "Claude"], ["codex", "Codex"], ["copilot", "Copilot"]];

/** One row per provider that answered; DeepSeek is a balance, not a meter. */
export function limitRows(json: LimitsJson | null | undefined, now = Date.now()): LimitRow[] {
  if (!json) return [];
  const rows: LimitRow[] = [];
  for (const [key, name] of NAMES) {
    const l = json[key] as Limit | null | undefined;
    if (!l?.main) continue;
    rows.push({ name, main: meter(l.main_label, l.main, now), sub: l.sub ? meter(l.sub_label, l.sub, now) : undefined });
  }
  const ds = json.deepseek;
  if (ds) {
    const sym = ds.currency === "USD" ? "$" : ds.currency === "CNY" ? "¥" : `${ds.currency} `;
    rows.push({ name: "DeepSeek", balance: `${sym}${ds.balance} left` });
  }
  return rows;
}

/** The fullest meter across all providers ("Claude 5-hour 62 %"), or null. */
export function tightestLimit(rows: LimitRow[]): { name: string; meter: Meter } | null {
  let best: { name: string; meter: Meter } | null = null;
  for (const r of rows) for (const m of [r.main, r.sub]) if (m && (!best || m.pct > best.meter.pct)) best = { name: r.name, meter: m };
  return best;
}

export type StateFilter = "all" | "working" | "waiting" | "done";

/** Sessions matching a state ("all" = every one) and a project folder ("" = every one). */
export function filterSessions(list: Session[], f: { state: StateFilter; project: string }): Session[] {
  return list.filter((s) => (f.state === "all" || s.state === f.state) && (!f.project || s.project === f.project));
}

/** The folder name of a project path: "C:\\dev\\shop-web" -> "shop-web". */
export const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;

/** Distinct projects of the sessions, for the filter chips. */
export function projectsOf(list: Session[]): string[] {
  return [...new Set(list.map((s) => s.project).filter(Boolean))].sort((a, b) => folderName(a).localeCompare(folderName(b)));
}

/** How long a session has been in its state: "just now", "12 m", "1 h 5 m". */
export function runtime(stateSince: number, now = Date.now()): string {
  const ms = now - stateSince;
  return ms < 60_000 ? "just now" : durationText(ms);
}

export interface Run extends HistoryEntry { duration: string }

/** Runs that finished today (local time), newest first; one that started yesterday counts too. */
export function todayRuns(entries: HistoryEntry[], now = Date.now()): Run[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return entries
    .filter((e) => e.endedAt >= midnight.getTime() && e.endedAt <= now)
    .sort((a, b) => b.endedAt - a.endedAt)
    .map((e) => ({ ...e, duration: durationText(Math.max(0, e.endedAt - e.startedAt)) }));
}

/** What sensor.agentmainy_agents in Home Assistant says (the Pi's mini display reads it):
 *  only agent kinds, states, the fullest limit and today's tokens; never projects, titles or paths. */
export function agentsSensor(list: Session[], limits: LimitsJson | null | undefined, tokensToday: number, now = Date.now(), accent = "#22e1ff") {
  const tight = tightestLimit(limitRows(limits, now));
  return {
    state: list.length,
    attributes: {
      v: 1,
      agents: list.slice(0, 8).map((s) => ({
        kind: s.agent,
        state: s.state === "working" ? "busy" : s.state === "waiting" ? "waiting" : "idle",
      })),
      limit: tight ? { kind: tight.name.toLowerCase(), label: tight.meter.label, used: tight.meter.pct } : null,
      tokens_today: tokensToday,
      accent, // v1.1: the PC's accent colour, mirrored on the mini display
      updated: new Date(now).toISOString(),
      friendly_name: "AgentMainy agents",
      icon: "mdi:robot",
    },
  };
}
