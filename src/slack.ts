/**
 * Slack Incoming Webhook client + PR message builder.
 *
 * One env var: SLACK_WEBHOOK_URL. The webhook is bound to a single channel on the
 * Slack side, so there is no channel to choose here.
 */
import { getTicketDetail } from "./tickets.js";

function webhookUrl(): string {
  const url = process.env.SLACK_WEBHOOK_URL;
  if (!url) {
    throw new Error(
      "Slack is not configured: set SLACK_WEBHOOK_URL (an Incoming Webhook URL) in the MCP server env."
    );
  }
  return url;
}

/** POST a Slack message payload (text and/or blocks) to the webhook. */
async function post(payload: Record<string, unknown>): Promise<void> {
  const res = await fetch(webhookUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`Slack webhook HTTP ${res.status}: ${await res.text()}`);
  }
}

/** Send a plain-text Slack message. */
export async function sendMessage(text: string): Promise<void> {
  await post({ text });
}

export interface PrMessageInput {
  title: string;
  url: string;
  action?: "created" | "updated";
  author?: string;
  branch?: string;
  base?: string;
  ticketId?: string | number;
}

/** Build + send a PR notification using a fixed template. */
export async function postPr(input: PrMessageInput): Promise<{ ok: true }> {
  const isUpdate = input.action === "updated";
  const header = isUpdate ? "🔄 PR Updated" : "🚀 New PR";

  const contextBits: string[] = [];
  if (input.author) contextBits.push(`👤 ${input.author}`);
  if (input.branch) contextBits.push(`🌿 ${input.branch}${input.base ? ` → ${input.base}` : ""}`);

  let ticketLine = "";
  if (input.ticketId != null) {
    try {
      const t = await getTicketDetail(input.ticketId);
      if (t) ticketLine = `🎫 <${t.url}|#${t.id} ${t.headline}> · ${t.statusLabel}`;
    } catch {
      // ticket fetch is best-effort; skip on failure
    }
  }

  const lines = [`*<${input.url}|${input.title}>*`];
  if (contextBits.length) lines.push(contextBits.join("  •  "));
  if (ticketLine) lines.push(ticketLine);

  const blocks = [
    { type: "header", text: { type: "plain_text", text: header, emoji: true } },
    { type: "section", text: { type: "mrkdwn", text: lines.join("\n") } },
  ];

  // Fallback text for notifications / clients without block rendering.
  const fallback = `${header}: ${input.title} — ${input.url}`;

  await post({ text: fallback, blocks });
  return { ok: true };
}
