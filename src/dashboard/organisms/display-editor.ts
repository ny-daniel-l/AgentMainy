// The Mini display's layout editor: a to-scale copy of the Pi's screen where
// widgets are dragged around, resized from their bottom-right corner and
// switched on or off. Live values from Home Assistant, like on the Pi.
//
// The stage is built by hand (not by mount()): a drag moves the boxes many
// times a second and must never be re-rendered under the pointer.
import { h } from "../atoms/h";
import { ha } from "../services/home-assistant";
import * as model from "../services/home-model";
import { compactNumber } from "../molecules/bars";
import { GRID, SIZE, WIDGETS, reflow, targetMove, targetResize, toFront, type Item, type Orientation } from "../services/display-layout";

export interface EditorHost {
  items(): Item[];
  orientation(): Orientation;
  /** A box moved or changed size (already clamped and snapped). */
  onChange(items: Item[]): void;
}

const SCALE: Record<Orientation, number> = { landscape: 1.5, portrait: 1.2 };

/** What a widget shows right now: [title, big value, small line, tone]. */
export function preview(id: string): [string, string, string, string] {
  const list = ha.entities();
  const by = new Map(list.map((e) => [e.entity_id, e]));
  const s = model.server(list);
  const net = model.internet(list);
  const n = (v?: number) => (v === undefined ? "–" : String(Math.round(v)));
  const now = new Date();
  // what the PC sends the Pi (services/agents-push.ts); stale after 2 min, like the Pi says
  const ag = by.get("sensor.agentmainy_agents");
  const aa = (ag?.attributes ?? {}) as { agents?: { state: string }[]; limit?: { kind: string; label: string; used: number } | null; tokens_today?: number; updated?: string };
  const fresh = !!aa.updated && Date.now() - Date.parse(aa.updated) < 120_000;
  switch (id) {
    case "header": return ["", "AgentMainy", now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), "head"];
    case "clock": return ["", now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }), "clock"];
    case "people": {
      const people = list.filter((e) => e.entity_id.startsWith("person."));
      return ["Home", people.map((p) => `${model.nameOf(p)} ${p.state === "home" ? "home" : "away"}`).join(" · ") || "No people", "", "people"];
    }
    case "door": {
      const lock = model.locks(list)[0];
      const door = by.get("binary_sensor.front_door")?.state;
      return ["Door", lock ? lock.state[0].toUpperCase() + lock.state.slice(1) : "no lock", door === "on" ? "door open" : door === "off" ? "door closed" : "",
        lock?.state === "locked" ? "ok" : lock?.state === "unlocked" ? "warn" : ""];
    }
    case "temp": return ["Pi temperature", s.temp === undefined ? "–" : `${s.temp.toFixed(1)}°C`, "", (s.temp ?? 0) >= 75 ? "bad" : (s.temp ?? 0) >= 65 ? "warn" : ""];
    case "fan": return ["Fan", s.fanRpm ? `${s.fanRpm} rpm` : "off", s.fanMode ?? "", s.fanRpm ? "" : "dim"];
    case "cpu": return ["CPU", `${n(s.cpu)} %`, "", ""];
    case "memory": return ["Memory", `${n(s.memory)} %`, "", ""];
    case "disk": return ["Disk", `${n(s.disk)} %`, "", ""];
    case "internet": {
      const num = (v?: string) => (v ? String(Math.round(parseFloat(v))) : "–");
      return ["Internet", `↓ ${num(net.download)}  ↑ ${num(net.upload)}`, net.online === false ? "offline" : "Mbit/s", net.online === false ? "bad" : ""];
    }
    case "ping": return ["Ping", net.ping ?? "–", "", ""];
    case "devices": return ["Devices", String(model.allDevices(list).filter((d) => d.active).length || by.get("sensor.router_devices")?.state || "–"), "online", ""];
    case "updates": {
      const waiting = list.filter((e) => e.entity_id.startsWith("update.") && e.state === "on").length;
      return ["Updates", waiting ? String(waiting) : "none", waiting ? "waiting" : "all up to date", waiting ? "warn" : "ok"];
    }
    case "agents": return fresh ? ["Agents", String(ag!.state), `${(aa.agents ?? []).filter((a) => a.state === "busy").length} busy`, ""] : ["Agents", "PC offline", "", "dim"];
    case "limit": {
      if (!fresh) return ["Limit", "–", "PC offline", "dim"];
      const l = aa.limit;
      return l ? ["Limit", `${l.used} %`, `${l.kind[0]?.toUpperCase() ?? ""}${l.kind.slice(1)} ${l.label}`, l.used >= 90 ? "bad" : l.used >= 70 ? "warn" : "ok"] : ["Limit", "none", "", "dim"];
    }
    case "tokens": return fresh ? ["Tokens today", compactNumber(aa.tokens_today ?? 0), "all agents", ""] : ["Tokens today", "–", "PC offline", "dim"];
  }
  return [id, "", "", ""];
}

/** Fill one widget box with its title / value / line, sized like the Pi draws them. */
function paint(el: HTMLElement, id: string, hgt: number) {
  const [title, value, sub, tone] = preview(id);
  const slim = hgt < 62 && tone !== "head";
  el.className = `dl-w t-${tone || "plain"}${slim ? " slim" : ""}`;
  el.querySelector<HTMLElement>(".dl-title")!.textContent = slim ? "" : title.toUpperCase();
  el.querySelector<HTMLElement>(".dl-slim")!.textContent = slim ? title : "";
  el.querySelector<HTMLElement>(".dl-value")!.textContent = value;
  el.querySelector<HTMLElement>(".dl-sub")!.textContent = hgt >= 70 || tone === "head" || tone === "clock" ? sub : "";
}

export class DisplayEditor {
  readonly el: HTMLElement;
  private stage: HTMLElement;
  private o: Orientation = "landscape";

  constructor(private host: EditorHost) {
    this.stage = h("div", { class: "dl-stage", role: "application", "aria-label": "The display's screen: drag a widget to move it, its corner to resize it" });
    this.el = h("div", { class: "dl-frame" }, this.stage);
  }

  /** Rebuild every box (a new layout, orientation or widget list). */
  render() {
    this.o = this.host.orientation();
    const s = SCALE[this.o];
    const [w, hgt] = SIZE[this.o];
    this.stage.style.width = `${w * s}px`;
    this.stage.style.height = `${hgt * s}px`;
    this.stage.style.setProperty("--s", String(s));
    this.stage.replaceChildren(...this.host.items().map((it) => this.box(it)));
  }

  /** New values from Home Assistant: only the text changes. */
  refresh() {
    for (const el of this.stage.querySelectorAll<HTMLElement>(".dl-w")) paint(el, el.dataset.id!, Number(el.dataset.h));
  }

  private place(el: HTMLElement, it: Item) {
    const s = SCALE[this.o];
    Object.assign(el.style, { left: `${it[1] * s}px`, top: `${it[2] * s}px`, width: `${it[3] * s}px`, height: `${it[4] * s}px` });
    el.dataset.h = String(it[4]);
    el.title = `${WIDGETS.find((w) => w.id === it[0])?.name ?? it[0]}: ${it[1]}, ${it[2]} · ${it[3]} × ${it[4]}`;
  }

  private box(it: Item): HTMLElement {
    const el = h("div", { class: "dl-w", "data-id": it[0], tabindex: 0, "aria-label": `${WIDGETS.find((w) => w.id === it[0])?.name ?? it[0]}: drag to move, arrow keys move, shift + arrows resize` },
      h("div", { class: "dl-title" }), h("div", { class: "dl-line" }, h("span", { class: "dl-slim" }), h("span", { class: "dl-value" })),
      h("div", { class: "dl-sub" }), h("div", { class: "dl-grip", "aria-hidden": "true" }));
    this.place(el, it);
    paint(el, it[0], it[4]);
    el.addEventListener("pointerdown", (e) => this.drag(e, el));
    el.addEventListener("keydown", (e) => this.key(e, el));
    return el;
  }

  private current(id: string): Item {
    return this.host.items().find((i) => i[0] === id)!;
  }

  private el_(id: string) {
    return this.stage.querySelector<HTMLElement>(`.dl-w[data-id="${id}"]`);
  }

  /** Put every widget (except `skip`, the one under the finger) where `items` says; they slide there. */
  private arrange(items: Item[], skip?: string) {
    for (const it of items) {
      if (it[0] === skip) continue;
      const el = this.el_(it[0]);
      if (!el) continue;
      this.place(el, it);
      paint(el, it[0], it[4]);
    }
  }

  private commit(id: string, items: Item[]) {
    this.host.onChange(toFront(items, id));
    this.arrange(items);
    this.stage.append(this.el_(id)!); // front in the preview too
  }

  /** Like moving apps on a phone: the widget floats under the finger, the others make room while it
   *  hovers (a dashed frame shows where it lands) and everything settles when it's let go. */
  private drag(e: PointerEvent, el: HTMLElement) {
    if (e.button !== 0) return;
    e.preventDefault();
    el.focus();
    const id = el.dataset.id!;
    const base = this.host.items().map((i) => [...i] as Item);   // the layout before this drag
    const start = base.find((i) => i[0] === id)!;
    const resize = (e.target as HTMLElement).classList.contains("dl-grip");
    const s = SCALE[this.o];
    const [sw, sh] = SIZE[this.o];
    const [x0, y0] = [e.clientX, e.clientY];
    const ghost = h("div", { class: "dl-ghost", "aria-hidden": "true" });
    this.stage.append(ghost, el);                                 // lifted above everything
    let preview: Item[] | null = base;
    let target = start;
    let frame = 0;
    el.setPointerCapture(e.pointerId);
    el.classList.add("lifted");
    this.stage.classList.add("arranging");
    const update = (dx: number, dy: number) => {
      target = resize ? targetResize(base, start, start[3] + dx, start[4] + dy, this.o) : targetMove(base, start, start[1] + dx, start[2] + dy, this.o);
      preview = reflow(base, target, this.o);
      this.arrange(preview ?? base, id);
      Object.assign(ghost.style, { left: `${target[1] * s}px`, top: `${target[2] * s}px`, width: `${target[3] * s}px`, height: `${target[4] * s}px` });
      ghost.classList.toggle("bad", !preview);
    };
    update(0, 0);
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / s, dy = (ev.clientY - y0) / s;
      // the widget follows the finger freely (inside the screen)...
      if (resize) {
        el.style.width = `${Math.max(40, Math.min(start[3] + dx, sw - start[1])) * s}px`;
        el.style.height = `${Math.max(28, Math.min(start[4] + dy, sh - start[2])) * s}px`;
        paint(el, id, start[4] + dy);
      } else {
        el.style.left = `${Math.max(0, Math.min(start[1] + dx, sw - start[3])) * s}px`;
        el.style.top = `${Math.max(0, Math.min(start[2] + dy, sh - start[4])) * s}px`;
      }
      // ...and the others make room, once per frame
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => update(dx, dy));
    };
    const up = () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      ghost.remove();
      el.classList.remove("lifted");
      this.stage.classList.remove("arranging");
      const moved = target.some((v, i) => v !== start[i]);
      if (preview && moved) this.commit(id, preview);
      else this.arrange(base);                                     // no room there: everything goes back
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  private key(e: KeyboardEvent, el: HTMLElement) {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    const id = el.dataset.id!;
    const items = this.host.items();
    const it = this.current(id);
    const target = e.shiftKey
      ? targetResize(items, it, it[3] + d[0] * GRID, it[4] + d[1] * GRID, this.o)
      : targetMove(items, it, it[1] + d[0] * GRID, it[2] + d[1] * GRID, this.o);
    const next = reflow(items, target, this.o);
    if (!next || target.every((v, i) => v === it[i])) return; // the edge, or no room
    this.commit(id, next);
    el.focus();
  }
}
