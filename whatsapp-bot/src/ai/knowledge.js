// Knowledge base loader + lightweight retrieval. The KB is small, so Claude gets all of it (cached
// system prompt); the keyword search powers the offline mode and the agent console's "sources".
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const file = path.join(config.root, 'src', 'knowledge', 'services.md');

function load() {
  const raw = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '').trim();
  const chunks = raw
    .split(/^## /m)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [title, ...rest] = s.split('\n');
      // "Tags:" lines are search keywords only (incl. Hinglish); they are never shown to the customer.
      const tags = rest.filter((l) => /^Tags:/i.test(l)).map((l) => l.replace(/^Tags:/i, '')).join(' ');
      const body = rest.filter((l) => !/^Tags:/i.test(l)).join('\n').trim();
      return { title: title.trim(), body, tags };
    });
  return { text: raw.replace(/^Tags:.*$\n?/gim, ''), chunks };
}

let kb = load();

// Conversation playbook (persona, courtesy standards, objection handling) from the Across Assist call script.
const playbookFile = path.join(config.root, 'src', 'knowledge', 'playbook.md');
const loadPlaybook = () => fs.readFileSync(playbookFile, 'utf8').replace(/<!--[\s\S]*?-->/g, '').trim();
let playbook = loadPlaybook();
export const playbookText = () => playbook;
export const knowledgeText = () => kb.text;
export const knowledgeChunks = () => kb.chunks;
export function reloadKnowledge() {
  kb = load();
  playbook = loadPlaybook();
  return kb.chunks.length;
}

const STOP = new Set('a an the is are am i my me to of for and or in on at it do does can what how when where which who will with be this that your you we our please kya hai ka ki ke ko se mein me'.split(' '));
const tokens = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));

/** Simple keyword-overlap ranking. Returns [{title, body, score}] best first. */
export function searchKnowledge(query, k = 3) {
  const q = new Set(tokens(query));
  if (!q.size) return [];
  return kb.chunks
    .map((c) => {
      const words = tokens(`${c.title} ${c.title} ${c.tags} ${c.tags} ${c.body}`);
      let score = 0;
      for (const w of words) if (q.has(w)) score += 1;
      // stems: "tow" ↔ "towing", "tyre" ↔ "tyres"
      for (const w of q) if (words.some((x) => x !== w && (x.startsWith(w) || w.startsWith(x)) && Math.min(x.length, w.length) >= 4)) score += 0.5;
      return { ...c, score };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
