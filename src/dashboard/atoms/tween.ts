// Numbers that count to their new value instead of jumping (HUD look, #51).
//   h("b", tweenProps(text), text)
// The node is data-keep, so mount() leaves its text alone and only updates
// data-to; one MutationObserver sees that and animates the text in place.
// No page re-render per frame (flicker rule); reduced motion (OS or the app's
// Settings) snaps.
// No imports, so tests/tween.test.ts runs lerpText in plain Node.

const NUM = /-?\d+(?:\.\d+)?/;
const MS = 400;

/** The text between `from` and `to` at t (0..1), or null when they are not the same
 * shape (a different unit or suffix, "–", "1.2K" → "1M"): those snap. */
export function lerpText(from: string, to: string, t: number): string | null {
  const a = NUM.exec(from), b = NUM.exec(to);
  if (!a || !b) return null;
  if (from.slice(0, a.index) !== to.slice(0, b.index)) return null;
  if (from.slice(a.index + a[0].length) !== to.slice(b.index + b[0].length)) return null;
  const decimals = b[0].split(".")[1]?.length ?? 0;
  const x = Number(a[0]) + (Number(b[0]) - Number(a[0])) * Math.min(1, Math.max(0, t));
  return to.slice(0, b.index) + (t >= 1 ? b[0] : x.toFixed(decimals)) + to.slice(b.index + b[0].length);
}

const running = new WeakMap<Element, number>();
const landing = new WeakMap<Element, ReturnType<typeof setTimeout>>();

function animate(el: Element, to: string) {
  const from = el.textContent ?? "";
  cancelAnimationFrame(running.get(el) ?? 0);
  clearTimeout(landing.get(el));
  if (from === to) return;
  // rAF stalls in a hidden window: make sure the text still lands on the target
  landing.set(el, setTimeout(() => { cancelAnimationFrame(running.get(el) ?? 0); el.textContent = to; }, MS + 100));
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || document.body.classList.contains("reduce-motion") || lerpText(from, to, 0) === null) {
    el.textContent = to;
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / MS);
    el.textContent = lerpText(from, to, 1 - (1 - t) ** 3); // ease-out cubic
    if (t < 1) running.set(el, requestAnimationFrame(step));
  };
  running.set(el, requestAnimationFrame(step));
}

let watching = false;

/** Props for an element whose text is a number that should count to new values. */
export function tweenProps(text: string | number): Record<string, string> {
  if (!watching && typeof MutationObserver !== "undefined") {
    watching = true;
    new MutationObserver((list) => {
      for (const m of list) {
        const el = m.target as Element;
        animate(el, el.getAttribute("data-to") ?? "");
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-to"] });
  }
  return { "data-keep": "", "data-to": String(text) };
}
