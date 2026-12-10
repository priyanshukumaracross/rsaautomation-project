// Tiny JSON-file store for conversation sessions. Swap for Redis/Postgres in production
// (sessions are keyed by WhatsApp number; everything goes through getDb()/save()).
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const empty = () => ({ sessions: {}, processedMsgIds: [] });

let db = empty();
try {
  db = { ...empty(), ...JSON.parse(fs.readFileSync(config.dataFile, 'utf8')) };
} catch {
  /* first run */
}

function writeNow() {
  fs.mkdirSync(path.dirname(config.dataFile), { recursive: true });
  fs.writeFileSync(config.dataFile, JSON.stringify(db, null, 2));
}

let timer;
export function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      writeNow();
    } catch (err) {
      console.error('store: write failed', err.message);
    }
  }, 50);
}

export function flush() {
  clearTimeout(timer);
  try {
    writeNow();
  } catch (err) {
    console.error('store: flush failed', err.message);
  }
}

export const getDb = () => db;
