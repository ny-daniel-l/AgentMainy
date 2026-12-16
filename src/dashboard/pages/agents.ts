// Agents: what every AI agent on this computer is doing and how much you have
// left. Live sessions come in over events and patch their rows in place; the
// "working for 12 m" times tick as plain text, never by re-rendering.
import { h, mount } from "../atoms/h";
import { stat } from "../molecules/stat";
import { agentsTable } from "../organisms/agents-table";
import { githubCard, limitsCard, todayCard, tokensCard } from "../organisms/agents-cards";
import { counts, onSessions, sessions } from "../services/sessions";
import { invoke } from "@tauri-apps/api/core";
import { checkCommitFolders, commitsData, githubData, limitsData, onAgentsData, startAgentsData, stopAgentsData } from "../services/agents";
import { toast } from "../molecules/toast";
import type { Session } from "../../agents/state";
import { limitRows, runtime, tightestLimit, todayRuns, type StateFilter } from "../services/agents-model";
import { currentFolder } from "../services/team";
import { onSettings, settings, updateSettings } from "../services/settings";
import * as history from "../../agents/history";
import * as usage from "../../agents/usage";
import { compactNumber } from "../molecules/bars";
import { goTo, scheduler, type DashPage } from "./page";

let root: HTMLElement;
let visible = false;
let ticker: number | undefined;
let messaging: string | null = null;
let sending = false;

/** Type one line into an agent's terminal; Rust refuses unless that terminal is really in front. */
async function send(s: Session, text: string) {
  sending = true;
  render();
  try {
    await invoke("send_to_agent", { target: s.terminalFocusUrl, text });
    toast(`Typed into ${s.terminalProgram || "the terminal"}`, "ok");
    messaging = null;
  } catch (e) {
    toast(String(e), "bad", 6000);
  }
  sending = false;
  render();
}

/** Full paths of the folders the agents (and the Team) work in, for today's commits. */
const projectFolders = () => [...sessions().map((s) => s.project), currentFolder() ?? ""].filter((p) => /^([a-zA-Z]:[\\/]|\/)/.test(p));

function render() {
  checkCommitFolders();
  const s = settings();
  const list = sessions();
  const c = counts();
  const json = limitsData();
  const rows = json === undefined ? null : limitRows(json);
  const tight = rows ? tightestLimit(rows) : null;
  mount(root,
    h("div", { class: "stats" },
      stat("working", c.working, { icon: "agents", tone: c.working ? "ok" : "off" }),
      stat("need you", c.waiting, { icon: "spark", tone: c.waiting ? "warn" : "off" }),
      stat("open", c.open, { icon: "agents", tone: "info" }),
      stat("tokens today", compactNumber(usage.summary().todayTokens), { icon: "pet", tone: "info" }),
      stat(tight ? `${tight.name} ${tight.meter.label}` : "tightest limit", tight ? `${tight.meter.pct} %` : "–",
        { icon: "speed", tone: tight ? (tight.meter.tone === "ok" ? "info" : tight.meter.tone) : "off" }),
    ),
    h("div", { class: "grid agents-grid" },
      agentsTable(list, {
        state: s.agentsState,
        project: s.agentsProject,
        teamFolder: currentFolder(),
        onState: (v: StateFilter) => updateSettings({ agentsState: v }),
        onProject: (p: string) => updateSettings({ agentsProject: p }),
        goTo,
        messaging,
        sending,
        onMessage: (k: string | null) => {
          messaging = k;
          render();
          if (k) root.querySelector<HTMLInputElement>(".msg-field")?.focus();
        },
        onSend: (s: Session, text: string) => { void send(s, text); },
      }),
      limitsCard(rows, s.look === "hud"),
      tokensCard(),
      githubCard(githubData(), commitsData()),
      todayCard(todayRuns(history.list()), goTo),
    ),
  );
}

/** "working for 12 m": text only, so rows are never rebuilt for the clock. */
function tick() {
  root.querySelectorAll<HTMLElement>(".rt[data-since]").forEach((el) => {
    const text = runtime(Number(el.dataset.since));
    if (el.textContent !== text) el.textContent = text;
  });
}

const queue = scheduler(render, () => visible);

export const agentsPage: DashPage = {
  id: "agents",
  mount(el) {
    root = el;
    onSessions(queue);
    onAgentsData(queue);
    onSettings(queue);
    render();
  },
  show() {
    visible = true;
    startAgentsData(projectFolders);
    render();
    window.clearInterval(ticker);
    ticker = window.setInterval(tick, 15_000);
  },
  hide() {
    visible = false;
    stopAgentsData();
    window.clearInterval(ticker);
  },
};
