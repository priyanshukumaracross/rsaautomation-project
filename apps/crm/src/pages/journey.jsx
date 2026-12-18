// Automation journey in the CRM: the human queue (escalations, safety alerts, low CSAT…), the AI summary card the
// agent reads before saying hello, bot/human ownership, and the call-drop / call-quality KPIs.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCrm } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, cx, Modal, fDT, fTime, ago, useTick } from '../ui.jsx';

const KIND = {
  escalation: ['Escalation', 'b-bad'],
  safety: ['Safety', 'b-bad'],
  low_csat: ['Low CSAT', 'b-warn'],
  arrival_dispute: ['Arrival dispute', 'b-warn'],
  not_resolved: ['Not resolved', 'b-warn'],
  callback: ['Callback', 'b-blue'],
};
const MOOD = { calm: 'b-ok', happy: 'b-ok', frustrated: 'b-warn', angry: 'b-bad', distressed: 'b-bad' };

const left = (t) => {
  const ms = new Date(t).getTime() - Date.now();
  const m = Math.round(Math.abs(ms) / 60000);
  return ms >= 0 ? `due in ${m} min` : `${m} min overdue`;
};

/** The one-screen AI summary (Build Summary → "Human handoff and AI case summary"). */
export function SummaryCard({ summary, compact = false }) {
  if (!summary) return <div className="xs muted">No summary yet.</div>;
  const k = summary.card || {};
  return (
    <div className="stack" style={{ '--g': '10px' }}>
      <div className="sm" style={{ lineHeight: 1.5 }}>{summary.text}</div>
      {k.nextAction?.length > 0 && (
        <div className="note info"><Ic n="flag" c="s" /><span><b>Next:</b> {k.nextAction.join(' · ')}</span></div>
      )}
      {!compact && (
        <dl className="kv">
          <div><dt>Customer</dt><dd>{k.customer?.name} · <span className="mono">{k.customer?.mobile}</span>{k.customer?.language ? ` · ${k.customer.language === 'hi' ? 'Hindi' : 'English'}` : ''}</dd></div>
          <div><dt>Vehicle / policy</dt><dd>{k.customer?.vehicle} · {k.customer?.policy}</dd></div>
          <div className="full"><dt>Incident</dt><dd style={{ fontWeight: 400 }}>{k.incident?.what}{k.incident?.movable ? ` · movable: ${k.incident.movable}` : ''} · {k.incident?.safety}</dd></div>
          <div className="full"><dt>Location</dt><dd style={{ fontWeight: 400 }}>{k.incident?.location || '—'}</dd></div>
          <div><dt>Mood</dt><dd>{k.mood?.trend?.length ? k.mood.trend.map((m, i) => <span key={i} className={cx('badge nodot', MOOD[m] || 'b-grey')} style={{ marginRight: 4 }}>{m}</span>) : '—'}</dd></div>
          <div><dt>Why escalated</dt><dd>{k.whyEscalated || '—'}</dd></div>
        </dl>
      )}
      {!compact && k.timeline?.length > 0 && (
        <details><summary className="xs muted" style={{ cursor: 'pointer' }}>Timeline ({k.timeline.length})</summary>
          <ul className="tl" style={{ marginTop: 8 }}>{k.timeline.map((e, i) => <li key={i}><time>{fTime(e.at)}</time><div><span className="ty">{e.kind}</span><div>{e.text}</div></div></li>)}</ul>
        </details>
      )}
      <div className="xs muted">Generated {ago(summary.generatedAt)} · {summary.engine === 'claude' ? 'AI (Claude)' : 'rules'}</div>
    </div>
  );
}

function ResolveModal({ task, onClose, onDone }) {
  const [text, setText] = useState('');
  const [back, setBack] = useState(task.kind === 'escalation');
  const [busy, setBusy] = useState(false);
  const { showToast } = useCrm();
  const go = async () => {
    setBusy(true);
    try {
      await api.post(`/api/crm/journey/tasks/${task.id}/resolve`, { resolution: text, handBack: !!task.caseId && back });
      showToast('Task resolved');
      onDone();
    } catch (e) {
      showToast(e.message, 'bad');
      setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose}>
      <h2>Resolve task #{task.id}</h2>
      <label className="f"><span>What did you do?</span><textarea rows="3" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Assigned premium partner VND-1107, customer informed, ETA 15 min" /></label>
      {task.caseId && <label className="row sm" style={{ marginTop: 10 }}><input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} /> Hand the case back to the bot (it resumes updates and the ETA rule)</label>}
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy} onClick={go}>Resolve</button>
      </div>
    </Modal>
  );
}

function TaskCard({ t, onChange }) {
  const { showToast, user } = useCrm();
  const [modal, setModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kindT, kindCls] = KIND[t.kind] || [t.kind, 'b-grey'];
  const overdue = t.status !== 'done' && t.dueAt && new Date(t.dueAt) < new Date();
  const act = async (fn, msg) => {
    setBusy(true);
    try {
      await fn();
      showToast(msg);
      onChange();
    } catch (e) {
      showToast(e.message, 'bad');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cx('card p stack', t.priority && t.status !== 'done' && 'attn')} style={{ '--g': '10px', borderColor: t.priority && t.status !== 'done' ? 'var(--bad)' : undefined }}>
      <div className="row between wrap">
        <div className="row wrap">
          <span className={cx('badge nodot', kindCls)}>{kindT}</span>
          {t.priority && <span className="badge b-bad">Priority</span>}
          {t.case?.safety && <span className="badge b-bad nodot"><Ic n="alert" c="xs" /> Safety</span>}
          <b>{t.triggerLabel || t.reason}</b>
        </div>
        <div className="row xs">
          {t.status !== 'done' && t.dueAt && <span className={cx('badge nodot', overdue ? 'b-bad' : 'b-grey')}><Ic n="clock" c="xs" /> {left(t.dueAt)}</span>}
          {t.status === 'done' ? <span className="badge b-ok nodot">Done {fDT(t.closedAt)}</span> : t.agent ? <span className="badge b-blue nodot">{t.agent.name}</span> : <span className="badge b-or nodot">Unassigned</span>}
        </div>
      </div>
      <div className="sm">
        {t.caseId ? <Link className="mono" to={`/cases/${t.caseId}`}><b>{t.caseId}</b></Link> : <span className="mono">{t.phone || 'no case'}</span>}
        {t.case && <span className="muted"> · {t.case.customer} · {t.case.vehicle} · {t.case.status} · {t.case.owner === 'human' ? 'human-owned' : 'bot-owned'}{t.case.breachCount ? ` · ${t.case.breachCount} ETA breach(es)` : ''}{t.case.reassignCount ? ` · ${t.case.reassignCount} reassignment(s)` : ''}</span>}
        {t.reason && t.reason !== t.triggerLabel && <div className="xs muted">{t.reason}</div>}
      </div>
      {t.summary && <SummaryCard summary={t.summary} compact />}
      {t.status === 'done' && t.resolution && <div className="note ok"><Ic n="check" c="s" /><span>{t.resolution}</span></div>}
      {t.status !== 'done' && (
        <div className="row wrap">
          {(!t.agent || t.agent.name !== user?.name) && <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act(() => api.post(`/api/crm/journey/tasks/${t.id}/take`), 'Task is yours — the bot has stopped outbound actions on this case')}><Ic n="user" c="s" /> Take</button>}
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setModal(true)}><Ic n="check" c="s" /> Resolve</button>
          {t.caseId && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.post(`/api/crm/journey/cases/${t.caseId}/summary`, { trigger: t.trigger }), 'Summary refreshed')}><Ic n="refresh" c="s" /> Refresh summary</button>}
          {t.case?.mobile && <a className="btn btn-ghost btn-sm" href={`tel:+91${t.case.mobile}`}><Ic n="phone" c="s" /> Call customer</a>}
          {t.phone && <Link className="btn btn-ghost btn-sm" to={`/whatsapp/${t.phone}`}><Ic n="msg" c="s" /> Chat</Link>}
        </div>
      )}
      {modal && <ResolveModal task={t} onClose={() => setModal(false)} onDone={() => { setModal(false); onChange(); }} />}
    </div>
  );
}

function Kpis() {
  const [k, setK] = useState(null);
  const [days, setDays] = useState(7);
  useEffect(() => {
    api.get(`/api/crm/journey/kpis?days=${days}`).then(setK).catch(() => {});
  }, [days]);
  if (!k) return null;
  const v = (x, unit = '') => (x == null ? '—' : `${x}${unit}`);
  return (
    <div className="stack" style={{ '--g': '8px' }}>
      <div className="row between"><h2 style={{ margin: 0 }}>Call drop &amp; call quality</h2>
        <div className="tabs">{[1, 7, 30].map((d) => <button key={d} className={cx(days === d && 'on')} onClick={() => setDays(d)}>{d === 1 ? 'Today' : `${d} days`}</button>)}</div></div>
      <div className="kpis">
        <div className={cx('kpi', k.callDropRate > 10 && 'attn')}><small>Call drop rate</small><b>{v(k.callDropRate, '%')}</b><em>{k.dropped}/{k.calls} voice calls</em></div>
        <div className="kpi"><small>Bot containment</small><b>{v(k.containment, '%')}</b><em>{k.closed} closed · {k.escalated} escalated</em></div>
        <div className="kpi"><small>On-time vs promise</small><b>{v(k.onTimeRate, '%')}</b><em>{k.breached} case(s) breached</em></div>
        <div className="kpi"><small>Verification p50</small><b>{v(k.verificationP50Sec, ' s')}</b><em>target &lt; 45 s</em></div>
        <div className="kpi"><small>Location confirm p50</small><b>{v(k.locationConfirmP50Sec, ' s')}</b><em>{k.locationLinksUsed}/{k.locationLinksSent} links used · target &lt; 90 s</em></div>
        <div className="kpi"><small>Latency p90</small><b>{v(k.latencyP90Ms, ' ms')}</b><em>target &lt; 800 ms</em></div>
        <div className="kpi"><small>CSAT</small><b>{v(k.csatAvg)}</b><em>{k.csatCount} rating(s)</em></div>
        <div className="kpi"><small>“Bot detected”</small><b>{v(k.botDetectedRate, '%')}</b><em>repeat-question {v(k.repeatQuestionRate, '%')}</em></div>
      </div>
      {k.escalationsByTrigger.length > 0 && <div className="xs muted">Escalations: {k.escalationsByTrigger.map((e) => `${e.label} ${e.n}`).join(' · ')}</div>}
    </div>
  );
}

const PURPOSE = {
  web: 'Customer called', inbound: 'Customer called', status_update: 'Partner confirmed call', on_the_way: 'On-the-way call', eta_revised: 'Delay call', arrival_confirm: 'Arrival call',
  drop_reached: 'Drop call', closure_confirm: 'Closing call', drop_callback: 'Call back', vendor_offer: 'Partner offer', eta_check: 'Partner arrival check',
};

function Lesson({ l, onChange }) {
  const { showToast } = useCrm();
  const [scenario, setScenario] = useState(l.scenario);
  const [handling, setHandling] = useState(l.handling);
  const [busy, setBusy] = useState(false);
  const live = l.status === 'approved';
  const changed = scenario !== l.scenario || handling !== l.handling;
  const decide = async (status, msg) => {
    setBusy(true);
    try {
      await api.post(`/api/crm/journey/learning/lessons/${l.id}`, { status, scenario, handling });
      showToast(msg);
      onChange();
    } catch (e) {
      showToast(e.message, 'bad');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card p stack" style={{ '--g': '10px' }}>
      <div className="row between wrap">
        <div className="row wrap"><span className={cx('badge nodot', live ? 'b-ok' : 'b-warn')}>{live ? 'In use' : 'Waiting for approval'}</span><span className="badge b-grey nodot">{l.agent === 'vendor' ? 'Partner bot' : 'Customer bot'}</span></div>
        <span className="xs muted">Came up in {l.seenCount} call{l.seenCount === 1 ? '' : 's'}{live && l.reviewedBy ? ` · approved by ${l.reviewedBy}` : ''}</span>
      </div>
      <label className="f"><span>Situation</span><input value={scenario} maxLength={200} onChange={(e) => setScenario(e.target.value)} /></label>
      <label className="f"><span>What the bot should do</span><textarea rows="2" value={handling} maxLength={300} onChange={(e) => setHandling(e.target.value)} /></label>
      <div className="row wrap">
        {(!live || changed) && <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => decide('approved', 'Saved. The bot uses it from the next call')}><Ic n="check" c="s" /> {live ? 'Save' : 'Approve'}</button>}
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => decide('rejected', live ? 'Removed from the bot' : 'Rejected')}>{live ? 'Stop using' : 'Reject'}</button>
      </div>
    </div>
  );
}

/** What the voice bots got wrong, and what they could learn. Nothing is learned without approval here. */
function Learning() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const load = useCallback(() => api.get('/api/crm/journey/learning?days=7').then((x) => { setD(x); setErr(null); }).catch((e) => setErr(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);
  if (err) return <div className="note bad"><Ic n="alert" c="s" /><span>Bot learning could not be loaded: {err}</span></div>;
  if (!d) return null;
  return (
    <div className="stack" style={{ '--g': '12px' }}>
      <h2 style={{ margin: 0 }}>Bot learning</h2>
      <div className="xs muted">Every voice call is checked after it ends. Situations the bot could not handle well appear here as suggestions; it uses one only after you approve it. Nothing is learned from abusive calls.</div>
      {d.lessons.length ? d.lessons.map((l) => <Lesson key={`${l.id}-${l.status}-${l.scenario}-${l.handling}`} l={l} onChange={load} />) : <div className="sm muted">No suggestions yet.</div>}
      <h3 className="sm" style={{ margin: '4px 0 0' }}>Calls to check: {d.callsFlagged} of {d.callsReviewed} in the last {d.days} days</h3>
      {d.flagged.map((c) => (
        <div key={c.id} className="card p stack" style={{ '--g': '6px' }}>
          <div className="row between wrap sm"><span><b>{PURPOSE[c.purpose] || c.purpose}</b>{c.caseId && <> · <Link className="mono" to={`/cases/${c.caseId}`}>{c.caseId}</Link></>}</span><span className="xs muted">{fDT(c.at)}</span></div>
          {c.flags.map((f, i) => <div key={i} className="sm"><span className={cx('badge nodot', f.code === 'disrespect' || f.code === 'review_respectful' ? 'b-bad' : 'b-warn')}>{f.label}</span><div className="xs muted" style={{ marginTop: 4 }}>{f.quote}</div></div>)}
        </div>
      ))}
    </div>
  );
}

export function Journey() {
  const [status, setStatus] = useState('open');
  const tasks = useCrm((s) => s.tasks);
  const [loaded, setLoaded] = useState(false);
  useTick(30000);
  const load = useCallback(() => useCrm.getState().loadTasks(status).then(() => setLoaded(true)).catch(() => setLoaded(true)), [status]);
  useEffect(() => {
    load();
  }, [load]);
  const list = Object.values(tasks)
    .filter((t) => (status === 'open' ? t.status !== 'done' : status === 'done' ? t.status === 'done' : true))
    .sort((a, b) => (a.status === 'done') - (b.status === 'done') || b.priority - a.priority || new Date(a.dueAt || a.createdAt) - new Date(b.dueAt || b.createdAt));
  return (
    <div className="stack" style={{ '--g': '18px' }}>
      <Kpis />
      <div className="row between"><h2 style={{ margin: 0 }}>Human queue</h2>
        <div className="tabs">{[['open', 'Open'], ['done', 'Resolved'], ['all', 'All']].map(([k, t]) => <button key={k} className={cx(status === k && 'on')} onClick={() => setStatus(k)}>{t}</button>)}</div></div>
      <div className="xs muted">Bots own every case until a rule fires: 2nd ETA breach or 2nd reassignment, not safe, asks for a person, verification fails twice, not understood twice, abuse / distress, legal · medical · police. The AI summary is written before you say hello.</div>
      {!loaded ? <div className="empty"><span className="spin" /></div> : list.length ? list.map((t) => <TaskCard key={t.id} t={t} onChange={load} />) : <div className="empty"><Ic n="check" c="l" /><b>Nothing waiting</b><span className="muted">The bots are handling every case.</span></div>}
      <Learning />
    </div>
  );
}

/** Case detail panel: owner, promise, breaches, confirmations, summary, takeover / hand back. */
export function JourneyPanel({ c, onChange }) {
  const j = c.journey;
  const { showToast } = useCrm();
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState(null);
  useTick(15000);
  if (!j) return null;
  const act = async (fn, msg) => {
    setBusy(true);
    try {
      await fn();
      showToast(msg);
      onChange?.();
    } catch (e) {
      showToast(e.message, 'bad');
    } finally {
      setBusy(false);
    }
  };
  const active = !['completed', 'cancelled'].includes(c.status);
  const promiseLeft = j.promisedBy ? Math.round((new Date(j.promisedBy) - Date.now()) / 60000) : null;
  return (
    <div className="card p stack">
      <div className="row between"><h2>Automation</h2>
        <span className={cx('badge nodot', j.owner === 'human' ? 'b-pur' : 'b-ok')}><Ic n={j.owner === 'human' ? 'headset' : 'bolt'} c="xs" /> {j.owner === 'human' ? 'Human-owned' : 'Bot-owned'}</span></div>
      {j.safety && <div className="note bad"><Ic n="alert" c="s" /><span><b>Priority: Safety.</b> Customer reported not being safe.</span></div>}
      <dl className="kv">
        <div><dt>Promised ETA</dt><dd>{j.promisedEtaMin != null ? `${j.promisedEtaMin} min` : '—'}{j.baseEtaMin != null && <span className="xs muted"> (system {j.baseEtaMin} + buffer)</span>}</dd></div>
        <div><dt>Promise</dt><dd>{promiseLeft == null ? '—' : promiseLeft >= 0 ? `${promiseLeft} min left` : <span style={{ color: 'var(--bad)' }}>{-promiseLeft} min late</span>}</dd></div>
        <div><dt>ETA breaches</dt><dd>{j.breachCount}</dd></div><div><dt>Reassignments</dt><dd>{j.reassignCount}</dd></div>
        {j.language && <div><dt>Language</dt><dd>{j.language === 'hi' ? 'Hindi' : 'English'}</dd></div>}
        {j.onsiteContact && <div><dt>On-site contact</dt><dd className="mono">{j.onsiteContact}</dd></div>}
        {j.arrivalConfirmed && <div><dt>Arrival (customer)</dt><dd>{j.arrivalConfirmed === 'yes' ? 'Confirmed' : <span style={{ color: 'var(--bad)' }}>Disputed</span>}</dd></div>}
        {j.closureConfirmed && <div><dt>Closure (customer)</dt><dd>{j.closureConfirmed === 'yes' ? 'Confirmed' : <span style={{ color: 'var(--bad)' }}>Not solved</span>}</dd></div>}
        {j.csatComment && <div className="full"><dt>Feedback</dt><dd style={{ fontWeight: 400 }}>“{j.csatComment}”</dd></div>}
        {j.escalatedAt && <div className="full"><dt>Escalated</dt><dd style={{ fontWeight: 400 }}>{fDT(j.escalatedAt)} — {j.escalationReason}</dd></div>}
      </dl>
      {j.summary && <><h3 className="sm" style={{ margin: '4px 0 0' }}>AI case summary</h3><SummaryCard summary={j.summary} /></>}
      <div className="row wrap">
        {active && j.owner === 'bot' && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.post(`/api/crm/journey/cases/${c.id}/owner`, { owner: 'human' }), 'You own this case — the bot stopped outbound actions')}><Ic n="headset" c="s" /> Take over</button>}
        {active && j.owner === 'human' && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.post(`/api/crm/journey/cases/${c.id}/owner`, { owner: 'bot' }), 'Handed back to the bot (fresh ETA promise)')}><Ic n="bolt" c="s" /> Hand back to bot</button>}
        {active && !j.escalatedAt && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setWhy('')}><Ic n="flag" c="s" /> Escalate</button>}
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.post(`/api/crm/journey/cases/${c.id}/summary`, {}), 'Summary refreshed')}><Ic n="refresh" c="s" /> {j.summary ? 'Refresh' : 'Generate'} summary</button>
      </div>
      {why !== null && (
        <Modal onClose={() => setWhy(null)}>
          <h2>Escalate {c.id}</h2>
          <label className="f"><span>Reason</span><input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. Customer is a senior citizen alone at night" autoFocus /></label>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
            <button className="btn btn-ghost" onClick={() => setWhy(null)}>Cancel</button>
            <button className="btn btn-primary" disabled={why.trim().length < 3 || busy} onClick={() => act(() => api.post(`/api/crm/journey/cases/${c.id}/escalate`, { reason: why.trim() }), 'Escalated to the human queue').then(() => setWhy(null))}>Escalate</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
