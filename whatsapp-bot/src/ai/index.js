// AI facade: Claude when configured, keyword rules otherwise (or when a Claude call fails).
// Every call reports which engine answered so the demo timeline can show it.
import { config } from '../config.js';
import * as claude from './claude.js';
import * as rules from './rules.js';

export const aiMode = () => config.ai.mode;

async function run(name, args) {
  const started = Date.now();
  if (config.ai.mode === 'claude') {
    try {
      const result = await claude[name](args);
      return { ...result, engine: 'claude', ms: Date.now() - started };
    } catch (err) {
      console.warn(`ai.${name}: Claude failed, using rules —`, err.message);
      const result = await rules[name](args);
      return { ...result, engine: 'rules', ms: Date.now() - started, aiError: err.message };
    }
  }
  return { ...(await rules[name](args)), engine: 'rules', ms: Date.now() - started };
}

export const understand = (args) => run('understand', args);
export const answerQuestion = (args) => run('answerQuestion', args);
export const agentAssist = (args) => run('agentAssist', args);

/** Playbook questions and options in Hindi (Claude; cached per text). Offline: unchanged English. */
const tcache = new Map();
export async function translate({ texts, lang }) {
  if (config.ai.mode !== 'claude' || lang !== 'hi') return { texts, engine: 'rules' };
  const todo = texts.filter((t) => !tcache.has(t));
  if (todo.length) {
    try {
      const r = await claude.translate({ texts: todo, lang });
      todo.forEach((t, i) => r.texts[i] && tcache.set(t, r.texts[i]));
      if (tcache.size > 5000) tcache.clear();
    } catch (err) {
      console.warn('ai.translate: Claude failed —', err.message);
      return { texts, engine: 'rules', aiError: err.message };
    }
  }
  return { texts: texts.map((t) => tcache.get(t) || t), engine: 'claude' };
}

/** Escalation summary: Claude only. In rules mode (or on failure) returns text: null and the RSA API keeps its own. */
export async function caseSummary({ card }) {
  if (config.ai.mode !== 'claude') return { text: null, engine: 'rules' };
  try {
    return { ...(await claude.caseSummary({ card })), engine: 'claude' };
  } catch (err) {
    console.warn('ai.caseSummary: Claude failed —', err.message);
    return { text: null, engine: 'rules', aiError: err.message };
  }
}
