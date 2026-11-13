/* Minimal structured logger — swap for pino in production if log shipping is needed. */
const ts = () => new Date().toISOString();
const fmt = (args) => args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'object' ? JSON.stringify(a) : a)).join(' ');

export const log = {
  info: (...a) => console.log(`${ts()} INFO  ${fmt(a)}`),
  warn: (...a) => console.warn(`${ts()} WARN  ${fmt(a)}`),
  error: (...a) => console.error(`${ts()} ERROR ${fmt(a)}`),
  debug: (...a) => {
    if (process.env.DEBUG) console.log(`${ts()} DEBUG ${fmt(a)}`);
  },
};
