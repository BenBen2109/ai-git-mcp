/**
 * Minimal Leantime JSON-RPC client. Ported from ai-git-fish (leantime/src/leantime.ts).
 *
 * One endpoint: POST {BASE}/api/jsonrpc, authenticated via the `x-api-key` header.
 */
import { leantimeConfig } from "./constants.js";

export interface LeantimeTicket {
  id: number | string;
  headline: string;
  description?: string;
  status?: string | number;
  editorId?: string | number;
  editorFirstname?: string;
  projectName?: string;
  dateToFinish?: string | null;
  date?: string | null;
  [k: string]: unknown;
}

export interface LeantimeUser {
  id: number | string;
  firstname?: string;
  lastname?: string;
  username?: string;
  [k: string]: unknown;
}

/** One JSON-RPC call to Leantime. Throws on transport/HTTP/RPC error. */
async function rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const { baseUrl, apiKey } = leantimeConfig();

  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/jsonrpc`, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

  if (!res.ok) {
    throw new Error(`Leantime HTTP ${res.status}: ${await res.text()}`);
  }
  const json = (await res.json()) as { result?: T; error?: unknown };
  if (json.error) {
    throw new Error(`Leantime RPC error: ${JSON.stringify(json.error)}`);
  }
  return json.result as T;
}

/** Fetch every ticket visible to the API key. */
export async function fetchAllTickets(): Promise<LeantimeTicket[]> {
  return (await rpc<LeantimeTicket[]>("leantime.rpc.tickets.tickets.getAll")) ?? [];
}

export interface LeantimeStatusLabel {
  name: string;
  [k: string]: unknown;
}

/**
 * Fetch the instance's status-id → label map (e.g. { "3": { name: "New" } }).
 * Status ids are configurable per Leantime instance, so this is the only reliable
 * source of labels — never hardcode them.
 */
export async function fetchStatusLabels(): Promise<Record<string, LeantimeStatusLabel>> {
  return (await rpc<Record<string, LeantimeStatusLabel>>(
    "leantime.rpc.tickets.tickets.getStatusLabels"
  )) ?? {};
}

/** Fetch a single ticket by id, or null if not found. */
export async function fetchTicket(id: string | number): Promise<LeantimeTicket | null> {
  const all = await fetchAllTickets();
  return all.find((t) => String(t.id) === String(id)) ?? null;
}

/**
 * Fetch users. Tries a few known method names so it survives minor Leantime
 * version differences. (Kept for parity with ai-git-fish's installer.)
 */
export async function fetchUsers(): Promise<LeantimeUser[]> {
  const methods = [
    "leantime.rpc.users.users.getAll",
    "leantime.rpc.users.getAll",
    "leantime.rpc.users.users.getAllUsers",
  ];
  let lastErr: unknown;
  for (const m of methods) {
    try {
      const out = await rpc<LeantimeUser[]>(m);
      if (Array.isArray(out)) return out;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("no users method succeeded");
}
