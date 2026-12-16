// Pi control: the Mini AgentMainy display on the Pi, its state and settings.
import { h } from "../atoms/h";
import { pill } from "../atoms/badge";
import { button } from "../atoms/button";
import { segmented } from "../atoms/segmented";
import { toggle } from "../atoms/toggle";
import { card } from "../molecules/card";
import { empty } from "../molecules/empty";
import { settingRow } from "../molecules/setting-row";
import { toast } from "../molecules/toast";
import { goTo } from "../pages/page";
import { displayBusy, displayError, displayInfo, recalibrateDisplay, restartDisplay, saveDisplay, type DisplayOptions } from "../services/mini-display";

async function apply(patch: Partial<DisplayOptions>, done: string) {
  try {
    await saveDisplay(patch);
    toast(done, "ok");
  } catch (e) {
    toast(`Display: ${(e as Error).message}`, "bad", 6000);
  }
}

export function displayCard(): HTMLElement {
  const info = displayInfo();
  const busy = displayBusy();
  if (info === undefined) return card({ title: "Mini display", icon: "server" }, empty("Loading…", { icon: "server" }));
  if (info === null) {
    return card({ title: "Mini display", icon: "server" },
      empty(`Can't reach the Mini AgentMainy add-on on the Pi: ${displayError() || "not installed"}. It needs the add-on installed and an admin token.`, { icon: "server" }));
  }
  const o = info.options;
  const running = info.state === "started";
  return card({ title: "Mini display", icon: "server",
    aside: busy ? pill("restarting…", "info") : pill(running ? "running" : info.state, running ? "ok" : "warn") },
    h("p", { class: "muted small" }, `3.5" touch display on the Pi · version ${info.version}. Changes show on it within a few seconds.`),
    settingRow("Orientation", "Landscape (wide) or portrait (tall)",
      segmented<DisplayOptions["orientation"]>([{ value: "landscape", label: "Landscape" }, { value: "portrait", label: "Portrait" }],
        o.orientation, (v) => void apply({ orientation: v }, `Display: ${v}`), "Orientation")),
    settingRow("Upside down", "Turn the picture 180°", toggle(o.flip, (on) => void apply({ flip: on }, on ? "Display: upside down" : "Display: upright"), "Upside down")),
    settingRow("Back to the main screen", "After this long without a touch on a detail page",
      segmented<number>([3, 5, 10, 30].map((s) => ({ value: s, label: `${s} s` })), o.back_after,
        (v) => void apply({ back_after: v }, `Display: back after ${v} s`), "Back to the main screen after")),
    settingRow("Refresh", "How often it asks Home Assistant for new values",
      segmented<number>([2, 5, 10, 30].map((s) => ({ value: s, label: `${s} s` })), o.interval,
        (v) => void apply({ interval: v }, `Display: refresh every ${v} s`), "Refresh every")),
    h("div", { class: "row-actions" },
      button("Edit the screen", () => goTo("display"), { variant: "primary", icon: "server", title: "Choose and arrange what the display shows" }),
      button("Set up touch again", () => void recalibrateDisplay().then(() => toast("Tap the three dots on the display", "info", 6000), (e) => toast(String(e), "bad")),
        { title: "Shows three dots to tap, if touches land in the wrong place" }),
      button("Restart display", () => void restartDisplay().catch((e) => toast(String(e), "bad")))),
  );
}
