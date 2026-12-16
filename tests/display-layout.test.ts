import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as m from "../src/dashboard/services/display-layout.ts";

test("empty or broken text gives the defaults", () => {
  assert.deepEqual(m.parseLayout(""), m.DEFAULT);
  assert.deepEqual(m.parseLayout("{nope"), m.DEFAULT);
  assert.deepEqual(m.parseLayout(JSON.stringify({ landscape: [] })).portrait, m.DEFAULT.portrait);
  assert.deepEqual(m.parseLayout(JSON.stringify({ landscape: [] })).landscape, []); // all hidden stays all hidden
});

test("unknown, duplicate and broken entries are dropped; boxes are clamped", () => {
  const l = m.parseLayout(JSON.stringify({ landscape: [["temp", 10, 10, 100, 60], ["bogus", 0, 0, 50, 50], ["temp", 0, 0, 80, 80],
    ["cpu", 470, 310, 9999, 9999], ["fan", "x", 1, 2, 3], "junk", ["clock", -20, -5, 10, 10]] }));
  assert.deepEqual(l.landscape, [["temp", 10, 10, 100, 60], ["cpu", 0, 0, 480, 320], ["clock", 0, 0, 40, 28]]);
});

test("add, remove, bring to front", () => {
  let items = m.removeWidget(m.DEFAULT.landscape.map((i) => [...i] as m.Item), "fan");
  assert.equal(items.some((i) => i[0] === "fan"), false);
  items = m.addWidget(items, "fan", "landscape");
  assert.deepEqual(items.at(-1), ["fan", 324, 130, 144, 90]);       // its default spot is free again
  assert.equal(m.addWidget(items, "fan", "landscape").length, items.length); // only once
  assert.equal(m.toFront(items, "header").at(-1)?.[0], "header");
  assert.equal(m.snap(11), 8);
  assert.equal(m.snap(13), 16);
});

const L = (): m.Item[] => m.DEFAULT.landscape.map((i) => [...i] as m.Item);
const find = (items: m.Item[], id: string) => items.find((i) => i[0] === id)!;

test("a widget switched on finds free room, or doesn't come when the screen is full", () => {
  assert.equal(m.addWidget(L(), "cpu", "landscape").length, L().length); // the default layout is full
  const items = m.removeWidget(L(), "fan");
  const cpu = m.addWidget(items, "cpu", "landscape").at(-1)!;
  assert.equal(cpu[0], "cpu");
  assert.equal(m.collides(items, cpu), false);                      // no overlap with the default layout
  const full: m.Item[] = [["header", 0, 0, 480, 320]];
  assert.equal(m.addWidget(full, "cpu", "landscape"), full);         // no room: unchanged
});

const anyOverlap = (items: m.Item[]) => items.some((it) => m.collides(items, it));

test("the target snaps to the margin and to other widgets with the gap", () => {
  const items: m.Item[] = [["door", 12, 130, 148, 90], ["temp", 300, 20, 100, 60]];
  assert.deepEqual(m.targetMove(items, items[1], 171, 133, "landscape").slice(1, 3), [168, 130]); // 160 + 8, door's top
  assert.deepEqual(m.targetMove(items, items[1], 375, 5, "landscape").slice(1, 3), [368, 12]);    // top-right margin
  const pair: m.Item[] = [["door", 12, 130, 148, 90], ["temp", 168, 130, 148, 90]];
  assert.deepEqual(m.targetResize(pair, pair[0], 152, 93, "landscape").slice(3), [148, 90]);       // locks to 160 (temp - gap)
  assert.deepEqual(m.targetResize(items, items[0], 152, 93, "landscape").slice(3), [156, 94]);     // nothing near: the grid
});

test("dropping on a widget of the same size swaps them", () => {
  const items: m.Item[] = [["door", 12, 130, 148, 90], ["temp", 168, 130, 148, 90], ["fan", 324, 130, 144, 90]];
  const out = m.reflow(items, ["door", 168, 130, 148, 90], "landscape")!;
  assert.deepEqual(out.map((i) => i.slice(0, 3)), [["door", 168, 130], ["temp", 12, 130], ["fan", 324, 130]]);
  assert.equal(anyOverlap(out), false);
});

test("widgets that are not in the way don't move; order is kept", () => {
  const items = L();
  const people = find(items, "people");
  const out = m.reflow(items, ["temp", 168, 130, 148, 90], "landscape")!;   // dropped where it already is
  assert.deepEqual(out, items);
  const moved = m.reflow(items, ["door", 168, 130, 148, 90], "landscape")!;
  assert.deepEqual(find(moved, "people"), people);
  assert.deepEqual(moved.map((i) => i[0]), items.map((i) => i[0]));
});

test("wherever a widget is dropped, nothing overlaps (or it says it can't fit)", () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (const o of ["landscape", "portrait"] as m.Orientation[]) {
    const base = m.DEFAULT[o].map((i) => [...i] as m.Item);
    const [sw, sh] = m.SIZE[o];
    let fits = 0;
    for (let k = 0; k < 300; k++) {
      const it = base[rnd(base.length)];
      const target = m.targetMove(base, it, rnd(sw), rnd(sh), o);
      const out = m.reflow(base, target, o);
      if (out) { fits++; assert.equal(anyOverlap(out), false, `${o}: ${JSON.stringify(target)}`); }
    }
    assert.ok(fits > 200, `${o}: most drops find room (${fits}/300)`);
  }
});

test("growing a widget pushes its neighbour out of the way", () => {
  const items: m.Item[] = [["door", 12, 130, 148, 90], ["temp", 168, 130, 148, 90]];
  const grown = m.targetResize(items, items[0], 230, 90, "landscape");
  const out = m.reflow(items, grown, "landscape")!;
  assert.equal(find(out, "door")[3], grown[3]);
  assert.equal(anyOverlap(out), false);
  assert.notDeepEqual(find(out, "temp"), items[1]);
  assert.equal(m.reflow([["header", 0, 0, 480, 320], ["cpu", 0, 0, 100, 60]], ["header", 0, 0, 480, 320], "landscape"), null); // no room at all
});

test("the defaults are the same as the display add-on's", () => {
  const py = readFileSync(new URL("../home-assistant/mini_display/display.py", import.meta.url), "utf8");
  const block = py.slice(py.indexOf("DEFAULT = {"), py.indexOf("}", py.indexOf("DEFAULT = {")) + 1);
  const parsed = JSON.parse(block.replace("DEFAULT = ", "").replace(/,\s*\}/g, "}"));
  assert.deepEqual(parsed, m.DEFAULT);
  for (const w of m.WIDGETS) assert.ok(py.includes(`"${w.id}": (`), `display.py knows ${w.id}`);
});
