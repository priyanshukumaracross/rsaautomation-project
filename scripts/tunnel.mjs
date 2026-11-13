#!/usr/bin/env node
/**
 * Optional: trusted-HTTPS public URLs for the local dev servers via Cloudflare quick tunnels.
 * Use it when you want to install the PWAs on a phone (service workers need a trusted certificate)
 * or test from a phone that is not on your Wi-Fi.
 *
 *   npm run tunnel                # customer + vendor
 *   npm run tunnel -- crm         # just the CRM
 *
 * ⚠  Anyone with the printed URL can reach your local dev servers while this runs. Stop it with Ctrl+C.
 * The API is reached through each app's dev proxy, so only the app ports are exposed.
 */
import { spawn } from 'node:child_process';

const PORTS = { customer: 5173, vendor: 5174, crm: 5175 };
const want = process.argv.slice(2).filter((a) => PORTS[a]);
const apps = want.length ? want : ['customer', 'vendor'];

console.log('Starting Cloudflare quick tunnels (downloads cloudflared on first run)…\n');
for (const app of apps) {
  const p = spawn('npx', ['--yes', 'cloudflared@0.7.3', 'tunnel', '--no-autoupdate', '--no-tls-verify', '--url', `https://localhost:${PORTS[app]}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  let shown = false;
  const scan = (buf) => {
    const m = String(buf).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !shown) {
      shown = true;
      console.log(`  ${app.padEnd(8)} → ${m[0]}`);
    }
  };
  p.stdout.on('data', scan);
  p.stderr.on('data', scan);
  p.on('exit', (code) => console.log(`  ${app} tunnel exited (${code})`));
}
process.on('SIGINT', () => process.exit(0));
