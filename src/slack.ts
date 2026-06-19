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
  /** Comma-separated tokens to @-mention; overrides SLACK_PR_REVIEWERS when set. */
  mention?: string;
}

/**
 * Parse an env var holding a JSON object of string→string, preserving key order.
 * Returns {} on missing/invalid JSON or non-string values.
 */
function jsonObjectEnv(name: string): Record<string, string> {
  try {
    const m = JSON.parse(process.env[name] || "{}");
    if (!m || typeof m !== "object") return {};
    return Object.fromEntries(
      Object.entries(m).filter(([, v]) => typeof v === "string")
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

/** Parse SLACK_USER_MAP (JSON: name/login → Slack member ID) safely. */
function loadUserMap(): Record<string, string> {
  return jsonObjectEnv("SLACK_USER_MAP");
}

/**
 * Resolve one mention token to Slack syntax, or null if unknown.
 * Accepts: "here"/"channel", a raw `<@…>` mention, a Slack id (U…/W…/S…),
 * or a name/login looked up in SLACK_USER_MAP.
 */
function resolveToken(token: string, map: Record<string, string>): string | null {
  const t = token.trim();
  if (!t) return null;
  const low = t.toLowerCase();
  if (low === "here") return "<!here>";
  if (low === "channel") return "<!channel>";
  if (/^<[!@]/.test(t)) return t; // already a mention
  if (/^[UW][A-Z0-9]{6,}$/.test(t)) return `<@${t}>`;
  if (/^S[A-Z0-9]{6,}$/.test(t)) return `<!subteam^${t}>`;
  const id = map[t] ?? map[low];
  if (id) return /^S/.test(id) ? `<!subteam^${id}>` : `<@${id}>`;
  return null; // unknown name → skip (avoid posting non-pinging @text)
}

/** Resolve a comma-separated mention spec into Slack mention strings. */
export function resolveMentions(spec: string | undefined, map = loadUserMap()): string[] {
  if (!spec) return [];
  return spec
    .split(",")
    .map((s) => resolveToken(s, map))
    .filter((v): v is string => Boolean(v));
}

export interface PreviewLink {
  /** App name (from PR_PREVIEW_URLS keys); empty for the single back-compat template. */
  label?: string;
  url: string;
}

/**
 * Build the deploy-preview links for a PR. Two sources, both substituting `{pr}`
 * with the PR number:
 *   - PR_PREVIEW_URLS: JSON map `label → template` for multiple apps, e.g.
 *       {"Frontend":"https://frontend-preview-{pr}--anymatemeproject.netlify.app",
 *        "Landing":"https://landing-preview-{pr}--landingpageme.netlify.app"}
 *   - PR_PREVIEW_URL_TEMPLATE: a single unlabeled template (back-compat fallback,
 *       used only when PR_PREVIEW_URLS yields nothing).
 * Returns [] when the number is unknown or neither env is configured.
 */
function previewLinks(prNumber?: number): PreviewLink[] {
  if (prNumber == null) return [];
  const sub = (tpl: string) => tpl.replace(/\{pr\}/g, String(prNumber));

  const map = jsonObjectEnv("PR_PREVIEW_URLS");
  const links: PreviewLink[] = Object.entries(map)
    .filter(([, tpl]) => tpl)
    .map(([label, tpl]) => ({ label, url: sub(tpl) }));
  if (links.length) return links;

  const single = process.env.PR_PREVIEW_URL_TEMPLATE;
  return single ? [{ url: sub(single) }] : [];
}

/** Render the Preview field: inline for a single unlabeled link, bulleted otherwise. */
function formatPreview(links: PreviewLink[]): string[] {
  if (!links.length) return [];
  if (links.length === 1 && !links[0].label) return [`*Preview:* <${links[0].url}>`];
  return [
    "*Preview:*",
    ...links.map((l) => `• ${l.label ? `${l.label}: ` : ""}<${l.url}>`),
  ];
}

export interface PrTicketRef {
  url: string;
  id: string | number;
  headline: string;
}

/** Pure builder for the PR Slack message (Author / PR / Preview / Ticket / Feat [/ Reviewers]). */
export function formatPrMessage(
  input: PrMessageInput,
  ticket?: PrTicketRef | null,
  mentions: string[] = []
): string {
  const prNumber = input.number ?? (Number(input.url.match(/\/pull\/(\d+)/)?.[1]) || undefined);
  const feat = ticket?.headline || input.title;

  const lines: string[] = [];
  lines.push(`*Author:* ${input.author ?? "—"}`);
  lines.push(`*PR:* <${input.url}>`);
  lines.push(...formatPreview(previewLinks(prNumber)));
  if (ticket) lines.push(`*Ticket:* <${ticket.url}|#${ticket.id} ${ticket.headline}>`);
  lines.push(`*Feat:* ${feat}`);
  if (mentions.length) lines.push(`*Reviewers:* ${mentions.join(" ")}`);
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

  const mentions = resolveMentions(input.mention ?? process.env.SLACK_PR_REVIEWERS);
  const text = formatPrMessage(input, ticket, mentions);
  await post({ text, blocks: [{ type: "section", text: { type: "mrkdwn", text } }] });
  return { ok: true };
}
