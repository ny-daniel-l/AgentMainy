// Short UI blips (HUD look, #55): page switch, success, error. Generated with
// WebAudio, so there are no sound files. OFF unless Settings > Appearance >
// UI sounds is on. Only plays right after the user did something (transient
// user activation), so live data never beeps.
import { settings } from "./settings";

export type Blip = "nav" | "ok" | "bad";

// [frequency Hz, start s, length s] per note
const NOTES: Record<Blip, [number, number, number][]> = {
  nav: [[1046, 0, 0.035]],
  ok: [[784, 0, 0.06], [1175, 0.06, 0.08]],
  bad: [[330, 0, 0.09], [247, 0.09, 0.14]],
};
const VOLUME = 0.05;

let ctx: AudioContext | undefined;

export function blip(kind: Blip): void {
  if (!settings().uiSounds || !navigator.userActivation?.isActive) return;
  ctx ??= new AudioContext();
  void ctx.resume();
  const t0 = ctx.currentTime;
  for (const [hz, at, len] of NOTES[kind]) {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = kind === "bad" ? "triangle" : "sine";
    osc.frequency.value = hz;
    // quick attack and decay: no click at the start or end
    gain.gain.setValueAtTime(0, t0 + at);
    gain.gain.linearRampToValueAtTime(VOLUME, t0 + at + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0 + at);
    osc.stop(t0 + at + len + 0.02);
  }
}

// Page switch: capture phase, so it runs before main.ts updates body[data-page].
document.addEventListener("click", (e) => {
  const tab = (e.target as HTMLElement).closest<HTMLElement>(".tabbar .tab");
  if (tab?.dataset.tab && tab.dataset.tab !== document.body.dataset.page) blip("nav");
}, true);
