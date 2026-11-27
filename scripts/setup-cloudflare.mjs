#!/usr/bin/env node
// One-command first deployment of Webjal CRM to YOUR Cloudflare account.
//
//   npx wrangler login            (once, opens your browser)
//   npm run setup                 (creates the database + file bucket, migrates, builds, deploys, sets the setup key)
//   npm run setup -- --dry-run    (shows what it would do, changes nothing)
//
// Safe to re-run: existing resources are reused, migrations only apply what's new, the setup key is only
// generated the first time (or with --new-setup-key).
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

const DRY = process.argv.includes("--dry-run");
const NEW_KEY = process.argv.includes("--new-setup-key");
const DB_NAME = "webjal-crm", BUCKET = "webjal-crm-files", PLACEHOLDER = "00000000-0000-0000-0000-000000000000";
const say = (m) => console.log(m), step = (n, m) => console.log(`\n\u001b[1m[${n}] ${m}\u001b[0m`);
const fail = (m) => { console.error(`\n\u001b[31m✗ ${m}\u001b[0m`); process.exit(1); };

function wr(args, opts = {}) {
  const shown = `npx wrangler ${args.join(" ")}`;
  if (DRY && !opts.readonly) { say(`  (dry run) ${shown}`); return { status: 0, stdout: "", stderr: "" }; }
  const r = spawnSync("npx", ["wrangler", ...args], { encoding: "utf8", input: opts.input, env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

export const parseDatabaseId = (out) => out.match(/database_id"?\s*[:=]\s*"?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)?.[1] ?? null;
export const parseWorkerUrl = (out) => out.match(/https:\/\/[\w.-]+\.workers\.dev/)?.[0] ?? null;
export const setDatabaseId = (config, id) => config.replace(/("database_id"\s*:\s*")[0-9a-f-]{36}(")/i, `$1${id}$2`);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  step(1, "Checking your Cloudflare login");
  const who = wr(["whoami"], { readonly: true });
  if (who.status !== 0 || /not authenticated|not logged in/i.test(who.stdout + who.stderr)) fail("You're not logged in. Run `npx wrangler login`, then run `npm run setup` again.");
  say("  ✓ Logged in to Cloudflare");

  step(2, `Database (D1: ${DB_NAME})`);
  let config = readFileSync("wrangler.jsonc", "utf8");
  const current = config.match(/"database_id"\s*:\s*"([0-9a-f-]{36})"/i)?.[1];
  let id = current && current !== PLACEHOLDER ? current : null;
  if (id) say(`  ✓ Already configured (${id})`);
  else {
    const c = wr(["d1", "create", DB_NAME]);
    id = parseDatabaseId(c.stdout + c.stderr);
    if (!id && !DRY) { // maybe it already exists in the account
      const l = wr(["d1", "list", "--json"], { readonly: true });
      try { id = JSON.parse(l.stdout).find((d) => d.name === DB_NAME)?.uuid ?? null; } catch { /* ignore */ }
    }
    if (!id && !DRY) fail(`Couldn't create or find the D1 database.\n${c.stdout}${c.stderr}`);
    if (id) { writeFileSync("wrangler.jsonc", setDatabaseId(config, id)); say(`  ✓ Database ready (${id}) and saved to wrangler.jsonc`); }
  }

  step(3, `File storage (R2: ${BUCKET})`);
  const b = wr(["r2", "bucket", "create", BUCKET]);
  if (b.status !== 0 && !/already exists/i.test(b.stdout + b.stderr)) fail(`Couldn't create the R2 bucket. Is R2 enabled for your account (Cloudflare dashboard → R2)?\n${b.stdout}${b.stderr}`);
  say("  ✓ Bucket ready");

  step(4, "Creating database tables");
  const m = wr(["d1", "migrations", "apply", DB_NAME, "--remote"], { input: "y\n" });
  if (m.status !== 0) fail(`Migrations failed.\n${m.stdout}${m.stderr}`);
  say("  ✓ Database is up to date");

  step(5, "Building the app");
  if (DRY) say("  (dry run) npm run build");
  else { const r = spawnSync("npm", ["run", "build"], { stdio: "inherit" }); if (r.status !== 0) fail("Build failed. Fix the errors above and re-run."); }

  step(6, "Deploying");
  const d = wr(["deploy"]);
  if (d.status !== 0) fail(`Deploy failed.\n${d.stdout}${d.stderr}`);
  const url = parseWorkerUrl(d.stdout + d.stderr);
  say(`  ✓ Deployed${url ? ` → ${url}` : ""}`);

  step(7, "One-time setup key");
  const exists = !DRY && /SETUP_KEY/.test(wr(["secret", "list"], { readonly: true }).stdout);
  let key = null;
  if (!exists || NEW_KEY) {
    key = randomBytes(24).toString("base64url");
    const s = wr(["secret", "put", "SETUP_KEY"], { input: `${key}\n` });
    if (s.status !== 0) fail(`Couldn't store the setup key.\n${s.stdout}${s.stderr}`);
  }

  say("\n\u001b[32m\u001b[1m✓ Webjal CRM is live.\u001b[0m");
  say(`\n  Open:        ${url ?? "your *.workers.dev URL (shown above)"}`);
  if (key) say(`  Setup key:   ${key}\n               ↑ Save this now. It is shown only once. You need it to create the first Super Admin account.`);
  else say("  Setup key:   already set earlier (use --new-setup-key to replace it).");
  say("\n  Next:\n   1. Open the URL, enter your name, email, a strong password and the setup key.\n   2. Settings → Business & invoicing: add your GSTIN, state, address and bank details.\n   3. Settings → Employees: invite your team.\n   4. Optional: remove the key afterwards with `npx wrangler secret delete SETUP_KEY`.\n   See DEPLOY.md for custom domains, email reminders and the production checklist.\n");
}
