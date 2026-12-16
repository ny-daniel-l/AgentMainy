// HUD boot (#49): about 1.4 s once per dashboard start, laid over the page.
// The page mounts and loads underneath as usual; this only covers it. Three
// lines show the real state at the moment they tick. Click or any key skips.
// Off in the Classic look, with reduced motion and on first-run onboarding.
import { ha, haConfig } from "../services/home-assistant";
import { counts } from "../services/sessions";
import { currentFolder, runningTeam } from "../services/team";
import { settings } from "../services/settings";

const TITLE = "AGENTMAINY // SYSTEMS ONLINE";

type Tone = "ok" | "warn" | "off";
/** The text and tone of one check line; pure, so the wording is easy to see. */
export function bootLines(home: string | null, team: boolean | null, agents: number): [string, string, Tone][] {
  return [
    ["LINK HOME ASSISTANT", home === null ? "NOT SET UP" : home === "online" ? "OK" : "WAIT", home === null ? "off" : home === "online" ? "ok" : "warn"],
    ["TEAM ENGINE", team === null ? "IDLE" : team ? "ONLINE" : "IDLE", team ? "ok" : "off"],
    ["AGENTS LIVE", String(agents), agents ? "ok" : "off"],
  ];
}

function boot() {
  const s = settings();
  if (s.look !== "hud" || s.reduceMotion || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (location.search.includes("onboarding")) return;
  // the Team page's own webview would sit on top of the overlay
  if ((localStorage.getItem("am_goto") || s.startPage) === "team") return;

  let team: boolean | null = null;
  const folder = currentFolder();
  if (folder) runningTeam(folder).then((url) => { team = !!url; }, () => {});

  const el = document.createElement("div");
  el.className = "hud-boot";
  el.setAttribute("aria-hidden", "true");
  const title = document.createElement("div");
  title.className = "hud-boot-title";
  const list = document.createElement("div");
  list.className = "hud-boot-lines";
  el.append(title, list);
  document.body.append(el);

  const timers: number[] = [];
  const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    timers.forEach(clearTimeout);
    window.removeEventListener("keydown", finish, true);
    el.classList.add("out");
    window.setTimeout(() => el.remove(), 260);
  };
  el.addEventListener("click", finish);
  window.addEventListener("keydown", finish, true);

  // the title types on between 200 and 560 ms
  for (let i = 1; i <= TITLE.length; i++) at(200 + i * 13, () => { title.textContent = TITLE.slice(0, i); });
  // the checks tick at 640, 790, 940 ms with what is true right then
  [640, 790, 940].forEach((ms, i) => at(ms, () => {
    const [label, value, tone] = bootLines(haConfig() ? ha.status : null, team, counts().open)[i];
    const row = document.createElement("div");
    row.className = "hud-boot-line";
    const v = document.createElement("b");
    v.className = `t-${tone}`;
    v.textContent = value;
    row.append(`// ${label} `, v);
    list.append(row);
  }));
  at(1180, finish);
}

boot();
