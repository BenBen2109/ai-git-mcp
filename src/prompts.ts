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

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "aicommit",
    {
      title: "AI Commit",
      description: "Read the staged diff, write a Conventional Commit message, and commit.",
      argsSchema: { hint: z.string().optional().describe("Optional steer for the message, e.g. 'focus on the migration'") },
    },
    ({ hint }) =>
      userText(
        [
          "Run the aicommit workflow:",
          "1. Call `git_staged_diff` to read the staged changes.",
          "2. If nothing is staged, tell me and stop.",
          "3. Write a single Conventional Commit message (type(scope): subject, plus a body if warranted).",
          hint ? `   Steer: ${hint}` : "",
          "4. Show me the message, then call `git_commit` with it.",
        ]
          .filter(Boolean)
          .join("\n")
      )
  );

  server.registerPrompt(
    "aibranch",
    {
      title: "AI Branch",
      description: "Pick a Leantime ticket and create a branch type/<id>-<slug>.",
      argsSchema: { type: z.string().optional().describe("Branch type prefix, e.g. feat/fix/chore (default feat)") },
    },
    ({ type }) =>
      userText(
        [
          "Run the aibranch workflow. At each step, ALWAYS let me choose via an interactive",
          "multiple-choice question (option chips) — do NOT just print a list and wait.",
          "",
          "1. Call `leantime_list_my_tickets`.",
          "2. If the result has `filtered: false` (no LEANTIME_USER_ID configured), call",
          "   `leantime_list_users` and ask me — as an interactive choice question — which person's",
          "   tickets to show, then call `leantime_list_my_tickets` again with their `assignee_id`.",
          "   (Same flow any time I ask for someone else's tickets.)",
          "3. Ask me which ticket to use, as an interactive choice question: each option is one",
          "   ticket (`#<id> <headline>`). If there are more tickets than the question UI allows,",
          "   show the most recent ones plus an 'Enter an id / search by keyword' option, and",
          "   filter the list by my keyword before asking again.",
          `4. Call \`git_create_branch\` with the chosen ticket_id${type ? ` and type \"${type}\"` : " (type defaults to feat)"}.`,
          "5. Confirm the branch you switched to.",
        ].join("\n")
      )
  );

  server.registerPrompt(
    "aipr",
    {
      title: "AI Pull Request",
      description: "Push the branch and open/update a GitHub PR with an AI-written title and body.",
      argsSchema: { hint: z.string().optional().describe("Optional steer for the PR, e.g. 'emphasise the perf work'") },
    },
    ({ hint }) =>
      userText(
        [
          "Run the aipr workflow:",
          "1. Call `git_status`; if the branch is `type/<id>-<slug>`, extract the ticket id.",
          "2. Call `git_log_for_pr` to read the commits since the base branch.",
          "3. Write a PR title and a markdown body summarising the commits.",
          hint ? `   Steer: ${hint}` : "",
          "4. Call `git_create_or_update_pr` with the title, body, and the ticket_id if you found one.",
          "5. Give me the PR URL.",
        ]
          .filter(Boolean)
          .join("\n")
      )
  );
}
