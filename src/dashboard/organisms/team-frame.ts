// A running team: the UltraClaude window right here in the dashboard, with a
// slim toolbar above it. It is a webview of its own laid over `.team-slot`
// (UltraClaude refuses to be an iframe since its sign-in update), so the page
// keeps it lined up with the slot: see pages/team.ts.
import { invoke } from "@tauri-apps/api/core";
import { h } from "../atoms/h";
import { icon } from "../atoms/icon";
import { button, confirmButton } from "../atoms/button";
import { toast } from "../molecules/toast";
import { folderName } from "../services/team";
import { engineUpdateButton } from "./engine-card";

export interface TeamFrameActions {
  onSwitch: () => void;
  onStop: () => void;
}

/** Open (or bring to the front) the team in a window of its own. */
export function openTeamWindow(url: string) {
  invoke("team_window", { url }).catch((e) => toast(String(e), "bad"));
}

export function teamFrame(folder: string, url: string, actions: TeamFrameActions): HTMLElement {
  return h("div", { class: "team-wrap" },
    h("div", { class: "team-bar" },
      icon("folder"),
      h("b", null, folderName(folder)),
      h("span", { class: "muted ellipsis", title: folder }, folder),
      h("span", { class: "spacer" }),
      engineUpdateButton(true),
      button("Own window", () => openTeamWindow(url), { icon: "external", title: "Open this team in a window of its own" }),
      button("Other project", actions.onSwitch, { icon: "folder", title: "The team keeps running" }),
      confirmButton("Stop team", "Click again: stops all its agents", actions.onStop, { icon: "stop", variant: "danger" }),
    ),
    // the team's view sits exactly on top of this box
    h("div", { class: "team-slot", "data-id": "team-slot", "data-keep": true, "data-url": url, "aria-label": `Agent team for ${folderName(folder)}` },
      h("span", { class: "muted" }, "Loading the team…")),
  );
}
