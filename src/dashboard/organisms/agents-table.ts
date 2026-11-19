// Every live agent session as a row: what it is doing, where, for how long,
// and what you can do about it (focus its terminal, allow / deny a tool call,
// dismiss it). Rows are keyed by agent:session, so live updates patch them.
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { h } from "../atoms/h";
import { pill, stateTone } from "../atoms/badge";
import { button } from "../atoms/button";
import { segmented } from "../atoms/segmented";
import { card } from "../molecules/card";
import { empty } from "../molecules/empty";
import { agentIconUrl } from "../../shared/icons";
import { agentLabel, type Session } from "../../agents/state";
import { filterSessions, folderName, projectsOf, runtime, type StateFilter } from "../services/agents-model";

const STATE_LABEL: Record<string, string> = { working: "working", waiting: "needs you", done: "done", registered: "open" };

export interface TableUi {
  state: StateFilter;
  project: string;
  teamFolder: string | null;
  onState(s: StateFilter): void;
  onProject(p: string): void;
  goTo(page: string): void;
  messaging: string | null;          // agent:session whose message field is open
  sending: boolean;
  onMessage(key: string | null): void;
  onSend(s: Session, text: string): void;
}

const key = (s: Session) => `${s.agent}:${s.session}`;

function agentRow(s: Session, ui: TableUi): HTMLElement {
  const iconUrl = agentIconUrl(s.agent);
  const project = folderName(s.project || "");
  const ap = s.pendingApproval;
  return h("div", { class: `agent-row s-${s.state}`, "data-id": key(s), role: "row" },
    iconUrl ? h("img", { class: "agent-ic", src: iconUrl, alt: "" }) : h("span", { class: "agent-ic fallback" }, agentLabel(s.agent).slice(0, 1)),
    h("div", { class: "agent-main" },
      h("div", { class: "agent-title" }, s.title || project || agentLabel(s.agent),
        ui.teamFolder && s.project === ui.teamFolder
          ? h("button", { type: "button", class: "pill pill-info team-pill", title: "Part of your agent team: open Team", onclick: () => ui.goTo("team") }, "team")
          : null),
      h("div", { class: "agent-sub" }, [agentLabel(s.agent), project, s.terminalProgram].filter(Boolean).join(" · ")),
      s.live ? h("div", { class: "agent-live" }, s.live) : null,
      ap ? h("div", { class: "agent-ap", role: "group", "aria-label": "Waiting for your approval" },
        h("span", null, h("b", null, ap.tool), ap.summary ? ` · ${ap.summary}` : ""),
        button("Allow", () => { void invoke("resolve_approval", { id: ap.id, decision: "allow" }); }, { variant: "primary" }),
        button("Deny", () => { void invoke("resolve_approval", { id: ap.id, decision: "deny" }); })) : null),
    h("div", { class: "agent-side" },
      pill(STATE_LABEL[s.state] ?? s.state, stateTone(s.state)),
      // ticked by the page as text only (data-since), never re-rendered for it
      h("span", { class: "muted rt", "data-since": String(s.stateSince), title: "Time in this state" }, runtime(s.stateSince))),
    ui.messaging === key(s)
      ? h("div", { class: "agent-msg" },
          h("input", { class: "field msg-field", type: "text", maxlength: 2000, disabled: ui.sending,
            placeholder: `Type a line for ${agentLabel(s.agent)}, Enter sends, Esc cancels`, "aria-label": `Message to ${agentLabel(s.agent)} in ${project || "its terminal"}`,
            onkeydown: (e: KeyboardEvent) => {
              const field = e.currentTarget as HTMLInputElement;
              if (e.key === "Escape") ui.onMessage(null);
              if (e.key === "Enter" && field.value.trim()) ui.onSend(s, field.value.trim());
            } }),
          h("span", { class: "muted small" }, ui.sending ? "Typing…" : `into ${s.terminalProgram || "its terminal"}`))
      : null,
    h("div", { class: "agent-actions" },
      s.terminalFocusUrl && ui.messaging !== key(s)
        ? button("Message", () => ui.onMessage(key(s)), { title: "Type one line into this agent's terminal" })
        : null,
      s.terminalFocusUrl
        ? button("Focus", () => { void invoke("focus_terminal", { program: s.terminalProgram, focusUrl: s.terminalFocusUrl }); }, { icon: "external", title: `Bring ${s.terminalProgram || "its terminal"} to the front` })
        : null,
      h("button", { type: "button", class: "btn icon-btn", title: "Dismiss from the list", "aria-label": `Dismiss ${agentLabel(s.agent)} ${project}`,
        onclick: () => { void emit("session-dismiss", key(s)); } }, "✕")),
  );
}

export function agentsTable(list: Session[], ui: TableUi): HTMLElement {
  const shown = filterSessions(list, { state: ui.state, project: ui.project });
  const projects = projectsOf(list);
  return card({ title: "Live agents", icon: "agents", wide: true, aside: h("span", { class: "count" }, `${shown.length} / ${list.length}`) },
    list.length
      ? h("div", { class: "toolbar agents-filter" },
          segmented<StateFilter>([{ value: "all", label: "All" }, { value: "working", label: "Working" }, { value: "waiting", label: "Needs you" }, { value: "done", label: "Done" }],
            ui.state, ui.onState, "Filter by state"),
          projects.length > 1
            ? h("div", { class: "chips", role: "group", "aria-label": "Filter by project" },
                ...["", ...projects].map((p) => h("button", { type: "button", class: `chip${ui.project === p ? " on" : ""}`, "aria-pressed": String(ui.project === p),
                  title: p || "Every project", onclick: () => ui.onProject(p) }, p ? folderName(p) : "All projects")))
            : null)
      : null,
    list.length
      ? shown.length
        ? h("div", { class: "agent-rows", role: "table", "aria-label": "Live agents" }, ...shown.map((s) => agentRow(s, ui)))
        : h("div", { class: "lrow-more" }, "No agent matches this filter.")
      : empty("No agent is running. Start Claude Code, Codex, Cursor… and it shows up here.", { icon: "agents" }),
  );
}
