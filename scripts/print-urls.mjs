#!/usr/bin/env node
/** Prints the HTTPS URLs to open on phones on the same Wi-Fi network. */
import os from 'node:os';

const ips = Object.values(os.networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i.address);

const apps = [
  ['Customer PWA', 5173],
  ['Vendor PWA  ', 5174],
  ['CRM         ', 5175],
];

console.log('\nRSA Claim Automation — local HTTPS links\n');
for (const [name, port] of apps) {
  console.log(`  ${name}  https://localhost:${port}${ips.map((ip) => `   ·   https://${ip}:${port}`).join('')}`);
}
console.log(`
On your phone (same Wi-Fi):
  1. Open the https://<LAN-IP>:<port> link above.
  2. The certificate is self-signed for local development — tap "Advanced" → "Proceed" (Chrome)
     or "Show details" → "visit this website" (Safari). GPS, camera and live tracking then work.
  3. To install as an app (service worker) the certificate must be trusted — use \`npm run tunnel\`
     for a public trusted-HTTPS URL instead.
`);
