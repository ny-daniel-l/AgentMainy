// Mini display: lay out the Pi's 3.5in screen. Drag widgets on a to-scale
// copy, resize them, switch them on or off; every change is saved to the
// add-on's `layout` option and the display picks it up within a few seconds.
import { h, mount } from "../atoms/h";
import { pill } from "../atoms/badge";
import { button, confirmButton } from "../atoms/button";
import { segmented } from "../atoms/segmented";
import { toggle } from "../atoms/toggle";
import { card } from "../molecules/card";
import { empty } from "../molecules/empty";
import { toast } from "../molecules/toast";
import { haGate } from "../organisms/ha-ui";
import { DisplayEditor } from "../organisms/display-editor";
import { ha } from "../services/home-assistant";
import { displayError, displayInfo, loadDisplay, onDisplay, saveDisplay } from "../services/mini-display";
import { DEFAULT, WIDGETS, addWidget, layoutText, parseLayout, removeWidget, type Item, type Layout, type Orientation } from "../services/display-layout";
import { goTo, scheduler, type DashPage } from "./page";

let root: HTMLElement;
let visible = false;
let layout: Layout | null = null;     // what we edit; taken from the add-on once, then ours
let saving: "" | "waiting" | "saving" | "saved" | "error" = "";
let timer: number | undefined;

const orientation = (): Orientation => (displayInfo()?.options.orientation ?? "landscape");
const items = (): Item[] => (layout ? layout[orientation()] : []);

const editor = new DisplayEditor({
  items,
  orientation,
  onChange(next) {
    if (!layout) return;
    layout[orientation()] = next;
    scheduleSave();
  },
});

function scheduleSave() {
  saving = "waiting";
  window.clearTimeout(timer);
  timer = window.setTimeout(save, 700);
  queue();
}

async function save() {
  if (!layout) return;
  saving = "saving";
  queue();
  try {
    await saveDisplay({ layout: layoutText(layout) });
    saving = "saved";
  } catch (e) {
    saving = "error";
    toast(`Couldn't save the layout: ${(e as Error).message}`, "bad", 6000);
  }
  queue();
}

function setShown(id: string, on: boolean) {
  if (!layout) return;
  const o = orientation();
  const next = on ? addWidget(layout[o], id, o) : removeWidget(layout[o], id);
  if (on && next === layout[o]) {
    toast("No room on the screen: make a widget smaller or switch one off first", "warn", 5000);
    queue(); // the switch flips back
    return;
  }
  layout[o] = next;
  editor.render();
  scheduleSave();
}

async function setOrientation(o: Orientation) {
  try {
    await saveDisplay({ orientation: o });
    editor.render();
    toast(`Display: ${o}`, "ok");
  } catch (e) {
    toast(String(e), "bad");
  }
}

function status() {
  return saving === "waiting" || saving === "saving" ? pill("saving…", "info")
    : saving === "saved" ? pill("saved · on the display in a few seconds", "ok")
    : saving === "error" ? pill("not saved", "bad") : null;
}

function render() {
  const gate = haGate("the Pi's display", goTo);
  if (gate) return mount(root, gate);
  const info = displayInfo();
  if (info === undefined) return mount(root, card({ title: "Mini display", icon: "server" }, empty("Loading…", { icon: "server" })));
  if (info === null) {
    return mount(root, card({ title: "Mini display", icon: "server" },
      empty(`Can't reach the Mini AgentMainy add-on on the Pi: ${displayError() || "not installed"}.`, { icon: "server" })));
  }
  if (!layout) { layout = parseLayout(info.options.layout); editor.render(); }
  const o = orientation();
  const shown = new Set(items().map((i) => i[0]));
  mount(root, h("div", { class: "grid dl-grid" },
    card({ title: "Screen", icon: "server", wide: true, aside: status() },
      h("div", { class: "toolbar" },
        segmented<Orientation>([{ value: "landscape", label: "Landscape" }, { value: "portrait", label: "Portrait" }], o, (v) => void setOrientation(v), "Orientation"),
        h("span", { class: "muted small" }, "Drag a widget: the others make room · corner to resize · it snaps and never overlaps"),
        h("span", { class: "spacer" }),
        confirmButton("Reset to default", "Click again: default layout", () => {
          if (!layout) return;
          layout[o] = DEFAULT[o].map((i) => [...i] as Item);
          editor.render();
          scheduleSave();
        })),
      h("div", { class: "dl-body" },
        h("div", { class: "dl-slot", "data-keep": true }),
        h("div", { class: "dl-list", role: "group", "aria-label": "Widgets on the screen" },
          h("div", { class: "sub-title" }, `Widgets · ${shown.size} of ${WIDGETS.length}`),
          ...WIDGETS.map((w) => h("label", { class: "dl-item", "data-id": w.id },
            h("span", { class: "dl-item-text" }, h("b", null, w.name), h("span", { class: "muted small" }, w.hint)),
            toggle(shown.has(w.id), (on) => setShown(w.id, on), `Show ${w.name}`))),
          button("Open Pi control", () => goTo("control"), { icon: "server", title: "Orientation, upside down, timing and touch setup" }))),
    ),
  ));
  const slot = root.querySelector<HTMLElement>(".dl-slot");
  if (slot && editor.el.parentElement !== slot) slot.append(editor.el);
}

const queue = scheduler(render, () => visible);

export const displayPage: DashPage = {
  id: "display",
  mount(el) {
    root = el;
    onDisplay(() => {
      // a new orientation from Pi control: show that layout
      if (visible) { editor.render(); queue(); }
    });
    ha.onChange(() => {
      if (!visible) return;
      if (displayInfo() === undefined) void loadDisplay();
      editor.refresh();
      queue();
    });
    render();
  },
  show() {
    visible = true;
    void loadDisplay();
    render();
  },
  hide() { visible = false; },
};
