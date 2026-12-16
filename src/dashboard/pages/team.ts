// Team: start an UltraClaude agent team for a project and work with it right
// here. UltraClaude is a webview of its own laid over the page's slot (it
// refuses iframes); it is hidden, not closed, on other pages, so terminals and
// scroll positions are kept.
import { invoke } from "@tauri-apps/api/core";
import { mount } from "../atoms/h";
import { card } from "../molecules/card";
import { empty } from "../molecules/empty";
import { toast } from "../molecules/toast";
import { teamLauncher } from "../organisms/team-launcher";
import { teamFrame } from "../organisms/team-frame";
import { engineCard } from "../organisms/engine-card";
import { checkEngine, onEngine } from "../services/engine";
import { currentFolder, openTeam, runningTeam, stopTeam, folderName } from "../services/team";
import type { DashPage } from "./page";

let root: HTMLElement;
let shownFolder: string | null = null;
let shownUrl = "";
let visible = false;

/** Line the team's view up with the slot (CSS px = logical px), or hide it. One call at a time:
 *  two at once would both try to create the view. */
let placing: Promise<unknown> = Promise.resolve();
function placeView() {
  placing = placing.then(() => {
    const slot = root.querySelector<HTMLElement>(".team-slot");
    const r = slot?.getBoundingClientRect();
    if (!visible || !slot || !r || r.width < 50 || r.height < 50) return invoke("team_view_hide").catch(() => {});
    return invoke("team_view", { url: slot.dataset.url, x: r.left, y: r.top, w: r.width, h: r.height })
      .catch((e) => { slot.textContent = `Couldn't show the team here (${e}). Use "Own window".`; });
  });
}
const resizes = new ResizeObserver(() => placeView());
window.addEventListener("resize", placeView);

function launcher(error = "") {
  shownFolder = null;
  void invoke("team_view_hide").catch(() => {});
  root.classList.remove("full");
  mount(root, teamLauncher(start, error), engineCard());
}

function frame(folder: string, url: string) {
  shownFolder = folder;
  shownUrl = url;
  root.classList.add("full");
  mount(root, teamFrame(folder, url, {
    onSwitch: () => launcher(),
    onStop: async () => {
      try {
        await stopTeam(folder);
        toast(`Team for ${folderName(folder)} stopped`, "info");
      } catch (e) {
        toast(String(e), "bad");
      }
      launcher();
    },
  }));
  const slot = root.querySelector<HTMLElement>(".team-slot");
  if (slot) { resizes.disconnect(); resizes.observe(slot); }
  placeView();
}

async function start(folder: string) {
  mount(root, card({ title: "Starting the team…", icon: "team" },
    empty(`Starting the team engine for ${folder}. The first start takes a few seconds.`, { icon: "team" })));
  try {
    const url = await openTeam(folder);
    frame(folder, url);
  } catch (e) {
    launcher(String(e));
  }
}

/** Show the team that is still running from last time, if any. */
async function restore() {
  const folder = currentFolder();
  if (!folder || shownFolder === folder) return;
  const url = await runningTeam(folder);
  if (url) frame(folder, url);
}

/** The engine stops itself a minute after its window lost the connection (the
 *  laptop slept, say). Start it again; the button then opens the new address. */
async function revive() {
  const folder = shownFolder;
  if (!folder) return;
  const url = await runningTeam(folder).catch(() => null);
  if (folder !== shownFolder || url === shownUrl) return;
  if (url) return frame(folder, url);
  try { frame(folder, await openTeam(folder)); } catch (e) { launcher(String(e)); }
}

// back at the window after sleep or another app: check the team is still there
window.addEventListener("focus", () => { if (document.body.dataset.page === "team") void revive(); });

export const teamPage: DashPage = {
  id: "team",
  mount(el) {
    root = el;
    // the engine card / toolbar button follow the check and the update
    onEngine(() => { if (shownFolder) frame(shownFolder, shownUrl); else if (!root.querySelector(".launch input:focus")) launcher(); });
    launcher();
  },
  show() {
    visible = true;
    void checkEngine();
    if (shownFolder) { placeView(); return void revive(); }
    launcher(); // fresh suggestions: agents may have started since
    void restore();
  },
  hide() {
    visible = false;
    placeView();
  },
};

