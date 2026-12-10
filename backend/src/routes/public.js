/**
 * Public, token-protected pages the bots send to customers (no login):
 *   GET  /l/:token                      "Share my location" — one tap, browser GPS → the CRM (Stage 3)
 *   POST /api/public/location/:token    { lat, lng, accuracy }
 *   GET  /t/:token                      live tracking (partner, vehicle no., ETA) — sent on WhatsApp (Stage 7)
 *   GET  /api/public/track/:token       its JSON
 * Pages are self-contained (inline CSS/JS under a per-response CSP nonce), so they work from any link.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { loadCase } from '../services/broadcast.js';
import * as journey from '../services/journeyService.js';
import { notFound } from '../lib/errors.js';

const r = Router();

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

function page(res, { title, body, script }) {
  const nonce = crypto.randomBytes(12).toString('base64');
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f6f8;color:#14212b}
.wrap{max-width:440px;margin:0 auto;padding:24px 18px}.card{background:#fff;border-radius:16px;padding:20px;box-shadow:0 2px 10px rgba(0,0,0,.06);margin-bottom:14px}
h1{font-size:20px;margin:0 0 6px}.muted{color:#5b6b78;font-size:14px}.big{font-size:28px;font-weight:700}
button{width:100%;padding:16px;border:0;border-radius:12px;background:#0b7a55;color:#fff;font-size:17px;font-weight:600;margin-top:14px}
button:disabled{opacity:.6}.ok{color:#0b7a55}.err{color:#b42318}.row{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid #eef1f3}
.row:first-child{border-top:0}a.btn{display:block;text-align:center;padding:14px;border-radius:12px;background:#eef6f2;color:#0b7a55;font-weight:600;text-decoration:none;margin-top:10px}
.brand{font-weight:700;color:#0b7a55;margin-bottom:14px}
</style></head><body><div class="wrap"><div class="brand">Across Assist</div>${body}</div>
<script nonce="${nonce}">${script}</script></body></html>`);
}

/* ---------------- Share location ---------------- */
r.get('/l/:token', async (req, res) => {
  const lr = await journey.getLocationRequest(req.params.token);
  if (!lr || lr.status === 'expired') {
    return page(res, { title: 'Link expired', body: `<div class="card"><h1>This link has expired</h1><p class="muted">Please reply on WhatsApp or tell the agent on the call — we'll send a new one.</p></div>`, script: '' });
  }
  page(res, {
    title: 'Share your location',
    body: `<div class="card"><h1>Share your location</h1>
<p class="muted">Tap the button and allow location access. We'll send help to exactly where you are.</p>
<p class="muted" lang="hi">बटन दबाएँ और लोकेशन की अनुमति दें।</p>
<button id="go">📍 Share my location</button><p id="msg" class="muted"></p></div>`,
    script: `
const btn=document.getElementById('go'),msg=document.getElementById('msg');
const say=(t,c)=>{msg.textContent=t;msg.className=c||'muted'};
btn.onclick=()=>{
  if(!navigator.geolocation){say('Location is not available on this phone. Please tell us a nearby landmark.','err');return}
  btn.disabled=true;say('Finding you…');
  navigator.geolocation.getCurrentPosition(async p=>{
    try{
      const r=await fetch('/api/public/location/${esc(req.params.token)}',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy})});
      const d=await r.json();
      if(!r.ok)throw new Error(d.error&&d.error.message||'Could not send');
      btn.style.display='none';say('✅ Thank you! We have your location: '+(d.address||'received')+'. You can go back to the call or chat.','ok');
    }catch(e){btn.disabled=false;say(e.message,'err')}
  },e=>{btn.disabled=false;say(e.code===1?'Location permission was denied. Please allow it, or tell us a nearby landmark.':'Could not get your location. Please try again or tell us a landmark.','err')},{enableHighAccuracy:true,timeout:15000,maximumAge:0});
};`,
  });
});

r.post('/api/public/location/:token', async (req, res) => {
  const b = req.body || {};
  const out = await journey.receiveLocation(req.params.token, { lat: Number(b.lat), lng: Number(b.lng), accuracy: Number.isFinite(Number(b.accuracy)) ? Number(b.accuracy) : null });
  res.json({ ok: true, address: out.address });
});

/* ---------------- Live tracking ---------------- */
async function trackView(token) {
  const id = journey.caseIdFromTrackToken(token);
  const c = id ? await loadCase(id) : null;
  if (!c) throw notFound('This tracking link is not valid.');
  const s = journey.caseState(c);
  const moving = ['dispatched', 'enroute', 'todrop'].includes(c.status) && c.partner_loc;
  return {
    caseId: s.caseId, state: s.state, label: s.stateLabel.en, service: s.service, vehicle: s.vehicle.registration,
    partner: s.partner, etaMinutes: ['completed', 'cancelled', 'reached', 'atdrop'].includes(c.status) ? null : s.etaMinutes,
    location: s.location, closed: ['completed', 'cancelled'].includes(c.status),
    partnerLoc: moving ? { lat: c.partner_loc.lat, lng: c.partner_loc.lng, at: c.partner_loc.at } : null,
  };
}

r.get('/api/public/track/:token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await trackView(req.params.token));
});

r.get('/t/:token', async (req, res) => {
  let v;
  try {
    v = await trackView(req.params.token);
  } catch {
    return page(res, { title: 'Tracking', body: `<div class="card"><h1>Link not valid</h1><p class="muted">Please check the link in your WhatsApp message.</p></div>`, script: '' });
  }
  page(res, {
    title: `Tracking ${v.caseId}`,
    body: `<div class="card"><div class="muted">Request ${esc(v.caseId)} · ${esc(v.service)} · ${esc(v.vehicle)}</div>
<h1 id="label">${esc(v.label)}</h1><div class="big" id="eta"></div></div>
<div class="card" id="pcard"><div class="row"><span class="muted">Partner</span><b id="pname">—</b></div>
<div class="row"><span class="muted">Driver</span><b id="pdriver">—</b></div><div class="row"><span class="muted">Vehicle no.</span><b id="pveh">—</b></div>
<a class="btn" id="call" href="#">📞 Call partner</a><a class="btn" id="map" href="#" target="_blank" rel="noopener">🗺️ See partner on the map</a></div>
<p class="muted">Updates every 15 seconds.</p>`,
    script: `
const $=id=>document.getElementById(id);
async function load(){
  try{
    const r=await fetch('/api/public/track/${esc(req.params.token)}');const d=await r.json();if(!r.ok)return;
    $('label').textContent=d.label.charAt(0).toUpperCase()+d.label.slice(1);
    $('eta').textContent=d.closed?'':(d.etaMinutes!=null?'~'+d.etaMinutes+' min':'');
    const p=d.partner;$('pcard').style.display=p?'':'none';
    if(p){$('pname').textContent=p.name||'—';$('pdriver').textContent=p.driver||'—';$('pveh').textContent=p.vehicleNo||'—';
      $('call').style.display=p.phone?'':'none';if(p.phone)$('call').href='tel:'+p.phone;}
    $('map').style.display=d.partnerLoc?'':'none';
    if(d.partnerLoc)$('map').href='https://www.google.com/maps/search/?api=1&query='+d.partnerLoc.lat+','+d.partnerLoc.lng;
    if(d.closed)clearInterval(t);
  }catch(e){}
}
const t=setInterval(load,15000);load();`,
  });
});

export default r;
