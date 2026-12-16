// The Mini AgentMainy display on the Pi (the local add-on "mini_display"):
// its state and settings, read and changed through Home Assistant's
// Supervisor API (needs an admin token, like the rest of Pi control).
import { ha } from "./home-assistant";

const SLUG = "local_mini_display";

export interface DisplayOptions {
  orientation: "landscape" | "portrait";
  flip: boolean;
  back_after: number;
  interval: number;
  calibrate: boolean;
  layout?: string;
}

export interface DisplayInfo {
  state: string;            // "started", "stopped", "error", ...
  version: string;
  options: DisplayOptions;
}

let info: DisplayInfo | null | undefined;   // undefined = not asked yet, null = not installed / no access
let busy = false;
let error = "";
const subscribers = new Set<() => void>();
const changed = () => subscribers.forEach((fn) => fn());

export const displayInfo = () => info;
export const displayBusy = () => busy;
export const displayError = () => error;

/** Asks the Pi; only once Home Assistant is connected (before that: still "loading"). */
export async function loadDisplay() {
  if (ha.status !== "online") return;
  try {
    const r = await ha.supervisor(`/addons/${SLUG}/info`);
    info = { state: r.state, version: r.version, options: r.options };
    error = "";
  } catch (e) {
    info = null;
    error = (e as Error).message;
  }
  changed();
}

/** Save options; the add-on (0.3.0+) reads them again within a few seconds, no restart. */
export async function saveDisplay(patch: Partial<DisplayOptions>) {
  if (!info) return;
  busy = true;
  changed();
  try {
    const options = { ...info.options, ...patch };
    await ha.supervisor(`/addons/${SLUG}/options`, "post", { options });
    info = { ...info, options };
  } finally {
    busy = false;
    await loadDisplay();
  }
}

/** Show the three dots again for the touch setup. */
export const recalibrateDisplay = () => saveDisplay({ calibrate: true });

export async function restartDisplay() {
  busy = true;
  changed();
  try { await ha.supervisor(`/addons/${SLUG}/restart`, "post"); } finally { busy = false; await loadDisplay(); }
}

export function onDisplay(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}
