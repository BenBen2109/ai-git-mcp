/**
 * MCP prompts → slash commands in Claude Code (/ai-git:aicommit, etc.).
 *
 * Each prompt returns a scripted user message that drives the agent through the
 * deterministic tools. The agent does the writing; the tools do the doing.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

function userText(text: string) {
  return { messages: [{ role: "user" as const, content: { type: "text" as const, text } }] };
}

/**
 * Shared opening steps used by every workflow: always pick the assignee first
 * (env user = default), then pick a ticket. Returns numbered lines starting at 1.
 */
function pickUserAndTicketSteps(purpose: string): string[] {
  return [
    "1. ALWAYS pick the assignee first — even when LEANTIME_USER_ID is configured.",
    "   Call `leantime_list_users` and ask me whose tickets to browse. The user with",
    "   `isConfigured: true` is the default, but let me choose someone else.",
    "2. Call `leantime_list_my_tickets` with the chosen user's `assignee_id` and show me the",
    "   list (id, headline, status, description snippet).",
    `3. Ask me which ticket ${purpose} (by id). I may answer \"none\" to skip linking a ticket.`,
  ];
}

/** The mandatory English review output format for aireview. */
const REVIEW_FORMAT = [
  "# 🔍 Code Review:",
  "",
  "🔗 **PR**: <number>",
  "",
  "---",
  "",
  "## 🚨 REQUIRED CHANGES (Must fix)",
  "",
  "_If no critical issues found, use:_",
  "✅ **No blocking issues found** - Code is ready for merge from a functional perspective.",
  "",
  "_If issues exist, use this format:_",
  "",
  "### 1. **<Category>: <Issue title>**",
  "",
  "**File**: `<path>:<line-line>`",
  "**Severity**: 🔴 Critical | 🟡 High | 🟠 Medium",
  "",
  "**Issue**:",
  "",
  "<!-- Permalink to the current code (renders as a live block on GitHub) -->",
  "https://github.com/<owner>/<repo>/blob/<head-sha>/<path>#L<start>-L<end>",
  "",
  "<!-- Chat report ONLY — omit this fence when posting to the PR -->",
  "```<language>",
  "<problematic code>",
  "```",
  "",
  "**Required Fix**:",
  "",
  "```<language>",
  "<corrected code>",
  "```",
  "",
  "**Why**: <Clear technical explanation>",
  "**Future Risk**: <What bug / failure / tech debt occurs if not fixed>",
  "**Example**: <Concrete example illustrating the issue>",
  "",
  "---",
  "",
  "## 💡 SUGGESTIONS (Improvements, not blocking)",
  "",
  "<!-- Number independently: SUGGESTIONS restart at 1 — do NOT continue the REQUIRED CHANGES count -->",
  "",
  "### 1. **<Category>: <Suggestion title>**",
  "",
  "**File**: `<path>:<line-line>`",
  "**Impact**: 🟢 Low | 🟠 Medium",
  "",
  "**Current**:",
  "",
  "<!-- Permalink to the current code (renders as a live block on GitHub) -->",
  "https://github.com/<owner>/<repo>/blob/<head-sha>/<path>#L<start>-L<end>",
  "",
  "<!-- Chat report ONLY — omit this fence when posting to the PR -->",
  "```<language>",
  "<current code>",
  "```",
  "",
  "**Suggestion**:",
  "",
  "```<language>",
  "<improved code or approach>",
  "```",
  "",
  "**Benefit**: <Why this is better>",
  "",
  "---",
  "",
  "## 📋 REVIEW CHECKLIST",
  "",
  "- [x] **Functionality**: Verifies implementation correctness",
  "- [x] **Security**: Checks for injection attacks, sensitive data, and security vulnerabilities",
  "- [x] **Error Handling**: Ensures critical calls are properly handled",
  "- [x] **Code Quality**: Assesses readability, style, and maintainability",
  "- [x] **Performance**: Identifies optimization opportunities",
  "- [x] **Code Style/Readability**: Naming conventions, formatting, no debug/commented-out code",
  "",
  "---",
  "",
  "## ✅ WHAT'S GOOD (No changes needed)",
  "",
  "1. ✅ <Positive point>",
  "2. ✅ <Positive point>",
  "3. ✅ <Positive point>",
  "",
  "---",
  "",
  "## 📋 ACTION ITEMS",
  "",
  "### Before Merge (Required):",
  "- [ ] <Required item 1>",
  "- [ ] <Required item 2>",
  "",
  "### After Merge (Recommended):",
  "- [ ] <Suggested item 1>",
  "- [ ] <Suggested item 2>",
  "",
  "---",
  "",
  "### Referencing findings (avoid #number)",
  "When REVIEW CHECKLIST or ACTION ITEMS point back at a finding, do NOT write it as",
  "`#1`, `#2` — on a posted PR review GitHub turns `#<number>` into a link to that",
  "issue/PR. Use a non-linking form instead: `No. 1`, `Item 1`, `Finding 1`, or",
  "`(see REQUIRED CHANGES 1)`. Exception: the real PR number (e.g. the `🔗 PR` line)",
  "may use `#<number>`, since linking to the actual PR/issue is correct.",
].join("\n");

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "aicommit",
    {
      title: "AI Commit",
      description: "Pick a ticket, read the staged diff, write a Conventional Commit message, and commit.",
      argsSchema: { hint: z.string().optional().describe("Optional steer for the message, e.g. 'focus on the migration'") },
    },
    ({ hint }) =>
      userText(
        [
          "Run the aicommit workflow:",
          ...pickUserAndTicketSteps("this commit relates to"),
          "4. Call `git_staged_diff`. If nothing is staged, tell me and stop.",
          "5. Write a single Conventional Commit message (type(scope): subject, plus a body if",
          "   warranted). If I picked a ticket, reference it (e.g. a `Refs #<id>` footer).",
          hint ? `   Steer: ${hint}` : "",
          "6. Show me the message, then call `git_commit` with it.",
        ]
          .filter(Boolean)
          .join("\n")
      )
  );

  server.registerPrompt(
    "aibranch",
    {
      title: "AI Branch",
      description: "Pick a user and a Leantime ticket, then create a branch type/<id>-<slug>.",
      argsSchema: { type: z.string().optional().describe("Branch type prefix, e.g. feat/fix/chore (default feat)") },
    },
    ({ type }) =>
      userText(
        [
          "Run the aibranch workflow:",
          ...pickUserAndTicketSteps("to base the branch on"),
          `4. Call \`git_create_branch\` with the chosen ticket_id${type ? ` and type \"${type}\"` : " (type defaults to feat)"}.`,
          "5. Confirm the branch you switched to.",
        ].join("\n")
      )
  );

  server.registerPrompt(
    "aipr",
    {
      title: "AI Pull Request",
      description: "Pick a ticket, then push the branch and open/update a GitHub PR with an AI-written title and body.",
      argsSchema: { hint: z.string().optional().describe("Optional steer for the PR, e.g. 'emphasise the perf work'") },
    },
    ({ hint }) =>
      userText(
        [
          "Run the aipr workflow:",
          ...pickUserAndTicketSteps("this PR is for"),
          "   If the current branch is named `type/<id>-<slug>`, offer that ticket id as the default.",
          "4. Call `git_status` and `git_log_for_pr` to read the commits since the base branch.",
          "5. Write a PR title and a markdown body summarising the commits.",
          hint ? `   Steer: ${hint}` : "",
          "6. Call `git_create_or_update_pr` with the title, body, and the chosen ticket_id (if any)",
          "   so the ticket is embedded in the PR.",
          "7. Call `slack_post_pr` with the returned PR url + number, the title, the PR author, and",
          "   the chosen ticket_id to notify the team channel. If Slack isn't configured the tool",
          "   errors — just mention it and continue.",
          "8. Give me the PR URL.",
        ]
          .filter(Boolean)
          .join("\n")
      )
  );

  server.registerPrompt(
    "aireview",
    {
      title: "AI Review PR",
      description: "Review a GitHub PR against the team checklist and post the review as a PR comment.",
      argsSchema: {
        pr: z
          .string()
          .describe(
            "Full PR URL (e.g. https://github.com/org/repo/pull/42) — the URL identifies the repo. A bare number only works when repo_path is the PR's repository."
          ),
        spec: z.string().optional().describe("Optional Redmine issue URL with the spec to validate against"),
      },
    },
    ({ pr, spec }) =>
      userText(
        [
          `Review pull request: ${pr}`,
          "",
          "Workflow:",
          "1. Call `git_pr_view` to fetch the PR metadata and diff.",
          "2. Look for a linked Leantime ticket in the PR body: a `#<id>` reference or a",
          "   `.../tickets/showTicket/<id>` URL (PRs opened by aipr embed this block). If you find",
          "   one, call `leantime_get_ticket` with that id and use its description as the spec to",
          "   validate the PR against.",
          spec
            ? `3. Also fetch this Redmine issue and validate against it: ${spec}`
            : "3. If no Leantime ticket is linked and no spec is given, review on its own merits.",
          "4. Review the diff against the checklist: Functionality, Security, Error Handling,",
          "   Code Quality, Performance, Code Style/Readability. Cite concrete file paths and",
          "   line numbers, with code snippets and required fixes.",
          "5. Write the review in ENGLISH, following the OUTPUT FORMAT below EXACTLY.",
          "6. Show me the review, then call `git_pr_comment` to post it on the PR.",
          "",
          "Boundaries: do NOT approve or merge the PR (human review required); do NOT change code",
          "without explicit approval; do NOT review documentation-only changes as code.",
          "",
          "=== OUTPUT FORMAT (MUST FOLLOW EXACTLY) ===",
          "",
          REVIEW_FORMAT,
        ].join("\n")
      )
  );
}
