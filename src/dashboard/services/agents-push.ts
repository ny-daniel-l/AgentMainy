// Tells Home Assistant what the agents are doing (sensor.agentmainy_agents), so
// the Mini AgentMainy on the Pi can show it. Runs in the pet's window, which is
// always open and keeps its own Home Assistant connection (overlay/dock-home.ts).
// Sent 2 s after a change and every 60 s anyway: the Pi calls it stale after 2 min.

import { emit } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { ha, haConfig } from "./home-assistant";
import { onSessions, sessions } from "./sessions";
import { agentsSensor, type LimitsJson } from "./agents-model";
import * as usage from "../../agents/usage";
import { ACCENTS, settings } from "./settings";

let limits: LimitsJson | null = null;
let last = "";
let debounce: number | undefined;

/** `beat`: the 60 s heartbeat sends even when nothing changed (it keeps the sensor fresh). */
async function push(beat = false) {
  const cfg = haConfig();
  if (!cfg || ha.status !== "online" || !ha.address) return;
  const body = agentsSensor(sessions(), limits, usage.summary().todayTokens, Date.now(), (ACCENTS[settings().accent] ?? ACCENTS.cyan)[0]);
  const same = JSON.stringify({ ...body.attributes, updated: "" }) + body.state;
  if (same === last && !beat) return;
  try {
    await invoke("ha_agents", { url: ha.address, token: cfg.token, body });
    last = same;
  } catch { /* HA unreachable: the next beat tries again */ }
}

const soon = () => { window.clearTimeout(debounce); debounce = window.setTimeout(() => void push(), 2000); };

let started = false;
export function startAgentsPush() {
  if (started) return;
  started = true;
  onSessions(soon);
  // this window's session list may have asked before the pet was listening
  window.setTimeout(() => void emit("sessions-request", null), 3000);
  const pollLimits = () => invoke<LimitsJson>("get_limits").then((l) => { limits = l; soon(); }, () => {});
  window.setTimeout(pollLimits, 5000);
  window.setInterval(pollLimits, 5 * 60_000);   // limits move slowly; the Agents page polls faster while it shows
  window.setInterval(() => void push(true), 60_000);
}
