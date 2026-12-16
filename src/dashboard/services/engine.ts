// The team engine's version and its update (Rust: src-tauri/src/engine_update.rs).
import { invoke } from "@tauri-apps/api/core";

export interface EngineInfo { current: string | null; latest: string | null; available: boolean; error: string | null }

let info: EngineInfo | null = null;
let checkedAt = 0;
let updating = false;
let lastUpdate = "";            // "0.3.2" after a successful update this session
const subscribers = new Set<() => void>();
const changed = () => subscribers.forEach((fn) => fn());

export const engineInfo = () => info;
export const engineUpdating = () => updating;
export const engineJustUpdated = () => lastUpdate;

/** Asks GitHub at most once an hour (or now, with `fresh`). */
export async function checkEngine(fresh = false) {
  if (!fresh && info && Date.now() - checkedAt < 3600_000) return;
  checkedAt = Date.now();
  try { info = await invoke<EngineInfo>("engine_check"); } catch (e) { info = { current: null, latest: null, available: false, error: String(e) }; }
  changed();
}

/** Downloads and installs the newest engine; resolves to its version, rejects with a readable message. */
export async function updateEngine(): Promise<string> {
  updating = true;
  changed();
  try {
    const v = await invoke<string>("engine_update");
    lastUpdate = v;
    await checkEngine(true);
    return v;
  } finally {
    updating = false;
    changed();
  }
}

export function onEngine(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}
