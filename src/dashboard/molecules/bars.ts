// Small charts for token usage: tokens per day as columns (the dock's chart,
// rebuilt with h()), and "by agent / by project" as horizontal bars.
import { h, type Child } from "../atoms/h";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const dayLabel = (day: string) => new Date(`${day}T00:00`).toLocaleDateString("en", { month: "short", day: "numeric" });

/** One column per day; the tallest is labelled, each column has its day and count as a tooltip. */
export function dayBars(days: { day: string; tokens: number }[]): HTMLElement {
  const max = Math.max(0, ...days.map((d) => d.tokens));
  if (!max) return h("div", { class: "empty-spark" }, "No tokens recorded yet");
  const W = 300, H = 78, base = 62, top = 14, step = W / days.length, bw = Math.min(14, step - 4);
  let cols = "";
  days.forEach((d, i) => {
    const bh = d.tokens ? Math.max(2, Math.round((d.tokens / max) * (base - top))) : 0;
    const x = i * step + (step - bw) / 2, y = base - bh, r = Math.min(4, bh, bw / 2);
    cols += `<g><title>${dayLabel(d.day)}: ${d.tokens.toLocaleString("en")} tokens</title>` +
      `<rect class="hit" x="${i * step}" y="0" width="${step}" height="${base}"/>` +
      (bh ? `<path class="bar" d="M${x} ${base}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + bw - r}Q${x + bw} ${y} ${x + bw} ${y + r}V${base}Z"/>` : "") + `</g>`;
  });
  const px = Math.min(W - 14, Math.max(14, days.findIndex((d) => d.tokens === max) * step + step / 2));
  return h("div", { class: "day-bars", role: "img", "aria-label": `Tokens per day, last ${days.length} days, up to ${compact.format(max)}`,
    html: `<svg viewBox="0 0 ${W} ${H}">${cols}<line class="base" x1="0" x2="${W}" y1="${base + 0.5}" y2="${base + 0.5}"/>` +
      `<text x="${px}" y="${top - 3}" text-anchor="middle">${compact.format(max)}</text>` +
      `<text x="0" y="${H - 2}">${dayLabel(days[0].day)}</text><text x="${W}" y="${H - 2}" text-anchor="end">Today</text></svg>` });
}

/** Horizontal bars: a label, a track filled relative to the biggest, the value. */
export function hBars(items: { lead?: Child; label: string; value: number }[]): HTMLElement {
  const max = Math.max(1, ...items.map((i) => i.value));
  return h("div", { class: "hbars" },
    ...items.map((i) => h("div", { class: "hbar", "data-id": i.label },
      h("span", { class: "hbar-label" }, i.lead ?? null, h("span", null, i.label)),
      h("span", { class: "hbar-track" }, h("span", { class: "hbar-fill", style: `width:${(i.value / max) * 100}%` })),
      h("span", { class: "hbar-value" }, compact.format(i.value)))));
}

export const compactNumber = (n: number) => compact.format(n);
