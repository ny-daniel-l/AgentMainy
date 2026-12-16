// The team engine's version with an update button (Team page).
import { h } from "../atoms/h";
import { pill } from "../atoms/badge";
import { button } from "../atoms/button";
import { card } from "../molecules/card";
import { toast } from "../molecules/toast";
import { checkEngine, engineInfo, engineJustUpdated, engineUpdating, updateEngine } from "../services/engine";

async function runUpdate(teamRunning: boolean) {
  try {
    const v = await updateEngine();
    toast(teamRunning ? `Team engine updated to ${v}. Stop and start the team to use it.` : `Team engine updated to ${v}`, "ok", 6000);
  } catch (e) {
    toast(String(e), "bad", 8000);
  }
}

/** "Update to 0.3.2" while one is available, "Updating…" while it runs, else nothing. */
export function engineUpdateButton(teamRunning: boolean): HTMLElement | null {
  const info = engineInfo();
  if (engineUpdating()) return h("button", { type: "button", class: "btn", disabled: true }, "Updating engine…");
  if (!info?.available) return null;
  return button(`Update engine to ${info.latest}`, () => void runUpdate(teamRunning), { variant: "primary", icon: "spark", title: `You have ${info.current}` });
}

export function engineCard(): HTMLElement {
  const info = engineInfo();
  const busy = engineUpdating();
  const done = engineJustUpdated();
  const status = busy ? pill("updating…", "info")
    : info?.available ? pill(`${info.latest} available`, "warn")
    : info?.current ? pill("up to date", "ok") : null;
  return card({ title: "Team engine", icon: "team", aside: status },
    h("p", { class: "lead" },
      info?.current ? `UltraClaude ${info.current}` : "UltraClaude",
      busy ? " · downloading and installing the new version, about 1–2 minutes…"
        : done ? ` · updated to ${done}. New teams start on it; a running team switches after you stop and start it.`
        : info?.error ? ` · couldn't check for updates (${info.error})`
        : info?.available ? ` · version ${info.latest} is out.` : ""),
    h("div", { class: "row-actions" },
      engineUpdateButton(false),
      busy ? null : button("Check for updates", () => void checkEngine(true), { title: "Ask GitHub for the newest UltraClaude" })),
  );
}
