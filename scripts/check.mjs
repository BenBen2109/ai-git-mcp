#!/usr/bin/env node
/**
 * Connectivity check for the Leantime integration.
 *
 * Loads .env (via dotenv), then lists your users and tickets so you can confirm
 * LEANTIME_BASE_URL / LEANTIME_API_KEY / LEANTIME_USER_ID are correct.
 * Prints only your Leantime data — never the credentials.
 *
 * Run: npm run check   (after `npm run build`)
 */
import "dotenv/config";
import { listMyTickets, listUsers } from "../dist/tickets.js";

function mask(v) {
  return v ? "set" : "MISSING";
}

console.log("Config:");
console.log("  LEANTIME_BASE_URL :", process.env.LEANTIME_BASE_URL || "MISSING");
console.log("  LEANTIME_API_KEY  :", mask(process.env.LEANTIME_API_KEY));
console.log("  LEANTIME_USER_ID  :", process.env.LEANTIME_USER_ID || "(unset → tickets not filtered)");
console.log("");

try {
  const users = await listUsers();
  const me = users.find((u) => u.isConfigured);
  console.log(`Users: ${users.length} total` + (me ? ` — you are #${me.id} ${me.name}` : ""));

  const tickets = await listMyTickets(10);
  console.log(`\nYour tickets (showing ${tickets.length}):`);
  for (const t of tickets) {
    console.log(`  #${t.id}  ${t.headline}  [${t.statusLabel}]`);
  }
  console.log("\n✓ Leantime connectivity OK");
} catch (err) {
  console.error("\n✗ Leantime check failed:", err instanceof Error ? err.message : err);
  process.exit(1);
}
