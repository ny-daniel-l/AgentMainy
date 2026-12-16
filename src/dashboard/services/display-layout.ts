// The Mini display's layout: which widgets show, where and how big, per
// orientation. Pure (tests/display-layout.test.ts). Saved as the add-on's
// `layout` option (JSON); home-assistant/mini_display/display.py reads the
// same format and has the same defaults.

export type Orientation = "landscape" | "portrait";
/** [widget id, x, y, width, height] in display pixels. */
export type Item = [string, number, number, number, number];
export type Layout = Record<Orientation, Item[]>;

export const SIZE: Record<Orientation, [number, number]> = { landscape: [480, 320], portrait: [320, 480] };
export const MIN_W = 40;
export const MIN_H = 28;
export const GRID = 8;
export const GAP = 8;       // between widgets, like the default layout
export const MARGIN = 12;   // to the screen edge
export const MAGNET = 10;   // this close to an edge, a widget locks on to it

/** Every widget the display can draw, in the editor's order. */
export const WIDGETS: { id: string; name: string; hint: string }[] = [
  { id: "header", name: "Header", hint: "logo, title and time" },
  { id: "clock", name: "Clock", hint: "big time and date" },
  { id: "people", name: "Who is home", hint: "one chip per person" },
  { id: "door", name: "Door", hint: "lock and door sensor" },
  { id: "temp", name: "Pi temperature", hint: "CPU temperature" },
  { id: "fan", name: "Fan", hint: "rpm and mode" },
  { id: "cpu", name: "CPU", hint: "load in %" },
  { id: "memory", name: "Memory", hint: "used in %" },
  { id: "disk", name: "Disk", hint: "used in %" },
  { id: "internet", name: "Internet speed", hint: "download and upload" },
  { id: "ping", name: "Ping", hint: "ms" },
  { id: "devices", name: "Devices online", hint: "on your Wi-Fi" },
  { id: "updates", name: "Updates", hint: "waiting for Home Assistant" },
  { id: "agents", name: "Agents", hint: "AI agents on your PC" },
  { id: "limit", name: "Limit", hint: "your fullest usage limit" },
  { id: "tokens", name: "Tokens today", hint: "all agents together" },
];
const KNOWN = new Set(WIDGETS.map((w) => w.id));

export const DEFAULT: Layout = {
  landscape: [["header", 12, 8, 456, 32], ["people", 12, 48, 456, 74], ["door", 12, 130, 148, 90],
    ["temp", 168, 130, 148, 90], ["fan", 324, 130, 144, 90], ["internet", 12, 228, 300, 82],
    ["ping", 320, 228, 148, 36], ["devices", 320, 272, 148, 38]],
  portrait: [["header", 12, 8, 296, 32], ["people", 12, 48, 296, 92], ["door", 12, 148, 144, 84],
    ["temp", 164, 148, 144, 84], ["fan", 12, 240, 296, 50], ["internet", 12, 298, 296, 88],
    ["ping", 12, 394, 144, 74], ["devices", 164, 394, 144, 74]],
};

const copy = (items: Item[]): Item[] => items.map((i) => [...i] as Item);

/** Keep a box inside the screen and at least the minimum size. */
export function clamp(item: Item, o: Orientation): Item {
  const [sw, sh] = SIZE[o];
  const w = Math.max(MIN_W, Math.min(Math.round(item[3]), sw));
  const h = Math.max(MIN_H, Math.min(Math.round(item[4]), sh));
  return [item[0], Math.max(0, Math.min(Math.round(item[1]), sw - w)), Math.max(0, Math.min(Math.round(item[2]), sh - h)), w, h];
}

export const snap = (v: number) => Math.round(v / GRID) * GRID;

/** The saved option -> a clean layout (unknown ids, duplicates and broken entries dropped). */
export function parseLayout(text: string | undefined): Layout {
  let raw: any = null;
  try { raw = text ? JSON.parse(text) : null; } catch { raw = null; }
  const out = {} as Layout;
  for (const o of ["landscape", "portrait"] as Orientation[]) {
    const list = raw && Array.isArray(raw[o]) ? raw[o] : null;
    if (!list) { out[o] = copy(DEFAULT[o]); continue; }
    const seen = new Set<string>();
    out[o] = [];
    for (const it of list) {
      if (!Array.isArray(it) || it.length < 5 || !KNOWN.has(String(it[0])) || seen.has(String(it[0]))) continue;
      const nums = it.slice(1, 5).map(Number);
      if (nums.some((n: number) => !Number.isFinite(n))) continue;
      seen.add(String(it[0]));
      out[o].push(clamp([String(it[0]), nums[0], nums[1], nums[2], nums[3]], o));
    }
  }
  return out;
}

export const layoutText = (l: Layout) => JSON.stringify(l);

/** Do two boxes overlap or come closer than the gap? (Widgets keep GAP apart, like the default layout.) */
export const intersects = (a: Item, b: Item) =>
  a[1] < b[1] + b[3] + GAP && b[1] < a[1] + a[3] + GAP && a[2] < b[2] + b[4] + GAP && b[2] < a[2] + a[4] + GAP;

/** Does this box overlap any other widget? */
export const collides = (items: Item[], it: Item) => items.some((o) => o[0] !== it[0] && intersects(o, it));

/** Lines a widget's edges lock on to along one axis: the margins, other widgets' edges and those plus/minus the gap. */
function lines(items: Item[], id: string, axis: 1 | 2, screen: number): number[] {
  const out = [MARGIN, screen - MARGIN];
  for (const o of items) {
    if (o[0] === id) continue;
    const a = o[axis], b = a + (o[axis + 2] as number);
    out.push(b + GAP, a - GAP, a, b);   // the gap first: on a tie, keep the 8 px gap rather than touch
  }
  return out;
}

/** The start of a box of `size` near `pos`: locked to a line (either edge) within MAGNET, else on the grid. */
export function magnetStart(pos: number, size: number, ls: number[]): number {
  let best = snap(pos), dist = MAGNET + 1;
  for (const l of ls) {
    for (const c of [l, l - size]) {
      const d = Math.abs(c - pos);
      if (d < dist) { dist = d; best = c; }
    }
  }
  return best;
}

/** The end edge near `end`: locked to a line within MAGNET, else on the grid. */
export function magnetEnd(end: number, ls: number[]): number {
  let best = snap(end), dist = MAGNET + 1;
  for (const l of ls) {
    const d = Math.abs(l - end);
    if (d < dist) { dist = d; best = l; }
  }
  return best;
}

/** Where the dragged widget will land: snapped to the grid / magnet lines of the others, inside the screen. */
export function targetMove(base: Item[], moving: Item, x: number, y: number, o: Orientation): Item {
  const [sw, sh] = SIZE[o];
  const [id, , , w, h] = moving;
  return clamp([id, magnetStart(x, w, lines(base, id, 1, sw)), magnetStart(y, h, lines(base, id, 2, sh)), w, h], o);
}

/** The new size of a widget resized from its bottom-right corner: snapped, at least the minimum. */
export function targetResize(base: Item[], moving: Item, w: number, h: number, o: Orientation): Item {
  const [sw, sh] = SIZE[o];
  const [id, x, y] = moving;
  return clamp([id, x, y, magnetEnd(x + w, lines(base, id, 1, sw)) - x, magnetEnd(y + h, lines(base, id, 2, sh)) - y], o);
}

/** Start positions worth trying for a box of `size` on one axis: the margin-aligned grid and the
 *  edges of the widgets already placed (so a moved widget lands neatly next to or under one). */
function starts(placed: Item[], axis: 1 | 2, size: number, screen: number): number[] {
  const out = new Set<number>([screen - MARGIN - size]);
  for (let v = MARGIN; v + size <= screen; v += GRID) out.add(v);
  for (const p of placed) {
    const a = p[axis], b = a + (p[axis + 2] as number);
    for (const v of [a, b + GAP, b - size, a - GAP - size]) out.add(v);
  }
  return [...out].filter((v) => v >= 0 && v + size <= screen);
}

/** The free place for `b` closest to where it is now, or null if there is none. */
export function nearestFree(placed: Item[], b: Item, o: Orientation): Item | null {
  const [sw, sh] = SIZE[o];
  const [id, bx, by, w, h] = b;
  let best: Item | null = null, dist = Infinity;
  for (const x of starts(placed, 1, w, sw)) {
    for (const y of starts(placed, 2, h, sh)) {
      const d = (x - bx) ** 2 + (y - by) ** 2;
      if (d >= dist) continue;
      const c: Item = [id, x, y, w, h];
      if (!collides(placed, c)) { best = c; dist = d; }
    }
  }
  return best;
}

/** Somewhere for a widget that is in the way, in this order: the spot the dragged widget left (like
 *  apps on a phone), the nearest free place, the dragged widget's whole old box (swap the boxes), and
 *  last the nearest free place at a smaller size. Null if it can't fit even at the minimum size. */
function home(placed: Item[], b: Item, from: Item | undefined, o: Orientation): Item | null {
  const free = (c: Item) => (collides(placed, c) ? null : c);
  if (from) {
    const swap = free(clamp([b[0], from[1], from[2], b[3], b[4]], o));
    if (swap) return swap;
  }
  const near = nearestFree(placed, b, o);
  if (near) return near;
  if (from) {
    const box = free(clamp([b[0], from[1], from[2], from[3], from[4]], o));
    if (box) return box;
  }
  for (const f of [0.85, 0.7, 0.55, 0.4]) {
    const smaller = clamp([b[0], b[1], b[2], snap(b[3] * f), snap(b[4] * f)], o);
    const spot = nearestFree(placed, smaller, o);
    if (spot) return spot;
  }
  return nearestFree(placed, [b[0], b[1], b[2], MIN_W, MIN_H], o);
}

/** The layout with `moved` in its new place: every widget in its way goes to the nearest free place
 *  (the spot `moved` left is free too, so two widgets can swap). Null if something can't fit. */
export function reflow(base: Item[], moved: Item, o: Orientation): Item[] | null {
  const from = base.find((i) => i[0] === moved[0]);       // the spot the dragged widget left
  const others = base.filter((i) => i[0] !== moved[0]);
  const placed: Item[] = [moved, ...others.filter((b) => !intersects(b, moved))];
  // the biggest first: they are the hardest to fit
  const inTheWay = others.filter((b) => intersects(b, moved)).sort((a, b) => b[3] * b[4] - a[3] * a[4]);
  let swapped = false;
  for (const b of inTheWay) {
    const spot = home(placed, b, swapped ? undefined : from, o);
    if (!spot) return null;
    if (from && spot[1] === from[1] && spot[2] === from[2]) swapped = true;
    placed.push(spot);
  }
  const at = new Map(placed.map((i) => [i[0], i]));
  return base.map((i) => at.get(i[0])!);
}

/** The first free place for a box of w x h, scanning the grid from the top left; null if none. */
export function freeSpot(items: Item[], id: string, w: number, h: number, o: Orientation): Item | null {
  const [sw, sh] = SIZE[o];
  for (let y = MARGIN; y + h <= sh; y += GRID) {
    for (let x = MARGIN; x + w <= sw; x += GRID) {
      const c: Item = [id, x, y, w, h];
      if (!collides(items, c)) return c;
    }
  }
  return null;
}

/** Show a hidden widget where there is room: its default spot if free, else the first free place
 *  (smaller if needed). Returns the same list when nothing fits. */
export function addWidget(items: Item[], id: string, o: Orientation): Item[] {
  if (items.some((i) => i[0] === id)) return items;
  const spot = clamp([...(DEFAULT[o].find((i) => i[0] === id) ?? [id, MARGIN, 48, 140, 70])] as Item, o);
  if (!collides(items, spot)) return [...items, spot];
  for (const [w, h] of [[spot[3], spot[4]], [140, 70], [140, 40], [96, 36], [MIN_W, MIN_H]]) {
    const free = freeSpot(items, id, w, h, o);
    if (free) return [...items, free];
  }
  return items;
}

export const removeWidget = (items: Item[], id: string): Item[] => items.filter((i) => i[0] !== id);

/** Bring a widget to the front (drawn last, tapped first). */
export function toFront(items: Item[], id: string): Item[] {
  const it = items.find((i) => i[0] === id);
  return it ? [...items.filter((i) => i[0] !== id), it] : items;
}
