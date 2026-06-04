# ai-git-mcp

An MCP server that reimplements the [`ai-git-fish`](https://github.com/DucTam2411/ai-git-fish)
workflows — `aicommit`, `aibranch`, `aipr` — with Leantime integration, **without fish shell
and without DeepSeek**. Import it once and the same workflows work in **Claude Code** and **Codex**.

## Why no AI inside the server?

`ai-git-fish` calls DeepSeek to generate commit messages and PR text. But Claude Code and Codex
**are already the AI**. So this server contains **no LLM**: every tool is deterministic. The agent
reads the diff/ticket through a tool, writes the prose itself, and passes it into the next tool.
No paying for AI twice, no losing context, and the agent understands your code better than DeepSeek.

```
Agent (Claude/Codex)  ──calls tools──>  ai-git-mcp  ──>  git / gh CLI
        │                                    │
        └── writes commit/PR/slug            └──>  Leantime JSON-RPC (/api/jsonrpc)
```

## Requirements

- Node.js ≥ 18
- `git` and `gh` (GitHub CLI, authenticated via `gh auth login`) in `PATH`
- A Leantime instance with an API key

## Quickest setup — just point at this repo (no clone, no build)

Drop the config below into your client. `npx` downloads this repo, builds it once
(via the `prepare` script), caches it, and runs it. Zero manual steps.

**Claude Code** — `.mcp.json` (project) or `~/.claude.json`:

```json
{
  "mcpServers": {
    "ai-git": {
      "command": "npx",
      "args": ["-y", "github:BenBen2109/ai-git-mcp"],
      "env": {
        "LEANTIME_BASE_URL": "https://leantime.example.com",
        "LEANTIME_API_KEY": "your-key",
        "LEANTIME_USER_ID": "123"
      }
    }
  }
}
```

Or one command:

```bash
claude mcp add ai-git \
  -e LEANTIME_BASE_URL=https://leantime.example.com \
  -e LEANTIME_API_KEY=your-key \
  -e LEANTIME_USER_ID=123 \
  -- npx -y github:BenBen2109/ai-git-mcp
```

**Codex** — `~/.codex/config.toml`:

```toml
[mcp_servers.ai-git]
command = "npx"
args = ["-y", "github:BenBen2109/ai-git-mcp"]
env = { LEANTIME_BASE_URL = "https://leantime.example.com", LEANTIME_API_KEY = "your-key", LEANTIME_USER_ID = "123" }
```

> Pin a version by appending a tag/branch/commit: `github:BenBen2109/ai-git-mcp#v1.0.0`.
> First launch is slower (it builds once); later launches use the npx cache.

## Install & build (local / contributors)

```bash
npm install
npm run build   # → dist/index.js
```

Then use the local-path config instead of the `npx` form (see *Local-path config* below).

## Configuration (env)

| Variable | Required | Meaning |
|-|-|-|
| `LEANTIME_BASE_URL` | for ticket tools | e.g. `https://leantime.example.com` |
| `LEANTIME_API_KEY` | for ticket tools | sent as the `x-api-key` header |
| `LEANTIME_USER_ID` | recommended | numeric id used to filter *your* tickets |
| `LEANTIME_PICK_LIMIT` | optional | max tickets listed (default 30) |

Git-only tools (`git_status`, `git_commit`, …) work without any Leantime config. See
[`.env.example`](.env.example).

## Local-path config (alternative)

If you cloned and built locally, point at `dist/index.js` directly instead of `npx`:

```json
{ "mcpServers": { "ai-git": {
  "command": "node",
  "args": ["/absolute/path/to/ai-git-mcp/dist/index.js"],
  "env": { "LEANTIME_BASE_URL": "...", "LEANTIME_API_KEY": "...", "LEANTIME_USER_ID": "..." }
}}}
```

## Slash commands & Codex note

In Claude Code the three prompts appear as `/ai-git:aicommit`, `/ai-git:aibranch`, `/ai-git:aipr`.

> Codex reliably supports MCP **tools**. MCP prompts/slash-commands vary by version, so in Codex
> just say *"run aicommit"* / *"open a PR for this branch"* and the agent calls the right tools.
> Tool behaviour is identical across both clients.

## Tools (9)

| Tool | Kind | Purpose |
|-|-|-|
| `leantime_list_my_tickets` | read | Your tickets, newest first (replaces the fzf picker) |
| `leantime_get_ticket` | read | One ticket: stripped description + PR-ready markdown block |
| `git_status` | read | Branch, ahead/behind, staged/unstaged/untracked |
| `git_staged_diff` | read | `git diff --cached` + per-file status (for writing the commit) |
| `git_log_for_pr` | read | Commits since the base branch (for writing the PR) |
| `git_commit` | write | Commit staged changes with an agent-authored message |
| `git_create_branch` | write | Create/switch `type/<id>-<slug>` (slug auto-derived from the ticket) |
| `git_create_or_update_pr` | write | Push + create or update the GitHub PR, embedding the ticket |
| `git_undo_last_commit` | write | `git reset --soft HEAD~1` (keeps changes staged) |

## Workflows

| Slash command | Tool sequence |
|-|-|
| `aicommit [hint]` | `git_staged_diff` → *(agent writes message)* → `git_commit` |
| `aibranch [type]` | `leantime_list_my_tickets` → *(you pick)* → `git_create_branch` |
| `aipr [hint]` | `git_status` + `git_log_for_pr` → *(agent writes title/body)* → `git_create_or_update_pr` |

Branch convention `type/<id>-<slug>` lets `aipr` auto-link the Leantime ticket by parsing the id
from the branch name.

## Develop

```bash
npm run dev    # tsx watch
npm test       # vitest
```

## Credits

Leantime client and ticket formatting (HTML/entity decoding, status labels, PR markdown block)
are ported from [`ai-git-fish`](https://github.com/DucTam2411/ai-git-fish) by DucTam2411.
