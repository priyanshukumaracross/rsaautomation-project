import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useCrm } from '../store.js';
import { api } from '../lib/api.js';
import { Ic, cx, ago, fTime } from '../ui.jsx';

const CHAT_STATUS = {
  waiting: ['b-or b-live', 'Waiting for agent'],
  active: ['b-blue', 'With agent'],
  closed: ['b-grey', 'Closed'],
};
const ChatBadge = ({ s }) => {
  const [cls, t] = CHAT_STATUS[s] || CHAT_STATUS.closed;
  return <span className={`badge ${cls}`}>{t}</span>;
};
const spaced = (p) => (p?.length === 10 ? `${p.slice(0, 5)} ${p.slice(5)}` : p);
const TABS = [['open', 'Open'], ['waiting', 'Waiting'], ['active', 'With agent'], ['closed', 'Closed']];

export function WhatsApp() {
  const { phone } = useParams();
  const nav = useNavigate();
  const chats = useCrm((s) => s.waChats);
  const [tab, setTab] = useState('open');
  const [status, setStatus] = useState(null);

  useEffect(() => {
    useCrm.getState().loadWaChats().catch(() => {});
    api.get('/api/crm/whatsapp/status').then(setStatus).catch(() => setStatus({ connected: false, reason: 'Could not check the bot' }));
  }, []);

  const list = Object.values(chats)
    .filter((c) => (tab === 'open' ? c.status !== 'closed' : c.status === tab))
    .sort((a, b) => (b.status === 'waiting') - (a.status === 'waiting') || b.priority - a.priority || new Date(b.lastMessageAt) - new Date(a.lastMessageAt));

  return (
    <div className="stack" style={{ '--g': '14px' }}>
      {status && !status.connected && (
        <div className="note warn"><Ic n="alert" c="s" /><div><b>WhatsApp bot not connected.</b> {status.reason}. Set <span className="mono">BOT_URL</span> and <span className="mono">BOT_API_KEY</span> on the API.</div></div>
      )}
      {status?.connected && (
        <div className="row xs muted"><span className="badge b-ok">Bot connected</span>AI: {status.ai === 'claude' ? 'Claude' : 'keyword rules (no ANTHROPIC_API_KEY)'} · WhatsApp: {status.whatsapp === 'dry_run' ? 'dry run (messages are not sent)' : 'Tata Omni'}</div>
      )}
      <div className="wa">
        <div className="card wa-list">
          <div className="card-h"><div className="tabs">{TABS.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div></div>
          {list.length === 0 && <div className="empty"><Ic n="msg" c="l" />No conversations here.<span className="xs">Customers reach an agent from the AI assistant (chat app or WhatsApp) with “Talk to agent”, or when it can’t complete a request.</span></div>}
          {list.map((c) => (
            <button key={c.phone} className={cx('wa-item', c.phone === phone && 'on')} onClick={() => nav(`/whatsapp/${c.phone}`)}>
              <div className="row between"><b className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.customerName || spaced(c.phone)}</b><span className="xs muted">{ago(c.lastMessageAt)}</span></div>
              <div className="row between" style={{ marginTop: 4 }}>
                <span className="xs muted grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{c.lastText || c.reason}</span>
                {c.unread > 0 && <span className="cnt">{c.unread}</span>}
              </div>
              <div className="row" style={{ marginTop: 6, '--g': '6px' }}><ChatBadge s={c.status} />{c.priority && <span className="badge b-bad">Emergency</span>}</div>
            </button>
          ))}
        </div>
        {phone ? <Conversation key={phone} phone={phone} /> : <div className="card empty" style={{ flex: 1 }}><Ic n="msg" c="l" />Pick a conversation.</div>}
      </div>
    </div>
  );
}

function Conversation({ phone }) {
  const me = useCrm((s) => s.user);
  const chat = useCrm((s) => s.waChats[phone]);
  const messages = useCrm((s) => s.waMessages[phone]);
  const toast = useCrm((s) => s.showToast);
  const [cases, setCases] = useState([]);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [assist, setAssist] = useState(null);
  const end = useRef(null);

  const [missing, setMissing] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    api.get(`/api/crm/whatsapp/chats/${phone}`)
      .then((d) => {
        if (!live) return;
        setMissing(false);
        useCrm.getState().applyWa({ chat: d.chat });
        useCrm.getState().setWaMessages(phone, d.messages);
        setCases(d.cases);
      })
      .catch((e) => live && (e.status === 404 ? setMissing(true) : setErr(e.message)));
    return () => {
      live = false;
    };
  }, [phone, reload]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
    // Keep the unread counter at 0 while the agent is looking at the chat.
    if (chat?.unread > 0) api.get(`/api/crm/whatsapp/chats/${phone}`).catch(() => {});
  }, [messages?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (name, fn) => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      toast(e.message, 'bad');
    } finally {
      setBusy('');
    }
  };
  const join = () => act('join', async () => {
    await api.post(`/api/crm/whatsapp/chats/${phone}/join`);
    if (missing) setReload((x) => x + 1);
  });
  const send = (e) => {
    e?.preventDefault();
    const t = text.trim();
    if (!t) return;
    act('send', async () => {
      await api.post(`/api/crm/whatsapp/chats/${phone}/messages`, { text: t });
      setText('');
    });
  };
  const release = (returnToBot) => act(returnToBot ? 'bot' : 'close', () => api.post(`/api/crm/whatsapp/chats/${phone}/release`, { returnToBot }));
  const getAssist = () => act('assist', async () => setAssist(await api.get(`/api/crm/whatsapp/chats/${phone}/assist`)));

  if (err) return <div className="card empty" style={{ flex: 1 }}><Ic n="alert" c="l" />{err}</div>;
  if (missing) {
    return (
      <div className="card empty" style={{ flex: 1 }}>
        <Ic n="msg" c="l" />No WhatsApp conversation with +91 {spaced(phone)} yet.
        <span className="xs">Starting a chat pauses the bot for this number. WhatsApp only delivers free text if the customer wrote in the last 24 hours.</span>
        <button className="btn btn-sos" disabled={busy === 'join'} onClick={join}>{busy === 'join' ? <span className="spin" /> : 'Start chat'}</button>
      </div>
    );
  }
  if (!chat || !messages) return <div className="card empty" style={{ flex: 1 }}><span className="spin" /></div>;

  const mine = chat.status === 'active' && String(chat.agent?.id) === String(me?.id);
  const suggestion = assist?.suggestedReply || chat.suggestedReply;
  const summary = assist?.summary || chat.summary;
  const ctx = chat.context || {};

  return (
    <div className="wa-main">
      <div className="card wa-chat">
        <div className="card-h">
          <div className="grow">
            <h2 style={{ margin: 0 }}>{chat.customerName || 'Unknown customer'}</h2>
            <div className="xs muted mono">+91 {spaced(phone)}{chat.agent && ` · with ${chat.agent.name}`}</div>
          </div>
          <ChatBadge s={chat.status} />
        </div>
        <div className="wa-msgs">
          {chat.reason && <div className="note info xs"><Ic n="info" c="xs" />Hand-off reason: {chat.reason}</div>}
          {messages.map((m) =>
            m.sender === 'system' ? (
              <div key={m.id} className="wa-sys">{m.text} · {fTime(m.at)}</div>
            ) : (
              <div key={m.id} className={cx('wa-b', m.sender === 'agent' ? 'out' : 'in')}>
                {m.sender === 'agent' && <div className="xs" style={{ opacity: 0.75 }}>{m.agentName}</div>}
                <div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>
                {m.data?.type === 'location' && m.data.location?.lat != null && (
                  <a className="xs" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${m.data.location.lat},${m.data.location.lng}`}>Open in Maps</a>
                )}
                <div className="xs" style={{ opacity: 0.6, textAlign: 'right' }}>{fTime(m.at)}</div>
              </div>
            ),
          )}
          <div ref={end} />
        </div>
        {chat.status === 'active' && mine ? (
          <form className="wa-compose" onSubmit={send}>
            <textarea className="input" rows={2} placeholder="Reply on WhatsApp…" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && send(e)} />
            <button className="btn btn-primary" disabled={busy === 'send' || !text.trim()}>{busy === 'send' ? <span className="spin" /> : <><Ic n="send" c="s" /> Send</>}</button>
          </form>
        ) : (
          <div className="wa-compose">
            <span className="grow xs muted">
              {chat.status === 'active' ? `${chat.agent?.name} is handling this chat. Joining takes it over.` : chat.status === 'closed' ? 'Closed. Joining reopens the conversation (WhatsApp only delivers free text within 24 h of the customer’s last message).' : 'The customer is waiting. The bot stays silent until the chat is released.'}
            </span>
            <button className="btn btn-sos" disabled={busy === 'join'} onClick={join}>{busy === 'join' ? <span className="spin" /> : 'Join chat'}</button>
          </div>
        )}
      </div>

      <div className="stack wa-side" style={{ '--g': '12px' }}>
        <div className="card p stack">
          <div className="row between"><h2 style={{ margin: 0 }}>AI assist</h2><button className="btn btn-ghost btn-sm" disabled={busy === 'assist'} onClick={getAssist}>{busy === 'assist' ? <span className="spin" /> : <><Ic n="refresh" c="s" /> Refresh</>}</button></div>
          {summary ? <div className="sm" style={{ whiteSpace: 'pre-wrap' }}>{summary}</div> : <span className="xs muted">No summary yet.</span>}
          {suggestion && (
            <div className="stack" style={{ '--g': '6px' }}>
              <span className="xs muted">Suggested reply</span>
              <div className="wa-b out" style={{ maxWidth: '100%' }}>{suggestion}</div>
              {mine && <button className="btn btn-ghost btn-sm" onClick={() => setText(suggestion)}><Ic n="copy" c="s" /> Use this reply</button>}
            </div>
          )}
        </div>
        <div className="card p stack">
          <h2 style={{ margin: 0 }}>Customer</h2>
          <dl className="kv">
            <dt>WhatsApp</dt><dd className="mono">+91 {spaced(phone)}</dd>
            {ctx.customer && <><dt>Registered</dt><dd>{ctx.customer.name} · <span className="mono">{spaced(ctx.customer.phone)}</span></dd></>}
            <dt>Verified</dt><dd>{ctx.verified ? 'Yes' : 'No'}</dd>
            {ctx.vehicle && <><dt>Vehicle</dt><dd>{ctx.vehicle.registration} · {ctx.vehicle.makeModel}<div className="xs muted">{ctx.vehicle.plan} · {ctx.vehicle.policyStatus}</div></dd></>}
            {ctx.draft?.category && <><dt>Issue</dt><dd>{ctx.draft.category}{ctx.draft.summary && <div className="xs muted">{ctx.draft.summary}</div>}</dd></>}
            {ctx.draft?.location && <><dt>Location</dt><dd>{ctx.draft.location.address || `${ctx.draft.location.lat}, ${ctx.draft.location.lng}`}</dd></>}
          </dl>
          {cases.length > 0 && (
            <div className="stack" style={{ '--g': '6px' }}>
              <span className="xs muted">Recent cases</span>
              {cases.map((c) => <Link key={c.id} to={`/cases/${c.id}`} className="row between sm"><span className="mono">{c.id}</span><span className="muted">{c.status}</span></Link>)}
            </div>
          )}
        </div>
        {chat.status === 'active' && (
          <div className="card p stack" style={{ '--g': '8px' }}>
            <button className="btn btn-primary" disabled={!!busy} onClick={() => release(true)}>{busy === 'bot' ? <span className="spin" /> : 'Hand back to bot'}</button>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => release(false)}>{busy === 'close' ? <span className="spin" /> : 'Close chat'}</button>
          </div>
        )}
      </div>
    </div>
  );
}
