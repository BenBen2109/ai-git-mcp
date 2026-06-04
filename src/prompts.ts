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
          "7. Give me the PR URL.",
        ]
          .filter(Boolean)
          .join("\n")
      )
  );
}
