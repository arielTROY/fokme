#!/usr/bin/env node
/**
 * fokme helper — h1_scope.mjs
 * Fetches a HackerOne program's scope + policy data so fokme-scout never has
 * to invent it. Prints machine-readable text to stdout.
 *
 * Usage: node h1_scope.mjs <handle|program-url>
 * Exit codes: 0 = fetched something; 1 = nothing fetched (scout must stop).
 */
import { stdout, exit } from "node:process";

const arg = process.argv[2];
if (!arg) {
  console.error("usage: node h1_scope.mjs <handle|program-url>");
  exit(1);
}

// Normalize input to a bare handle.
let handle = String(arg).trim();
handle = handle.replace(/\/+$/, "");
const m = handle.match(/hackerone\.com\/([^/?#]+)/i);
if (m) handle = m[1];
handle = handle.replace(/^https?:\/\//i, "").split("/")[0];

async function tryFetch(url, accept) {
  const headers = { "user-agent": "fokme-scope-fetch/1.0", accept };
  try {
    const res = await fetch(url, { headers, redirect: "follow" });
    if (!res.ok) return { url, status: res.status, body: null };
    return { url, status: res.status, body: await res.text() };
  } catch (e) {
    return { url, status: 0, body: null, error: String(e) };
  }
}

const attempts = [
  [`https://hackerone.com/${handle}/policy_views/scopes.json`, "application/json"],
  [`https://hackerone.com/${handle}/policy_scopes`, "text/html,*/*"],
  [`https://hackerone.com/${handle}`, "text/html,*/*"],
];

let gotAny = false;
for (const [url, accept] of attempts) {
  const r = await tryFetch(url, accept);
  if (r.body && r.body.length > 0) {
    gotAny = true;
    console.log(`=== SOURCE ${r.url} (HTTP ${r.status}) ===`);
    // Cap output: briefs distill; we do not need megabytes of HTML.
    console.log(r.body.length > 400_000 ? r.body.slice(0, 400_000) + "\n<!-- truncated -->" : r.body);
    console.log(`=== END SOURCE ===`);
  } else {
    console.error(`miss: ${url} -> HTTP ${r.status}${r.error ? ` (${r.error})` : ""}`);
  }
}

if (!gotAny) {
  console.error(`\nNO DATA for "${handle}". fokme-scout: STOP and ask the human to paste the policy/scope page content. Never invent scope.`);
  exit(1);
}
