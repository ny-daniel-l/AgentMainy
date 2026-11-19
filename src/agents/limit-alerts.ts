// Warnings when a usage limit runs low: once at 80 %, once at 95 % per limit
// window, and "back" once it has reset. Pure (tests/limit-alerts.test.ts); the
// pet window keeps the state in localStorage so a restart doesn't repeat them.

import type { LimitRow } from "../dashboard/services/agents-model";

/** Per window ("Claude 5-hour"): the reset time last seen and the highest warning given. */
export type AlertState = Record<string, { at: number; level: 0 | 80 | 95 }>;
export interface Alert { title: string; body: string }

const SAME_WINDOW_MS = 5 * 60_000;

export function limitAlerts(state: AlertState, rows: LimitRow[]): { state: AlertState; alerts: Alert[] } {
  const next: AlertState = { ...state };
  const alerts: Alert[] = [];
  for (const r of rows) {
    for (const m of [r.main, r.sub]) {
      if (!m || !m.resetsAt) continue;
      const key = `${r.name} ${m.label}`;
      let st = next[key] ?? { at: m.resetsAt, level: 0 as const };
      // a new window: the reset time moved on, or it passed and the use dropped back. Claude's
      // reset comes from two sources (statusline / API) that differ by seconds: same window within 5 min
      if (Math.abs(m.resetsAt - st.at) > SAME_WINDOW_MS || (st.level && m.pct < 50)) {
        if (st.level) alerts.push({ title: `${key} limit is back`, body: `${m.pct} % used, resets in ${m.resetsIn}` });
        st = { at: m.resetsAt, level: 0 };
      }
      if (m.pct >= 95 && st.level < 95) {
        alerts.push({ title: `${key} limit almost used up`, body: `${m.pct} % used, resets in ${m.resetsIn}` });
        st = { at: m.resetsAt, level: 95 };
      } else if (m.pct >= 80 && st.level < 80) {
        alerts.push({ title: `${key} limit at ${m.pct} %`, body: `Resets in ${m.resetsIn}` });
        st = { at: m.resetsAt, level: 80 };
      }
      next[key] = st;
    }
  }
  return { state: next, alerts };
}
