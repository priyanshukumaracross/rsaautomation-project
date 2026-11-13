/**
 * User actions — the prototype's `A` object, now backed by the API.
 */
import { ISSUES, STAGES, PRICES, priceFor, inr, PLAN_PRODUCT, RSA_BENEFITS, HELP, CUSTOMER_CANCEL_REASONS } from '@rsa/shared';
import { useApp, sel, vName, planOf, usable, renewable } from './store.js';
import { api } from './lib/api.js';
import { Ic, st, helplineSheet, paySheet, vcrfPending, fmtD } from './ui/kit.jsx';
import { DOC_TEXT } from './data/docText.js';
import policy1 from './assets/docs/policy-1.jpg';
import policy2 from './assets/docs/policy-2.jpg';
import vcrf1 from './assets/docs/vcrf-1.jpg';
import vcrf2 from './assets/docs/vcrf-2.jpg';
import vcrf3 from './assets/docs/vcrf-3.jpg';
import vcrf4 from './assets/docs/vcrf-4.jpg';

const S = () => useApp.getState();
export const POLICY_THUMB = policy1;
export const VCRF_THUMB = vcrf1;

/* ---------------- documents ---------------- */
export function openPolicy() {
  S().go('viewer', { title: 'Policy certificate', file: 'Policy_Certificate.pdf', pages: [{ img: policy1, text: DOC_TEXT.policy[0] }, { img: policy2, text: DOC_TEXT.policy[1] }] });
}
export function openVcrf(c) {
  if (c.vcrf.status !== 'ready') return vcrfPending();
  if (c.vcrf.legacyPdf) {
    S().go('viewer', { title: `VCRF · ${c.id}`, file: `VCRF_${c.id}.pdf`, pages: [vcrf1, vcrf2, vcrf3, vcrf4].map((img, i) => ({ img, text: DOC_TEXT.vcrf[i] })) });
  } else S().go('viewer', { title: `VCRF · ${c.id}`, file: `VCRF_${c.id}.pdf`, generated: true, caseId: c.id });
}

/* ---------------- request flow ---------------- */
export function startRequest(preIssue) {
  const s = S();
  const a = sel.active(s);
  if (a) {
    s.openSheet(
      <div className="stack" style={st('--g:12px')}>
        <div className="row" style={st('--g:12px')}><span className="ico" style={st('width:48px;height:48px;border-radius:14px;background:var(--blue-50);color:var(--blue);display:grid;place-items:center')}><Ic n="nav" /></span><div className="h-m grow">You already have a request in progress</div></div>
        <p className="sm muted" style={{ margin: 0 }}>Case <span className="mono">{a.id}</span> · {STAGES[a.stage].t}. We'll take care of it — there's no need to request again.</p>
        <button className="btn btn-primary" onClick={() => S().go('track')}>Track current request</button>
        <button className="btn btn-ghost" onClick={() => helplineSheet("Need help for another vehicle at the same time? Call us and we'll set it up.")}>Need help for another vehicle?</button>
      </div>,
    );
    return;
  }
  if (!s.vehicles.length) return helplineSheet('We can arrange paid roadside assistance for you.');
  s.set({ req: { vehicle: null, issue: preIssue || null, loc: null, drop: null, landmark: '' } });
  const eligible = s.vehicles.filter((v) => usable(s, v));
  if (s.vehicles.length === 1 || (preIssue && eligible.length)) {
    const v = eligible.find((x) => x.id === s.vehicle) || eligible[0] || s.vehicles[0];
    s.setReq({ vehicle: v.id, paid: !usable(s, v), drop: preIssue && ISSUES[preIssue].tow ? 'workshop' : null });
    s.go(preIssue ? 'reqLocation' : 'reqIssue');
  } else s.go('reqVehicle');
}

export function pickVehicle(id) {
  const s = S();
  const v = sel.vehicleById(s, id);
  const p = planOf(s, v);
  if (!usable(s, v)) {
    const from = Math.min(...Object.keys(PRICES).map((k) => priceFor(k, v.kind)).filter(Boolean));
    s.openSheet(
      <div className="stack" style={st('--g:12px')}>
        <div className="h-m">{!p ? `${vName(v)} has no active plan` : p.status === 'expired' ? `${vName(v)}'s plan expired on ${fmtD(p.end)}` : `No plan services left for ${vName(v)}`}</div>
        <p className="sm muted" style={{ margin: 0 }}>You can still get help right now. Choose how you'd like to continue.</p>
        <button className="choice" onClick={() => startPaid(id)}><span className="ico" style={st('background:var(--blue-50);color:var(--blue)')}><Ic n="tow" /></span><div className="grow"><b>Pay for this service only</b><div className="xs muted">From {inr(from)} incl. GST. You'll see the exact price before paying.</div></div></button>
        {renewable(s, p) && <button className="choice" onClick={() => S().go('renew', { plan: p.id, then: 'request' })}><span className="ico" style={st('background:var(--orange-50);color:var(--orange-ink)')}><Ic n="refresh" /></span><div className="grow"><b>Renew plan · {PLAN_PRODUCT.price.total}</b><div className="xs muted">{p.included} RSA services for a year, plus medical assistance and accident cover.</div></div></button>}
        <button className="btn btn-text" onClick={() => helplineSheet()}><Ic n="phone" c="s" /> Call us instead</button>
      </div>,
    );
    return;
  }
  s.setReq({ vehicle: id, paid: false });
  s.go('reqIssue');
}

export function startPaid(vid) {
  const s = S();
  if (sel.active(s)) return startRequest();
  s.set({ req: { vehicle: vid, paid: true, issue: null, loc: null, drop: null, landmark: '' } });
  s.go('reqIssue');
}

export function pickIssue(k) {
  const s = S();
  s.setReq({ issue: k, drop: ISSUES[k].tow ? s.req.drop || 'workshop' : null });
  setTimeout(() => S().go('reqLocation'), 120);
}

export function editStep(step) {
  const map = { vehicle: 'reqVehicle', issue: 'reqIssue', location: 'reqLocation' };
  const target = map[step];
  if (!target) return;
  const s = S();
  const idx = s.stack.map((x) => x.screen).lastIndexOf(target);
  if (idx < 0) return s.go(target);
  s.set({ stack: s.stack.slice(0, idx), screen: target, params: s.stack[idx].params });
}

/** Builds the create-case payload from the draft. */
function payloadFromReq(r) {
  const body = {
    vehicleId: r.vehicle,
    issue: r.issue,
    loc: { line1: r.loc.line1, line2: r.loc.line2 || '', landmark: r.landmark || '', lat: r.loc.lat, lng: r.loc.lng, acc: r.loc.acc, city: r.loc.city, state: r.loc.state },
  };
  if (ISSUES[r.issue].tow) {
    body.drop = r.drop === 'custom' ? { kind: 'custom', line1: r.customDrop } : r.drop === 'workshop' && r.workshop ? { kind: 'custom', line1: r.workshop.line1, line2: r.workshop.line2, lat: r.workshop.lat, lng: r.workshop.lng } : { kind: r.drop || 'workshop' };
  }
  if (r.txn) body.txn = r.txn;
  return body;
}

export async function submitRequest() {
  const s = S();
  const r = s.req;
  if (!r || s.submitting) return;
  const v = sel.vehicleById(s, r.vehicle);
  const amt = r.paid ? priceFor(r.issue, v.kind) : 0;
  if (!s.online) return s.go('reqError', { offline: true });
  if (amt && !r.txn) {
    paySheet({
      amount: amt,
      label: `${ISSUES[r.issue].service} · ${vName(v)}`,
      charge: (method) => api.post('/api/customer/payments', { purpose: 'service', method, issue: r.issue, vehicleId: v.id }),
      onPaid: (res) => {
        S().setReq({ txn: res.txn, method: res.method, amount: res.amount });
        submitRequest();
      },
    });
    return;
  }
  s.set({ submitting: true });
  try {
    const [c] = await Promise.all([api.post('/api/customer/cases', payloadFromReq(S().req)), new Promise((res) => setTimeout(res, 900))]);
    S().upsertCase(c);
    const stillHere = S().screen === 'reqConfirm';
    S().set({ req: null, vehicle: v.id, ...(stillHere ? { stack: [] } : {}) });
    if (stillHere) S().go('created', { id: c.id }, { replace: true });
    else S().showToast(`Assistance requested · ${c.id}`, 'check');
  } catch (e) {
    if (e.code === 'payment_required') {
      S().setReq({ paid: true });
      S().showToast(e.message, 'info');
    } else if (e.code === 'active_case') {
      await S().loadMe().catch(() => {});
      startRequest();
    } else S().go('reqError', { offline: e.code === 'network', message: e.message });
  } finally {
    S().set({ submitting: false });
  }
}

/* ---------------- active case ---------------- */
export function cancelSheet(a) {
  S().openSheet(<CancelSheet a={a} />);
}
function CancelSheet({ a }) {
  const s = S();
  let reason = CUSTOMER_CANCEL_REASONS[0];
  return (
    <div className="stack" style={st('--g:12px')}>
      <div className="h-m">Cancel this request?</div>
      <p className="sm muted" style={{ margin: 0 }}>{a.paid && a.amount ? `Cancelling before your partner arrives gets you a full refund of ${inr(a.amount)} to ${a.method}.` : "Cancelling before your partner arrives doesn't use a service."}</p>
      <div role="radiogroup">
        {CUSTOMER_CANCEL_REASONS.map((r, i) => (
          <label key={r} className="radio"><input type="radio" name="cr" value={r} defaultChecked={i === 0} onChange={() => (reason = r)} />{r}</label>
        ))}
      </div>
      <button className="btn btn-primary" onClick={s.closeSheet}>Keep my request</button>
      <button className="btn btn-danger" onClick={async (e) => {
        e.currentTarget.disabled = true;
        try {
          const c = await api.post(`/api/customer/cases/${a.id}/cancel`, { reason });
          S().upsertCase(c);
          S().closeSheet();
          // The socket may have delivered the cancellation first and the user moved on — only navigate if still here.
          if (S().screen === 'track') S().tab('home');
          S().showToast(a.paid && a.amount ? `Request cancelled. ${inr(a.amount)} will be refunded to ${a.method}.` : 'Request cancelled. No service was used.');
        } catch (err) {
          S().closeSheet();
          S().showToast(err.message, 'alert');
        }
      }}>Cancel request</button>
    </div>
  );
}

export function changeLocSheet(a) {
  const s = S();
  s.openSheet(
    <div className="stack" style={st('--g:12px')}>
      <div className="h-m">Update your location</div>
      <p className="sm muted" style={{ margin: 0 }}>Your partner will be updated straight away. The arrival time may change.</p>
      <button className="opt" onClick={async () => {
        try {
          const pos = await getPosition();
          const g = await api.get(`/api/geo/reverse?lat=${pos.lat}&lng=${pos.lng}`);
          await applyLoc(a, { line1: g.line1, lat: pos.lat, lng: pos.lng });
        } catch (e) {
          S().showToast(e.message || "Couldn't get your location", 'alert');
        }
      }}><span className="ico"><Ic n="locate" /></span><div className="grow"><b>Use my current location</b><div className="xs muted">From your phone's GPS</div></div></button>
      <label className="field"><label htmlFor="nl">Or type a landmark</label><input className="input" id="nl" placeholder="e.g. Petrol pump opposite Sector 43" /></label>
      <button className="btn btn-primary" onClick={() => {
        const t = document.getElementById('nl').value.trim();
        if (t) applyLoc(a, { line1: a.loc.line1, landmark: t, lat: a.loc.lat, lng: a.loc.lng });
      }}>Update location</button>
    </div>,
  );
}
async function applyLoc(a, body) {
  try {
    S().upsertCase(await api.post(`/api/customer/cases/${a.id}/location`, body));
    S().closeSheet();
    S().showToast('Location updated. Your partner has been informed.');
  } catch (e) {
    S().showToast(e.message, 'alert');
  }
}

export function changeDropSheet(a) {
  S().openSheet(<ChangeDrop a={a} />);
}
function ChangeDrop({ a }) {
  const home = S().user?.address;
  const apply = async (body) => {
    try {
      S().upsertCase(await api.post(`/api/customer/cases/${a.id}/drop`, body));
      S().closeSheet();
      S().showToast('Drop location updated. Your partner will confirm.');
    } catch (e) {
      S().showToast(e.message, 'alert');
    }
  };
  return (
    <div className="stack" style={st('--g:12px')}>
      <div className="h-m">Change drop location</div>
      <p className="sm muted" style={{ margin: 0 }}>Your partner will confirm the new destination with you.</p>
      {home && <button className="opt" onClick={() => apply({ line1: home, lat: S().user.home?.lat, lng: S().user.home?.lng })}><span className="ico"><Ic n="home" /></span><div className="grow"><b>Home</b><div className="xs muted">{home}</div></div></button>}
      <form className="stack" style={st('--g:10px')} onSubmit={(e) => { e.preventDefault(); const v = e.currentTarget.elements.cd.value.trim(); if (v) apply({ line1: v }); }}>
        <label className="field"><label htmlFor="cd">Another address</label><textarea className="input" id="cd" name="cd" required placeholder="Workshop or address" /></label>
        <button className="btn btn-primary">Use this drop location</button>
      </form>
    </div>
  );
}

export function msgPartner() {
  S().openSheet(
    <div className="stack" style={st('--g:10px')}>
      <div className="h-m">Send a quick message</div>
      {["I'm next to my vehicle", "I'm waiting at the landmark", "Please call me when you're close", "I've moved to a safer spot nearby"].map((m) => (
        <button key={m} className="li" style={st('border:1px solid var(--line);border-radius:14px')} onClick={() => { S().closeSheet(); S().showToast('Message sent to your partner', 'msg'); }}><Ic n="msg" c="s" /><span className="grow">{m}</span></button>
      ))}
    </div>,
  );
}

export function shareTrip(a) {
  const text = `Track my roadside assistance (case ${a.id}) with Across Assist.`;
  if (navigator.share) {
    navigator.share({ title: 'Across Assist', text }).catch(() => {});
    return;
  }
  copy(text, 'Status copied');
}

export function copy(t, msg = 'Case ID copied') {
  try {
    navigator.clipboard.writeText(t).then(() => S().showToast(msg), () => S().showToast('Case ID: ' + t, 'info'));
  } catch {
    S().showToast('Case ID: ' + t, 'info');
  }
}

export function benefitSheet(k) {
  const b = RSA_BENEFITS.find((x) => x.k === k);
  const issueKey = { tow: 'breakdown', tyre: 'tyre', battery: 'battery', fuel: 'fuel', key: 'key' }[k];
  S().openSheet(
    <div className="stack" style={st('--g:12px')}>
      <span className="ico" style={st('width:56px;height:56px;border-radius:16px;background:var(--blue-50);color:var(--blue);display:grid;place-items:center')}><Ic n={b.ic} /></span>
      <div className="h-m">{b.t}</div>
      <p className="muted" style={{ margin: 0 }}>{b.d}. Included in your plan as listed in your policy certificate.</p>
      {issueKey ? <button className="btn btn-sos" onClick={() => { S().closeSheet(); startRequest(issueKey); }}>REQUEST {b.t.toUpperCase()}</button> : <button className="btn btn-primary" onClick={() => helplineSheet()}>Call {HELP.lines[0]}</button>}
      <button className="btn btn-text" onClick={S().closeSheet}>Close</button>
    </div>,
  );
}

export function logoutSheet() {
  const s = S();
  const a = sel.active(s);
  s.openSheet(
    <div className="stack" style={st('--g:12px')}>
      <div className="h-m">Log out?</div>
      <p className="sm muted" style={{ margin: 0 }}>{a ? "Your assistance request will continue. You'll get SMS updates and can log back in to track it." : "You'll need your mobile number and a one-time code to log back in."}</p>
      <button className="btn btn-danger" onClick={() => S().logout()}>Log out</button>
      <button className="btn btn-text" onClick={s.closeSheet}>Stay logged in</button>
    </div>,
  );
}

/* ---------------- geolocation ---------------- */
const LAST_KEY = 'aa_last_fix';
export function getPosition({ timeout = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(Object.assign(new Error('Location is not available on this device.'), { code: 'unavailable' }));
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() };
        try {
          localStorage.setItem(LAST_KEY, JSON.stringify(fix));
        } catch {}
        resolve(fix);
      },
      (err) => reject(Object.assign(new Error(err.code === 1 ? 'Location access is off' : "We can't get a GPS signal"), { code: err.code === 1 ? 'denied' : 'gps' })),
      { enableHighAccuracy: true, timeout, maximumAge: 15000 },
    );
  });
}
export function lastKnownFix() {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) || 'null');
  } catch {
    return null;
  }
}
