// Data for the Agents page that isn't pushed to us: usage limits (asked every
// 60 s, only while the page shows) and the GitHub year (once; Rust caches it
// for 30 min). Live sessions come from services/sessions.ts.

import { invoke } from "@tauri-apps/api/core";
import type { LimitsJson } from "./agents-model";

export interface GhDay { date: string; contributionCount: number }
export interface Github {
  login: string;
  contributionsCollection: {
    totalCommitContributions: number;
    totalPullRequestContributions: number;
    totalPullRequestReviewContributions: number;
    totalIssueContributions: number;
    contributionCalendar: { totalContributions: number; weeks: { contributionDays: GhDay[] }[] };
    commitContributionsByRepository: { repository: { name: string }; contributions: { totalCount: number } }[];
  };
}

let limits: LimitsJson | null | undefined;   // undefined = not asked yet

export interface Commit { hash: string; author: string; at: number; subject: string }
export interface RepoCommits { folder: string; commits: Commit[] }
let commits: RepoCommits[] | undefined;
let commitsTimer: number | undefined;
let folders: () => string[] = () => [];

/** Today's commits in the folders the agents work in (git on this computer, no GitHub needed). */
let asked = "";
async function pollCommits() {
  const list = [...new Set(folders())].sort().slice(0, 10);
  asked = list.join("|");
  try { commits = list.length ? await invoke<RepoCommits[]>("git_recent", { folders: list }) : []; } catch { commits = []; }
  changed();
}
let github: Github | null | undefined;   // undefined = not asked yet, null = no gh login / failed
let timer: number | undefined;
const subscribers = new Set<() => void>();
const changed = () => subscribers.forEach((fn) => fn());

async function pollLimits() {
  try { limits = await invoke<LimitsJson>("get_limits"); } catch { limits = null; }
  changed();
}

/** The page is showing: poll limits now and every 60 s, commits every 5 min, fetch GitHub once.
 *  `projectFolders`: full paths of the agents' projects. */
export function startAgentsData(projectFolders: () => string[]) {
  if (timer !== undefined) return;
  folders = projectFolders;
  void pollLimits();
  timer = window.setInterval(pollLimits, 60_000);
  void pollCommits();
  commitsTimer = window.setInterval(pollCommits, 5 * 60_000);
  if (github === undefined) {
    invoke<Github | null>("get_github").then((g) => { github = g ?? null; }, () => { github = null; }).then(changed);
  }
}

/** The page is hidden: stop polling. */
export function stopAgentsData() {
  window.clearInterval(timer);
  window.clearInterval(commitsTimer);
  timer = undefined;
}

export const limitsData = () => limits;
/** Ask again at once when the agents' folders changed (an agent started in a new project). */
export function checkCommitFolders() {
  if (timer !== undefined && [...new Set(folders())].sort().slice(0, 10).join("|") !== asked) void pollCommits();
}

export const githubData = () => github;
export const commitsData = () => commits;

export function onAgentsData(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}
