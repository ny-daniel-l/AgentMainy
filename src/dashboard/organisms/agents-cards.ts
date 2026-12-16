// The Agents page's other cards: usage limits, tokens, GitHub, today's runs.
import { h } from "../atoms/h";
import { tweenProps } from "../atoms/tween";
import { pill } from "../atoms/badge";
import { button } from "../atoms/button";
import { card } from "../molecules/card";
import { empty } from "../molecules/empty";
import { compactNumber, dayBars, hBars } from "../molecules/bars";
import { agentIconUrl } from "../../shared/icons";
import { agentLabel } from "../../agents/state";
import * as usage from "../../agents/usage";
import { folderName, type LimitRow, type Meter, type Run } from "../services/agents-model";
import type { Github, RepoCommits } from "../services/agents";

const usd = new Intl.NumberFormat("en", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const clock = (ms: number) => new Date(ms).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });

function meterRow(m: Meter): HTMLElement {
  return h("div", { class: `limit-meter t-${m.tone}` },
    h("div", { class: "limit-head" }, h("span", null, m.label), h("b", tweenProps(`${m.pct} % used`), `${m.pct} % used`)),
    h("div", { class: "meter-track", role: "progressbar", "aria-valuenow": m.pct, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": `${m.label}: ${m.pct} % used` },
      h("div", { class: "meter-fill", style: `width:${m.pct}%` })),
    m.resetsIn ? h("div", { class: "meter-cap", title: clock(m.resetsAt) }, m.resetsIn === "now" ? "resets now" : `resets in ${m.resetsIn} (${clock(m.resetsAt)})`) : null);
}

/** HUD look: a limit as a ring, % and the time to its reset in the middle (#50). */
function ring(m: Meter): HTMLElement {
  const pct = Math.min(100, Math.max(0, m.pct));
  return h("div", { class: `ring t-${m.tone}`, "data-id": m.label, title: m.resetsIn ? `${m.label}: resets ${clock(m.resetsAt)}` : m.label,
    role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": `${m.label}: ${pct} % used` },
    // pct is a number we clamped: safe in markup. The same circle is patched, so the stroke transitions
    h("span", { class: "ring-svg", html: `<svg viewBox="0 0 80 80" aria-hidden="true"><circle class="ring-track" cx="40" cy="40" r="34" pathLength="100"/><circle class="ring-fill" cx="40" cy="40" r="34" pathLength="100" style="stroke-dashoffset:${100 - pct}"/></svg>` }),
    h("div", { class: "ring-mid" },
      h("b", tweenProps(`${pct} %`), `${pct} %`),
      h("span", null, m.resetsIn ? (m.resetsIn === "now" ? "resets now" : m.resetsIn) : "")),
    h("div", { class: "ring-label" }, m.label));
}

export function limitsCard(rows: LimitRow[] | null, rings = false): HTMLElement {
  return card({ title: "Limits", icon: "speed" },
    rows === null
      ? empty("Loading your limits…", { icon: "speed" })
      : rows.length
        ? h("div", { class: "limits" }, ...rows.map((r) => h("div", { class: "limit", "data-id": r.name },
            h("div", { class: "limit-name" }, r.name),
            r.balance ? h("div", { class: "muted" }, `API balance: ${r.balance}`) : null,
            ...(rings && r.main
              ? [h("div", { class: "rings" }, ring(r.main), r.sub ? ring(r.sub) : null)]
              : [r.main ? meterRow(r.main) : null, r.sub ? meterRow(r.sub) : null]))))
        : empty("No limits found. Sign in to Claude Code, Codex or the GitHub CLI (for Copilot) and they show up here.", { icon: "speed" }),
  );
}

export function tokensCard(): HTMLElement {
  const sum = usage.summary();
  const money = (v: number) => (v > 0 ? ` · ≈${usd.format(v)}` : "");
  const agents = sum.byAgent.filter((a) => a.tokens > 0).slice(0, 5);
  const projects = sum.byProject.filter((p) => p.tokens > 0).slice(0, 5);
  return card({ title: "Tokens", icon: "spark", aside: h("span", { class: "muted small", title: "Cost is estimated at API list prices, not what your plan bills" }, "≈ API cost") },
    h("div", { class: "stat-grid two" },
      h("div", { class: "mini-stat" }, h("b", tweenProps(compactNumber(sum.todayTokens)), compactNumber(sum.todayTokens)), h("span", null, `today${money(usage.todayCostUSD())}`)),
      h("div", { class: "mini-stat" }, h("b", tweenProps(compactNumber(sum.monthTokens)), compactNumber(sum.monthTokens)), h("span", null, `this month${money(usage.monthlyCostUSD())}`))),
    h("div", { class: "sub-title" }, "Last 14 days"),
    dayBars(usage.daily(14)),
    agents.length ? h("div", { class: "sub-title" }, "By agent") : null,
    agents.length ? hBars(agents.map((a) => {
      const url = agentIconUrl(a.key);
      return { lead: url ? h("img", { class: "agent-ic tiny", src: url, alt: "" }) : null, label: agentLabel(a.key), value: a.tokens };
    })) : null,
    projects.length ? h("div", { class: "sub-title" }, "By project") : null,
    projects.length ? hBars(projects.map((p) => ({ label: p.key, value: p.tokens }))) : null,
  );
}

const LEVEL: Record<string, number> = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

function commitsBlock(repos: RepoCommits[] | undefined): HTMLElement | null {
  if (repos === undefined) return null;
  const withCommits = repos.filter((r) => r.commits.length);
  const time = (s: number) => new Date(s * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return h("div", { class: "today-commits" },
    h("div", { class: "sub-title" }, "Today's commits"),
    withCommits.length
      ? h("div", { class: "commit-repos" }, ...withCommits.map((r) => h("div", { class: "commit-repo", "data-id": r.folder },
          h("div", { class: "commit-repo-name", title: r.folder }, folderName(r.folder), h("span", { class: "muted" }, ` · ${r.commits.length}`)),
          ...r.commits.slice(0, 5).map((c) => h("div", { class: "commit", "data-id": c.hash },
            h("code", null, c.hash), h("span", { class: "commit-subject" }, c.subject), h("span", { class: "muted" }, `${c.author} · ${time(c.at)}`))),
          r.commits.length > 5 ? h("div", { class: "lrow-more" }, `and ${r.commits.length - 5} more`) : null)))
      : h("div", { class: "muted small" }, "No commits today in the folders your agents work in."));
}

export function githubCard(gh: Github | null | undefined, commits?: RepoCommits[]): HTMLElement {
  if (gh === undefined) return card({ title: "GitHub", icon: "external" }, empty("Loading…", { icon: "external" }), commitsBlock(commits));
  if (!gh) {
    return card({ title: "GitHub", icon: "external" },
      empty("Sign in to the GitHub CLI to see your year here: run gh auth login in a terminal.", { icon: "external" }),
      commitsBlock(commits));
  }
  const c = gh.contributionsCollection;
  const weeks = c.contributionCalendar.weeks;
  const S = 11;
  let cells = "", months = "", lastMonth = -1, lastLabel = -9;
  weeks.forEach((w, x) => {
    const first = new Date(`${w.contributionDays[0].date}T00:00`);
    if (first.getMonth() !== lastMonth) {
      lastMonth = first.getMonth();
      if (x - lastLabel >= 3 && x < weeks.length - 2) { months += `<text x="${x * S}" y="8">${first.toLocaleDateString("en", { month: "short" })}</text>`; lastLabel = x; }
    }
    for (const d of w.contributionDays as { date: string; contributionCount: number; contributionLevel?: string }[]) {
      cells += `<rect class="c${LEVEL[d.contributionLevel ?? ""] ?? 0}" x="${x * S}" y="${12 + new Date(`${d.date}T00:00`).getDay() * S}" width="9" height="9" rx="2">` +
        `<title>${d.date}: ${d.contributionCount} contributions</title></rect>`;
    }
  });
  const repos = c.commitContributionsByRepository.slice(0, 3);
  return card({ title: "GitHub", icon: "external", aside: h("span", { class: "muted" }, `@${gh.login}`) },
    h("p", { class: "gh-sum" }, h("b", null, c.contributionCalendar.totalContributions.toLocaleString("en")), " contributions in the last year · ",
      `${c.totalCommitContributions} commits · ${c.totalPullRequestContributions} PRs · ${c.totalPullRequestReviewContributions} reviews · ${c.totalIssueContributions} issues`),
    h("div", { class: "gh-heat", role: "img", "aria-label": "GitHub contributions, last year",
      html: `<svg viewBox="0 0 ${weeks.length * S} ${12 + 7 * S}">${months}${cells}</svg>` }),
    repos.length ? h("div", { class: "muted small" }, "Top repos: ", ...repos.flatMap((r, i) => [i ? " · " : "", h("b", null, r.repository.name), ` ${r.contributions.totalCount}`])) : null,
    commitsBlock(commits),
  );
}

export function todayCard(runs: Run[], goTo: (page: string) => void): HTMLElement {
  return card({ title: "Finished today", icon: "clock", aside: button("Full history", () => goTo("history"), { icon: "external" }) },
    runs.length
      ? h("div", { class: "lrows" }, ...runs.slice(0, 8).map((r) => h("div", { class: "lrow", "data-id": r.id },
          (() => { const url = agentIconUrl(r.agent); return url ? h("img", { class: "agent-ic", src: url, alt: "" }) : h("span", { class: "agent-ic fallback" }, agentLabel(r.agent).slice(0, 1)); })(),
          h("span", { class: "lrow-text" }, h("span", { class: "lrow-title" }, r.title || folderName(r.project) || agentLabel(r.agent)),
            h("span", { class: "lrow-sub" }, [agentLabel(r.agent), folderName(r.project), new Date(r.endedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })].filter(Boolean).join(" · "))),
          h("span", { class: "lrow-trail" }, pill(r.duration, "off")))),
          runs.length > 8 ? h("div", { class: "lrow-more" }, `and ${runs.length - 8} more`) : null)
      : empty("Nothing finished yet today.", { icon: "clock" }),
  );
}
