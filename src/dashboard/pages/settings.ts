// Settings: AgentMainy's own options. The Home Assistant connection, the
// radar, the Pi, the look. (The pet's settings live on its own pages.)
import { h, mount } from "../atoms/h";
import { pill } from "../atoms/badge";
import { button, confirmButton } from "../atoms/button";
import { segmented } from "../atoms/segmented";
import { toggle } from "../atoms/toggle";
import { card } from "../molecules/card";
import { settingRow } from "../molecules/setting-row";
import { toast } from "../molecules/toast";
import { ha, haConfig, normalizeUrl, saveHaConfig } from "../services/home-assistant";
import { clearLog } from "../services/radar";
import { ACCENTS, RADAR_COLORS, onSettings, resetSettings, settings, updateSettings, type Accent, type Look, type RadarColor } from "../services/settings";
import type { DashPage } from "./page";

let root: HTMLElement;
let visible = false;

function connectionCard(error = ""): HTMLElement {
  const cfg = haConfig();
  if (cfg) {
    // a new address keeps the token; the old address stays if the new one does not answer
    const save = async (field: HTMLInputElement) => {
      const url = normalizeUrl(field.value.trim());
      if (!url) return toast("Enter at least one address.", "bad");
      if (url === cfg.url) return;
      try {
        await ha.connect({ ...cfg, url });
        saveHaConfig({ ...cfg, url });
        toast("Address saved", "ok");
        render();
      } catch (e) {
        ha.connect(cfg).catch(() => {});
        toast(`${(e as Error).message} Kept the old address.`, "bad");
      }
    };
    const addr = h("input", { class: "field mono", type: "text", value: cfg.url, spellcheck: "false", "aria-label": "Home Assistant address",
      onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === "Enter") void save(e.currentTarget as HTMLInputElement); } });
    return card({ title: "Home Assistant", icon: "home", wide: true, aside: pill(ha.status === "online" ? "connected" : ha.status, ha.status === "online" ? "ok" : ha.status === "error" ? "bad" : "info") },
      settingRow("Address", ha.error || "Used by Radar, House, Clock, Network and Server. Several: Tailscale first, then home, comma separated.", null),
      h("div", { class: "launch" }, addr,
        button("Save", (e) => { void save((e.currentTarget as HTMLElement).parentElement!.querySelector("input")!); }, { variant: "primary" })),
      h("div", { class: "row-actions" },
        button("Reconnect", () => { ha.connect(cfg).catch(() => {}); }),
        confirmButton("Disconnect", "Click again: forget address and token", () => { ha.disconnect(); saveHaConfig(null); render(); }, { variant: "danger" })),
    );
  }
  const url = h("input", { class: "field", type: "text", placeholder: "http://homeassistant.local:8123", spellcheck: "false", "aria-label": "Home Assistant address" });
  const token = h("input", { class: "field", type: "password", placeholder: "Long-lived access token", autocomplete: "off", "aria-label": "Access token" });
  const go = button("Connect", async (e) => {
    // read the fields on screen (the form next to the clicked button)
    const btn = e.currentTarget as HTMLButtonElement;
    const [u, tk] = [...btn.closest(".form")!.querySelectorAll("input")].map((i) => i.value.trim());
    const next = { url: normalizeUrl(u), token: tk };
    if (!u || !tk) return mount(root, ...cards("Enter the address and a token."));
    btn.disabled = true;
    try {
      await ha.connect(next);
      saveHaConfig(next);
      toast("Connected to Home Assistant", "ok");
      render();
    } catch (e) {
      ha.disconnect();
      mount(root, ...cards((e as Error).message));
    }
  }, { variant: "primary", icon: "plug" });
  return card({ title: "Connect Home Assistant", icon: "home", wide: true, cls: "card-hero" },
    h("p", { class: "lead" }, "Radar, House, Clock, Network and Server all read your Home Assistant."),
    h("div", { class: "form" }, h("label", null, h("span", null, "Address"), url), h("label", null, h("span", null, "Token"), token), go),
    error ? h("div", { class: "form-error", role: "alert" }, error) : null,
    h("p", { class: "muted small" }, "Create a token in Home Assistant: your profile → Security → Long-lived access tokens. It stays on this computer and is only sent to your Home Assistant."),
    h("p", { class: "muted small" }, "Away from home too: list your Tailscale address first, then the home one, separated by a comma. The first that answers is used."),
  );
}

function radarCard(): HTMLElement {
  const s = settings();
  const volume = h("input", { class: "range", type: "range", min: 0, max: 1, step: 0.05, value: s.radarVolume, "aria-label": "Ping volume", disabled: !s.radarSound,
    onchange: (e: Event) => updateSettings({ radarVolume: Number((e.currentTarget as HTMLInputElement).value) }) });
  return card({ title: "Radar", icon: "radar" },
    settingRow("Ping every", "One sweep of the beam, one scan.",
      segmented([5, 10, 15, 30, 60].map((v) => ({ value: v, label: `${v} s` })), s.radarInterval, (v) => updateSettings({ radarInterval: v }), "Ping interval")),
    settingRow("Color", "",
      h("div", { class: "swatches" }, ...(Object.keys(RADAR_COLORS) as RadarColor[]).map((c) => h("button", {
        type: "button", class: `swatch${c === s.radarColor ? " on" : ""}`, style: `--sw:${RADAR_COLORS[c]}`, title: c, "aria-label": c, "aria-pressed": String(c === s.radarColor),
        onclick: () => updateSettings({ radarColor: c }) })))),
    settingRow("Afterglow", "How long a blip stays lit after the beam passes.",
      segmented([{ value: 3, label: "Short" }, { value: 6, label: "Medium" }, { value: 10, label: "Long" }], s.radarAfterglow, (v) => updateSettings({ radarAfterglow: v }), "Afterglow")),
    settingRow("Labels", "Names next to the blips.", toggle(s.radarLabels, (on) => updateSettings({ radarLabels: on }), "Labels")),
    settingRow("Show devices", "Off: people only.", toggle(s.radarDevices, (on) => updateSettings({ radarDevices: on }), "Show devices")),
    settingRow("Active ping", "While the Radar or Overview is open and the window is focused, ask the router for a fresh device list on every ping (one router login each). Otherwise the radar uses the router's own updates.", toggle(s.radarActivePing, (on) => updateSettings({ radarActivePing: on }), "Active ping")),
    settingRow("Sound", "A sonar ping on every scan while the Radar is open.", toggle(s.radarSound, (on) => updateSettings({ radarSound: on }), "Sound")),
    settingRow("Volume", "", volume),
    h("div", { class: "row-actions" }, confirmButton("Clear the event log", "Click again to clear", () => { clearLog(); toast("Radar log cleared", "info"); })),
  );
}

function serverCard(): HTMLElement {
  const s = settings();
  return card({ title: "Server", icon: "server" },
    settingRow("Warm at", "The Pi's temperature turns amber from here, red 10 °C higher.",
      segmented([55, 60, 65, 70].map((v) => ({ value: v, label: `${v} °C` })), s.tempWarn, (v) => updateSettings({ tempWarn: v }), "Warning temperature")),
    settingRow("Unit", "", segmented<"C" | "F">([{ value: "C", label: "°C" }, { value: "F", label: "°F" }], s.tempUnit, (v) => updateSettings({ tempUnit: v }), "Temperature unit")),
  );
}

const PAGES = [["overview", "Overview"], ["radar", "Radar"], ["team", "Team"], ["house", "House"], ["clock", "Clock"], ["network", "Network"], ["server", "Server"], ["control", "Pi control"]];

function appearanceCard(): HTMLElement {
  const s = settings();
  const start = h("select", { class: "field select", "aria-label": "Start page",
    onchange: (e: Event) => updateSettings({ startPage: (e.currentTarget as HTMLSelectElement).value }) },
    ...PAGES.map(([v, label]) => h("option", { value: v, selected: v === s.startPage }, label)));
  return card({ title: "Appearance", icon: "gear" },
    settingRow("Look", "HUD: glass panels, a tech grid and glowing numbers.", segmented<Look>([{ value: "hud", label: "HUD" }, { value: "classic", label: "Classic" }], s.look,
      // the HUD is designed around cyan: switch to it unless you picked your own accent
      (look) => updateSettings(look === "hud" && s.accent === "violet" ? { look, accent: "cyan" } : { look }), "Look")),
    settingRow("Accent", "",
      h("div", { class: "swatches" }, ...(Object.keys(ACCENTS) as Accent[]).map((a) => h("button", {
        type: "button", class: `swatch${a === s.accent ? " on" : ""}`, style: `--sw:linear-gradient(135deg, ${ACCENTS[a][0]}, ${ACCENTS[a][1]})`, title: a, "aria-label": a, "aria-pressed": String(a === s.accent),
        onclick: () => updateSettings({ accent: a }) })))),
    settingRow("Reduce motion", "No sweeping beam, no animations.", toggle(s.reduceMotion, (on) => updateSettings({ reduceMotion: on }), "Reduce motion")),
    settingRow("UI sounds", "A quiet blip when you switch pages or an action works or fails.", toggle(s.uiSounds, (on) => updateSettings({ uiSounds: on }), "UI sounds")),
    settingRow("Start on", "The page the dashboard opens on.", start),
    h("div", { class: "row-actions" }, confirmButton("Reset these settings", "Click again to reset", () => { resetSettings(); toast("Settings reset", "info"); })),
  );
}

function cards(error = ""): HTMLElement[] {
  return [h("div", { class: "grid grid-2" }, connectionCard(error), radarCard(), serverCard(), appearanceCard())];
}

function render() {
  mount(root, ...cards());
}

export const settingsPage: DashPage = {
  id: "settings",
  mount(el) {
    root = el;
    onSettings(() => { if (visible) render(); });
    // only when the connection status changes (never for entity updates, never
    // while a half-typed connect form is open)
    let status = "";
    ha.onChange(() => {
      const now = ha.status + ha.error;
      if (now === status) return;
      status = now;
      if (visible && haConfig()) render();
    });
  },
  show() { visible = true; render(); },
  hide() { visible = false; },
};
