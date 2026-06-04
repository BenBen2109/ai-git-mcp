/**
 * Deterministic git + gh wrappers via child_process.
 *
 * Every function shells out to the system `git` / `gh` (must be in PATH) and
 * returns structured data. No AI here — the agent supplies commit messages,
 * PR titles/bodies and slugs.
 */
import { execFile } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { branchName, slugify } from "./slug.js";
import { getTicketDetail } from "./tickets.js";

const execFileAsync = promisify(execFile);

/** Error carrying the failing command's stderr, for actionable tool messages. */
export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommandError";
  }
}

interface RunResult {
  stdout: string;
  stderr: string;
}

async function run(
  cmd: "git" | "gh",
  args: string[],
  cwd: string,
  allowFailure = false
): Promise<RunResult> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd,
      maxBuffer: 20 * 1024 * 1024,
    });
    return { stdout: stdout.toString(), stderr: stderr.toString() };
  } catch (err: unknown) {
    if (allowFailure) {
      const e = err as { stdout?: Buffer | string; stderr?: Buffer | string };
      return { stdout: String(e.stdout ?? ""), stderr: String(e.stderr ?? "") };
    }
    const e = err as { stderr?: Buffer | string; message?: string; code?: string };
    if (e.code === "ENOENT") {
      throw new CommandError(`\`${cmd}\` not found in PATH. Install it and try again.`);
    }
    const detail = String(e.stderr ?? "").trim() || e.message || "unknown error";
    throw new CommandError(`\`${cmd} ${args.join(" ")}\` failed: ${detail}`);
  }
}

const git = (args: string[], cwd: string, allowFailure = false) =>
  run("git", args, cwd, allowFailure);
const gh = (args: string[], cwd: string, allowFailure = false) =>
  run("gh", args, cwd, allowFailure);

/** Resolve and validate the working repo directory. */
export async function resolveRepo(repoPath?: string): Promise<string> {
  const cwd = repoPath || process.cwd();
  const res = await git(["rev-parse", "--is-inside-work-tree"], cwd, true);
  if (res.stdout.trim() !== "true") {
    throw new CommandError(`Not a git repository: ${cwd}`);
  }
  return cwd;
}

// ---------------------------------------------------------------------------
// status
// ---------------------------------------------------------------------------

export interface GitStatus {
  branch: string;
  ahead: number;
  behind: number;
  staged: string[];
  unstaged: string[];
  untracked: string[];
}

export async function status(repoPath?: string): Promise<GitStatus> {
  const cwd = await resolveRepo(repoPath);
  const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"], cwd)).stdout.trim();

  let ahead = 0;
  let behind = 0;
  const counts = await git(["rev-list", "--left-right", "--count", "@{u}...HEAD"], cwd, true);
  const m = counts.stdout.trim().match(/^(\d+)\s+(\d+)$/);
  if (m) {
    behind = Number(m[1]);
    ahead = Number(m[2]);
  }

  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];
  const porcelain = (await git(["status", "--porcelain"], cwd)).stdout;
  for (const line of porcelain.split("\n")) {
    if (!line) continue;
    const x = line[0];
    const y = line[1];
    const path = line.slice(3);
    if (x === "?" && y === "?") {
      untracked.push(path);
      continue;
    }
    if (x !== " " && x !== "?") staged.push(path);
    if (y !== " " && y !== "?") unstaged.push(path);
  }

  return { branch, ahead, behind, staged, unstaged, untracked };
}

// ---------------------------------------------------------------------------
// staged diff
// ---------------------------------------------------------------------------

export interface StagedDiff {
  diff: string;
  files: { path: string; status: string }[];
  isEmpty: boolean;
  truncated: boolean;
}

export async function stagedDiff(repoPath?: string, maxBytes = 100000): Promise<StagedDiff> {
  const cwd = await resolveRepo(repoPath);
  const nameStatus = (await git(["diff", "--cached", "--name-status"], cwd)).stdout.trim();
  const files = nameStatus
    ? nameStatus.split("\n").map((l) => {
        const [st, ...rest] = l.split("\t");
        return { status: st, path: rest.join("\t") };
      })
    : [];

  let diff = (await git(["diff", "--cached"], cwd)).stdout;
  let truncated = false;
  if (diff.length > maxBytes) {
    diff = `${diff.slice(0, maxBytes)}\n…[diff truncated at ${maxBytes} bytes; ${files.length} files staged]`;
    truncated = true;
  }

  return { diff, files, isEmpty: files.length === 0, truncated };
}

// ---------------------------------------------------------------------------
// commit
// ---------------------------------------------------------------------------

export interface CommitResult {
  sha: string;
  shortStat: string;
}

export async function commit(message: string, repoPath?: string): Promise<CommitResult> {
  const cwd = await resolveRepo(repoPath);
  const staged = await git(["diff", "--cached", "--name-only"], cwd);
  if (!staged.stdout.trim()) {
    throw new CommandError(
      "Nothing staged to commit. Stage changes with `git add` first (or ask the user to)."
    );
  }
  await git(["commit", "-m", message], cwd);
  const sha = (await git(["rev-parse", "HEAD"], cwd)).stdout.trim();
  const shortStat = (await git(["show", "--stat", "--oneline", "--format=", "HEAD"], cwd)).stdout.trim();
  return { sha, shortStat };
}

// ---------------------------------------------------------------------------
// create branch
// ---------------------------------------------------------------------------

export interface BranchResult {
  branch: string;
  created: boolean;
}

export async function createBranch(
  type: string,
  ticketId: string | number,
  slug: string | undefined,
  repoPath?: string
): Promise<BranchResult> {
  const cwd = await resolveRepo(repoPath);

  let finalSlug = slug?.trim() ? slugify(slug) : undefined;
  if (!finalSlug) {
    const detail = await getTicketDetail(ticketId);
    if (!detail) {
      throw new CommandError(
        `Ticket ${ticketId} not found in Leantime; pass an explicit \`slug\` to name the branch.`
      );
    }
    finalSlug = slugify(detail.headline);
  }

  const name = branchName(type, ticketId, finalSlug);
  const exists = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${name}`], cwd, true);
  if (exists.stdout.trim()) {
    await git(["switch", name], cwd);
    return { branch: name, created: false };
  }
  await git(["switch", "-c", name], cwd);
  return { branch: name, created: true };
}

// ---------------------------------------------------------------------------
// log for PR
// ---------------------------------------------------------------------------

export interface PrCommit {
  sha: string;
  subject: string;
  body: string;
}

/** Detect a base branch when the caller doesn't supply one. */
async function detectBase(cwd: string): Promise<string> {
  const head = await git(["symbolic-ref", "refs/remotes/origin/HEAD"], cwd, true);
  const ref = head.stdout.trim().replace(/^refs\/remotes\//, "");
  if (ref) return ref;
  for (const cand of ["main", "master"]) {
    const ok = await git(["rev-parse", "--verify", "--quiet", cand], cwd, true);
    if (ok.stdout.trim()) return cand;
  }
  return "main";
}

export async function logForPr(base: string | undefined, repoPath?: string): Promise<{ base: string; commits: PrCommit[] }> {
  const cwd = await resolveRepo(repoPath);
  const realBase = base?.trim() || (await detectBase(cwd));
  const RS = "\x1e"; // record separator
  const US = "\x1f"; // unit separator
  const out = (
    await git(["log", `${realBase}..HEAD`, `--format=%H${US}%s${US}%b${RS}`], cwd, true)
  ).stdout;
  const commits = out
    .split(RS)
    .map((rec) => rec.trim())
    .filter(Boolean)
    .map((rec) => {
      const [sha, subject, body] = rec.split(US);
      return { sha: (sha ?? "").trim(), subject: (subject ?? "").trim(), body: (body ?? "").trim() };
    });
  return { base: realBase, commits };
}

// ---------------------------------------------------------------------------
// create / update PR
// ---------------------------------------------------------------------------

export interface PrResult {
  url: string;
  number: number;
  action: "created" | "updated";
}

async function withBodyFile<T>(body: string, fn: (path: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "ai-git-mcp-"));
  const path = join(dir, "body.md");
  try {
    await writeFile(path, body, "utf8");
    return await fn(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function createOrUpdatePr(opts: {
  title: string;
  body: string;
  ticketId?: string | number;
  base?: string;
  draft?: boolean;
  repoPath?: string;
}): Promise<PrResult> {
  const cwd = await resolveRepo(opts.repoPath);

  // Push the current branch, setting upstream.
  await git(["push", "-u", "origin", "HEAD"], cwd);

  // Append the Leantime ticket block to the body, if a ticket is linked.
  let body = opts.body;
  if (opts.ticketId != null) {
    const detail = await getTicketDetail(opts.ticketId);
    if (detail) body = `${body.trimEnd()}\n\n${detail.markdown}`;
  }

  // Does a PR already exist for this branch?
  const existing = await gh(["pr", "view", "--json", "number,url"], cwd, true);
  let parsed: { number?: number; url?: string } = {};
  try {
    parsed = JSON.parse(existing.stdout || "{}");
  } catch {
    parsed = {};
  }

  if (parsed.number && parsed.url) {
    await withBodyFile(body, (path) =>
      gh(["pr", "edit", String(parsed.number), "--title", opts.title, "--body-file", path], cwd)
    );
    return { url: parsed.url, number: parsed.number, action: "updated" };
  }

  const url = await withBodyFile(body, async (path) => {
    const args = ["pr", "create", "--title", opts.title, "--body-file", path];
    if (opts.base) args.push("--base", opts.base);
    if (opts.draft) args.push("--draft");
    return (await gh(args, cwd)).stdout.trim();
  });

  const view = await gh(["pr", "view", "--json", "number,url"], cwd, true);
  let number = 0;
  let finalUrl = url;
  try {
    const v = JSON.parse(view.stdout || "{}");
    number = v.number ?? 0;
    finalUrl = v.url ?? url;
  } catch {
    // fall back to the URL gh printed
  }
  return { url: finalUrl, number, action: "created" };
}

// ---------------------------------------------------------------------------
// PR view + comment (for the aireview workflow)
// ---------------------------------------------------------------------------

export interface PrView {
  number: number;
  title: string;
  body: string;
  state: string;
  author: string;
  baseRefName: string;
  headRefName: string;
  url: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  files: { path: string; additions: number; deletions: number }[];
  diff: string;
  diffTruncated: boolean;
}

/** Fetch a PR's metadata + unified diff via gh. `pr` may be a number or a URL. */
export async function prView(
  pr: string | number,
  repoPath?: string,
  maxBytes = 200000
): Promise<PrView> {
  const cwd = await resolveRepo(repoPath);
  const ref = String(pr);
  const fields =
    "number,title,body,state,author,baseRefName,headRefName,url,additions,deletions,changedFiles,files";
  const meta = JSON.parse((await gh(["pr", "view", ref, "--json", fields], cwd)).stdout || "{}");

  let diff = (await gh(["pr", "diff", ref], cwd)).stdout;
  let diffTruncated = false;
  if (diff.length > maxBytes) {
    diff = `${diff.slice(0, maxBytes)}\n…[diff truncated at ${maxBytes} bytes]`;
    diffTruncated = true;
  }

  return {
    number: meta.number ?? 0,
    title: meta.title ?? "",
    body: meta.body ?? "",
    state: meta.state ?? "",
    author: meta.author?.login ?? "",
    baseRefName: meta.baseRefName ?? "",
    headRefName: meta.headRefName ?? "",
    url: meta.url ?? "",
    additions: meta.additions ?? 0,
    deletions: meta.deletions ?? 0,
    changedFiles: meta.changedFiles ?? 0,
    files: (meta.files ?? []).map((f: { path: string; additions?: number; deletions?: number }) => ({
      path: f.path,
      additions: f.additions ?? 0,
      deletions: f.deletions ?? 0,
    })),
    diff,
    diffTruncated,
  };
}

/** Post a comment on a PR via gh. `pr` may be a number or a URL. Returns the comment URL. */
export async function prComment(
  pr: string | number,
  body: string,
  repoPath?: string
): Promise<{ url: string }> {
  const cwd = await resolveRepo(repoPath);
  const url = await withBodyFile(body, async (path) =>
    (await gh(["pr", "comment", String(pr), "--body-file", path], cwd)).stdout.trim()
  );
  return { url };
}

// ---------------------------------------------------------------------------
// undo last commit
// ---------------------------------------------------------------------------

export interface UndoResult {
  undoneSha: string;
  message: string;
}

export async function undoLastCommit(repoPath?: string): Promise<UndoResult> {
  const cwd = await resolveRepo(repoPath);
  const sha = (await git(["rev-parse", "HEAD"], cwd)).stdout.trim();
  const message = (await git(["log", "-1", "--format=%s", "HEAD"], cwd)).stdout.trim();
  await git(["reset", "--soft", "HEAD~1"], cwd);
  return { undoneSha: sha, message };
}
