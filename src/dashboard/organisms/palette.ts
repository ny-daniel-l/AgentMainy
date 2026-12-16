// Command palette (#54): Ctrl+K opens a search over every page and a few
// actions. A native modal <dialog>: the page behind is inert, Esc closes it,
// and focus goes back where it was. Keys stay in the search field; the list
// is a listbox driven by aria-activedescendant. Actions that change the house
// ask for a second Enter, like their confirm buttons do.
import { invoke } from "@tauri-apps/api/core";
import { h, mount } from "../atoms/h";
import { goTo } from "../pages/page";
import { act } from "./ha-ui";
import { ha } from "../services/home-assistant";
import * as model from "../services/home-model";
import { fuzzyFilter } from "../services/fuzzy";
import { settings, updateSettings } from "../services/settings";

interface Item {
  id: string;
  title: string;
  hint: string;
  confirm?: string;   // shown while armed: the action runs on the second Enter
  run: () => void;
}

function items(): Item[] {
  const pages: Item[] = [...document.querySelectorAll<HTMLButtonElement>(".tabbar .tab")]
    .filter((t) => t.dataset.tab)
    .map((t) => {
      const name = t.getAttribute("aria-label") || t.textContent?.trim() || t.dataset.tab!;
      return { id: `page:${t.dataset.tab}`, title: `Go to ${name}`, hint: "Page", run: () => goTo(t.dataset.tab!) };
    });
  const list = ha.status === "online" ? ha.entities() : [];
  const actions: Item[] = [
    { id: "message", title: "Message an agent", hint: "Opens Agents: pick an agent, then Message", run: () => goTo("agents") },
  ];
  if (list.some((e) => e.entity_id === "script.pi_fan_boost")) {
    for (const minutes of [10, 30]) {
      actions.push({ id: `boost:${minutes}`, title: `Fan boost ${minutes} min`, hint: "Pi fan at max, then back to Auto",
        confirm: `Press Enter again: fan at max for ${minutes} min`,
        run: () => void act("script", "pi_fan_boost", null, { minutes }, `Fan boost: ${minutes} minutes`) });
    }
  }
  for (const a of model.alarms(list)) {
    if (!a.switchId) continue;
    const on = !a.armed;
    actions.push({ id: `alarm:${a.id}`, title: `${a.name} ${a.time}: turn ${on ? "on" : "off"}`, hint: `Now ${a.armed ? "on" : "off"}`,
      confirm: `Press Enter again: ${a.name} ${on ? "on" : "off"}`,
      run: () => void act("input_boolean", on ? "turn_on" : "turn_off", { entity_id: a.switchId }, {}, `${a.name} ${on ? "armed" : "off"}`) });
  }
  const look = settings().look === "hud" ? "classic" : "hud";
  actions.push({ id: "look", title: `Look: switch to ${look === "hud" ? "HUD" : "Classic"}`, hint: "Settings > Appearance", run: () => updateSettings({ look }) });
  return [...actions, ...pages];
}

let dialog: HTMLDialogElement | undefined;
let input: HTMLInputElement;
let listEl: HTMLElement;
let all: Item[] = [];
let shown: Item[] = [];
let sel = 0;
let armed: string | null = null;
let armTimer: number | undefined;

function disarm() {
  window.clearTimeout(armTimer);
  armed = null;
}

function render() {
  shown = fuzzyFilter(input.value, all, (i) => i.title);
  sel = Math.min(sel, Math.max(0, shown.length - 1));
  mount(listEl, ...(shown.length ? shown.map((it, i) =>
    h("li", { id: `pal-${i}`, "data-id": it.id, role: "option", class: `pal-item${i === sel ? " sel" : ""}${armed === it.id ? " armed-item" : ""}`, "aria-selected": String(i === sel),
      onmousemove: () => { if (sel !== i) { sel = i; disarm(); render(); } },
      onclick: () => { sel = i; choose(); } },
      h("span", { class: "pal-title" }, it.title),
      h("span", { class: "pal-hint" }, armed === it.id ? it.confirm! : it.hint)))
    : [h("li", { class: "pal-empty", role: "presentation" }, "Nothing matches")]));
  if (shown.length) input.setAttribute("aria-activedescendant", `pal-${sel}`);
  else input.removeAttribute("aria-activedescendant");
  listEl.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
}

function choose() {
  const it = shown[sel];
  if (!it) return;
  if (it.confirm && armed !== it.id) {
    disarm();
    armed = it.id;
    armTimer = window.setTimeout(() => { armed = null; render(); }, 3500);
    return render();
  }
  disarm();
  dialog!.close();
  it.run();
}

function build(): HTMLDialogElement {
  input = h("input", { class: "field pal-input", type: "text", placeholder: "Search pages and actions…", "aria-label": "Search pages and actions",
    role: "combobox", "aria-expanded": "true", "aria-controls": "pal-list", "aria-autocomplete": "list", autocomplete: "off", spellcheck: "false",
    oninput: () => { sel = 0; disarm(); render(); },
    onkeydown: (e: Event) => {
      const k = (e as KeyboardEvent).key;
      if (k === "ArrowDown" || k === "ArrowUp") {
        e.preventDefault();
        if (shown.length) sel = (sel + (k === "ArrowDown" ? 1 : -1) + shown.length) % shown.length;
        disarm();
        render();
      } else if (k === "Enter") {
        e.preventDefault();
        choose();
      }
    } });
  listEl = h("ul", { id: "pal-list", class: "pal-list", role: "listbox", "aria-label": "Results" });
  const d = h("dialog", { class: "palette", "aria-label": "Command palette",
    // a click on the backdrop (the dialog itself, outside its content) closes it
    onclick: (e: Event) => { if (e.target === e.currentTarget) (e.currentTarget as HTMLDialogElement).close(); },
    onclose: () => {
      disarm();
      // the Team page's webview sits above the page: put it back
      if (document.body.dataset.page === "team") window.dispatchEvent(new Event("resize"));
    } },
    h("div", { class: "pal-box" }, input, listEl,
      h("div", { class: "pal-foot" }, "↑↓ move · Enter run · Esc close")));
  document.body.append(d);
  return d;
}

export function openPalette(): void {
  dialog ??= build();
  if (dialog.open) return;
  // the Team page's webview would cover the dialog
  if (document.body.dataset.page === "team") void invoke("team_view_hide").catch(() => {});
  all = items();
  input.value = "";
  sel = 0;
  render();
  dialog.showModal();
  input.focus();
}

// Ctrl+K anywhere in the dashboard, except while typing in a field. (Keys in
// the Team page's webview never reach this document.)
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "k") return;
  const t = e.target as HTMLElement;
  if (dialog?.open) { e.preventDefault(); dialog.close(); return; }
  if (t.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
  e.preventDefault();
  openPalette();
});
