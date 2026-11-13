/**
 * Database adapter.
 *  - DATABASE_URL set  → node-postgres Pool (Neon in production).
 *  - DATABASE_URL empty → embedded PGlite (real Postgres compiled to WASM) persisted in backend/.data
 *    so the whole stack runs locally with zero setup.
 *
 * Both expose the same tiny surface: query / one / many / exec / tx.
 * Rules for callers (keeps both drivers behaving identically):
 *   - JSON values are passed as strings and cast with ::jsonb
 *   - no JS arrays as parameters (use jsonb instead)
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { log } from '../lib/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function wrap(runner, execRunner) {
  const query = async (text, params = []) => {
    const res = await runner(text, params);
    return { rows: res.rows, rowCount: res.rowCount ?? res.affectedRows ?? res.rows.length };
  };
  return {
    query,
    exec: execRunner,
    async one(text, params) {
      const { rows } = await query(text, params);
      return rows[0] ?? null;
    },
    async many(text, params) {
      const { rows } = await query(text, params);
      return rows;
    },
  };
}

async function createPg() {
  const { default: pg } = await import('pg');
  // int8 → number (counts), numeric → number. Values in this app stay well within 2^53.
  pg.types.setTypeParser(20, (v) => (v == null ? null : Number.parseInt(v, 10)));
  pg.types.setTypeParser(1700, (v) => (v == null ? null : Number.parseFloat(v)));
  const pool = new pg.Pool({
    // Neon certificates are publicly trusted, so verify-full is the correct (and current) semantics.
    connectionString: config.databaseUrl.replace(/sslmode=(require|prefer|verify-ca)/, 'sslmode=verify-full'),
    max: Number.parseInt(process.env.PG_POOL_MAX || '10', 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // TLS is driven by the connection string (Neon URLs carry sslmode=require).
  });
  pool.on('error', (err) => log.error('pg pool error', err));
  const base = wrap((t, p) => pool.query(t, p), (sql) => pool.query(sql));
  return {
    ...base,
    driver: 'pg',
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrap((t, p) => client.query(t, p), (sql) => client.query(sql)));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function createPglite() {
  const { PGlite } = await import('@electric-sql/pglite');
  const dir = process.env.PGLITE_DIR || path.resolve(__dirname, '../../.data/pglite');
  if (dir !== 'memory://') fs.mkdirSync(dir, { recursive: true });
  const pg = await PGlite.create(dir === 'memory://' ? undefined : dir, {
    parsers: {
      20: (v) => (v == null ? null : Number.parseInt(v, 10)),
      1700: (v) => (v == null ? null : Number.parseFloat(v)),
    },
  });
  const base = wrap((t, p) => pg.query(t, p), (sql) => pg.exec(sql));
  return {
    ...base,
    driver: 'pglite',
    tx: (fn) => pg.transaction((tx) => fn(wrap((t, p) => tx.query(t, p), (sql) => tx.exec(sql)))),
    close: () => pg.close(),
  };
}

let instance = null;
let initPromise = null;

/** Lazily initialises the shared database handle. */
export function getDb() {
  if (instance) return Promise.resolve(instance);
  if (!initPromise) {
    initPromise = (config.databaseUrl ? createPg() : createPglite()).then((d) => {
      instance = d;
      log.info(`database ready (${d.driver}${d.driver === 'pglite' ? ' — embedded, local dev only' : ''})`);
      return d;
    });
  }
  return initPromise;
}

/** Proxy so modules can `import { db }` and call db.query(...) after init. */
export const db = new Proxy(
  {},
  {
    get(_t, prop) {
      if (!instance) throw new Error(`Database not initialised (accessed db.${String(prop)}) — call getDb() first`);
      return instance[prop];
    },
  },
);

export const json = (v) => (v === undefined ? null : JSON.stringify(v));
