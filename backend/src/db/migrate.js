import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getDb } from './index.js';
import { log } from '../lib/logger.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/** Applies every pending migration in order, each in its own transaction. Idempotent. */
export async function migrate() {
  const db = await getDb();
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await db.many('SELECT name FROM schema_migrations')).map((r) => r.name));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  let applied = 0;
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    await db.tx(async (tx) => {
      await tx.exec(sql);
      await tx.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
    });
    log.info(`migration applied: ${f}`);
    applied++;
  }
  return applied;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrate()
    .then(async (n) => {
      log.info(n ? `${n} migration(s) applied` : 'database is up to date');
      (await getDb()).close();
    })
    .catch((e) => {
      log.error(e);
      process.exit(1);
    });
}
