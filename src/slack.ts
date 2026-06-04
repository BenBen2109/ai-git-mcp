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
  number?: number;
  action?: "created" | "updated";
  author?: string;
  ticketId?: string | number;
}

/**
 * Build the deploy-preview URL from PR_PREVIEW_URL_TEMPLATE (with a `{pr}`
 * placeholder for the PR number). Returns null when unset or the number is unknown.
 * Example template: https://frontend-preview-{pr}--anymatemeproject.netlify.app
 */
function previewUrl(prNumber?: number): string | null {
  const tpl = process.env.PR_PREVIEW_URL_TEMPLATE;
  if (!tpl || prNumber == null) return null;
  return tpl.replace(/\{pr\}/g, String(prNumber));
}

export interface PrTicketRef {
  url: string;
  id: string | number;
  headline: string;
}

/** Pure builder for the PR Slack message (Author / PR / Preview / Ticket / Feat). */
export function formatPrMessage(input: PrMessageInput, ticket?: PrTicketRef | null): string {
  const prNumber = input.number ?? (Number(input.url.match(/\/pull\/(\d+)/)?.[1]) || undefined);
  const preview = previewUrl(prNumber);
  const feat = ticket?.headline || input.title;

  const lines: string[] = [];
  lines.push(`*Author:* ${input.author ?? "—"}`);
  lines.push(`*PR:* <${input.url}>`);
  if (preview) lines.push(`*Preview:* <${preview}>`);
  if (ticket) lines.push(`*Ticket:* <${ticket.url}|#${ticket.id} ${ticket.headline}>`);
  lines.push(`*Feat:* ${feat}`);
  return lines.join("\n");
}

/** Build + send a PR notification using the team's fixed field template. */
export async function postPr(input: PrMessageInput): Promise<{ ok: true }> {
  let ticket: PrTicketRef | null = null;
  if (input.ticketId != null) {
    try {
      const t = await getTicketDetail(input.ticketId);
      if (t) ticket = { url: t.url, id: t.id, headline: t.headline };
    } catch {
      // ticket fetch is best-effort; skip on failure
    }
  }

  const text = formatPrMessage(input, ticket);
  await post({ text, blocks: [{ type: "section", text: { type: "mrkdwn", text } }] });
  return { ok: true };
}
