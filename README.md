# RSA Claim Automation

Automated roadside-assistance case handling for Across Assist: from the customer's request,
through automatic partner assignment, dispatch, live tracking and VCRF, to completion and drop.

| App | What it is | Local URL |
|---|---|---|
| **Customer PWA** (`apps/customer`) | Request help, pay or use a plan, track the partner live, view VCRF/policy | https://localhost:5173 |
| **Vendor PWA** (`apps/vendor`) | Partner app: accept within 5 min, dispatch within 10 min, live GPS, swipe status, VCRF with photos and signatures, English/हिंदी | https://localhost:5174 |
| **CRM** (`apps/crm`) | Control tower: live map, partner search queue, live event feed, case audit trail, manual assignment, call-centre case creation, **policy issuance and service-cap adjustment**, partner roster | https://localhost:5175 |
| **API** (`backend`) | Express + Socket.IO + Postgres; runs the dispatch engine | http://localhost:4000 |

The two PWAs are faithful ports of the design prototypes in `design/`. Their stylesheets are taken verbatim from the prototypes.

---

## Run it locally

Prerequisite: Node 20.11+ (tested on Node 24).

```bash
npm install
cp backend/.env.example backend/.env     # then put your Neon DATABASE_URL in backend/.env
npm run dev                               # API + all three apps
npm run urls                              # prints the HTTPS links for your phone
```

- **No database URL?** Leave `DATABASE_URL` empty and the API runs an embedded Postgres (PGlite) in `backend/.data/`. This needs zero setup.
- On first start the API migrates the database and seeds demo data if it's empty.
- `npm run db:reset` drops all tables, re-migrates and re-seeds. Use it to start the demo over.
- `npm test` runs the domain tests. `npm run test:sla` checks the 30 s / 1 min timers and the not-moving watchdog against the running API (~5 min, real timers). With `npm run dev` running, `npm run smoke` drives a full case through the API.

### Testing on your phone (HTTPS)

1. Put the phone on the same Wi-Fi as the laptop and run `npm run urls`.
2. Open `https://<laptop-LAN-IP>:5173` (customer) or `:5174` (vendor).
3. The dev certificate is self-signed, so accept the warning once ("Advanced → Proceed"). GPS, camera, sockets and live tracking then all work.
4. To **install** the PWAs to the home screen, the certificate must be trusted. Run `npm run tunnel` to get public `https://….trycloudflare.com` links. Note that anyone with those links can reach your dev servers while the tunnel runs.

Each app proxies `/api` and `/socket.io` to the API, so a phone only needs to reach the app's port.

### Demo logins

| Who | Login |
|---|---|
| Customer (plan holder, 2 vehicles) | mobile `9999999999`; in dev OTP mode any 6 digits work (`000000` = wrong code, `111111` = expired) |
| Other customers | `9876543210`, `9123456780`, `9811166320` |
| Partner: Shree Balaji Towing (Gurugram) | `VND-1042` / `Balaji@123` |
| Partner: Gurugram Highway Recovery | `VND-1107` / `Highway@123` |
| Partner: QuickFix Roadside (Noida) | `VND-2087` / `Quick@123` |
| Partner: Delhi Quick Assist | `VND-1215` / `Delhi@123` |
| Partner: inactive account (shows the error) | `VND-3001` / `Star@123` |
| CRM admin / agent | `admin@acrossassist.com` / `Admin@123` · `agent@acrossassist.com` / `Agent@123` |

**Trying the full journey on one desk:** log in as a partner and keep them **online**. Then request help as the customer. Within seconds the engine offers the case to the nearest online partner. To watch the vehicle move without driving, go to Vendor → Profile → *Live location* → **Simulate the drive** (1×/5×/20×).

---

## How the automation works

```
Customer request (app or CRM call centre)
  └─ plan check: covered → uses 1 service · not covered → pay-per-use payment required
      └─ Dispatch engine: nearest ONLINE partner that offers the service AND has a suitable fleet
          ├─ OFFER  ── 30 s to accept ───┬─ accepted → 1 min to dispatch ──┬─ dispatched → live GPS
          │                              │                                 ├─ timeout/release → reassign
          │                              │                                 └─ vehicle not moving: alarm at 60 s, reassign at 120 s
          └─ reject / timeout ───────────┴─ next nearest partner
             no eligible partner → CRM "needs attention" queue, retried every 30 s
Dispatched → On the way → Reached (geofenced, overrides are flagged) → [tow: To drop → At drop] → Completed
VCRF unlocks at "Reached"; it is generated from the partner's checklist, photos and signatures and shared with the customer.
```

- **Timings** (env, defaults): `ACCEPT_SLA_SEC=30`, `DISPATCH_SLA_SEC=60`, `NOT_MOVING_WARN_SEC=60`, `NOT_MOVING_REASSIGN_SEC=120`, `MOVE_THRESHOLD_M=150`. The partner app reads them from the API, so every timer, ring and warning follows the server.
- **Vehicle-not-moving watchdog:** after dispatch, the first GPS fix is the origin. Once the vehicle is `MOVE_THRESHOLD_M` from it, it counts as moving and the trip switches to "On the way" automatically. If it hasn't moved by `NOT_MOVING_WARN_SEC`, the partner's phone alarms (sound, vibration, banner, repeating every 15 s); by `NOT_MOVING_REASSIGN_SEC`, the case goes to the next partner. No GPS at all also counts as not moving.
- **Street navigation:** distances, ETAs and the route lines on all maps come from an OSRM street router (`OSRM_URL`). ETAs are multiplied by `ROUTE_TRAFFIC_FACTOR` for city traffic. Partners are ranked by road distance, and the route is recomputed when the driver leaves it. If the router is down, the app falls back to straight-line estimates. The "reached" geofence deliberately stays straight-line (300 m from the pin).
- SLA deadlines live in the database and are enforced by a sweeper with row locks. They survive restarts and are safe to run on several API instances.
- Every state change is one transaction. Realtime pushes go out only **after commit** (`services/outbox.js`), so apps never see rolled-back state.
- Each audience gets its own view of a case (`services/serializers.js`). Partners see the customer's number only after accepting. Customers never see partner internals.
- Partners whose app is closed and who miss an offer are automatically set offline, so cases don't keep timing out on them.

### WhatsApp OTP (Tata)
The customer login code is sent with the approved WhatsApp template (`WA_OTP_TEMPLATE`, default `otprsa 191026`). It's a random 6-digit code, stored only as a hash, valid for 5 minutes, with 3 attempts and a limit of 5 codes per 10 minutes.
1. In `backend/.env`, set `TATA_WA_URL` (Tata's send-message endpoint), `TATA_WA_API_KEY`, `TATA_WA_AUTH` (how Tata expects the key) and `TATA_WA_FROM` (your WhatsApp Business number, if required).
2. Run `npm run wa:test -- 98XXXXXXXX --dry` to see the exact request, then without `--dry` to send a real message.
3. If Tata's body format differs from the WhatsApp Cloud API format, set `TATA_WA_BODY` to their JSON with `{{to}} {{code}} {{template}} {{lang}} {{from}}` placeholders. No code changes are needed.
4. Set `OTP_MODE=whatsapp` and restart. The app then says "Sent on WhatsApp" and the test-mode hint disappears.

**Who gets which login.** With `OTP_MODE=whatsapp`, every customer, including every policy holder you issue in the CRM, must enter the 6-digit code sent to their WhatsApp. Only the numbers in `DEMO_OTP_MOBILES` (default: the four seeded demo accounts) keep the test login, where no message is sent and any 6 digits work. Each code records how it was delivered, so the test shortcut can never unlock a real customer's code. Leave `DEMO_OTP_MOBILES` empty in production.

## Repository layout

```
packages/shared   domain model (statuses, SLA, services, VCRF), API/socket client, Leaflet map, icons, Vite config
backend/src
  db/             pg (Neon) / PGlite adapter, SQL migrations, seed
  services/       caseService (lifecycle), dispatchEngine, trackingService, planService, payment/otp/sms/geo
  routes/         auth, customer, vendor, crm
  realtime/       Socket.IO auth + rooms
apps/customer     Customer PWA (React + Vite + vite-plugin-pwa)
apps/vendor       Vendor PWA (+ Hindi translation engine from the prototype)
apps/crm          CRM (React + react-router) — incl. the live-chat inbox
apps/chat         In-house AI chat app (WhatsApp-style PWA) — claim intimation with the AI assistant
whatsapp-bot/     WhatsApp bot (Express + Claude): Tata Omni webhook → conversation → cases in the API
design/           the original prototypes (reference)
scripts/          smoke test, LAN URLs, tunnel
```

---

## AI chat app (claim intimation)

`apps/chat` is our own WhatsApp-style messenger. It runs the same AI assistant engine as `whatsapp-bot/`, over a `web` channel, with no WhatsApp involved.

1. **Customer.** The customer logs in with mobile + OTP and chats with "Saathi · AI" (quick replies, lists, location sharing). The assistant asks the mandatory questions and creates the case (`source = chat`). A live **journey banner** at the top of the chat shows stage, timeline, partner and a call button, and updates in real time.
2. **CRM.** The case shows a **Claim intimation** card: AI summary, category, shared location, Q&A, and the full conversation on demand.
3. **Vendor.** Offers and the job screen show **Customer's report (AI assistant)**: emergency flag, summary and answers.

Flow: chat app → `POST /api/chat/messages` → bot `/api/web/inbound`. The bot replies to `POST /api/bot/outbound`, and the API pushes them to the customer's socket (`chat:message`). Case status updates go back into the chat the same way.

```bash
npm run dev:bot     # bot (needs RSA_API_URL + BOT_API_KEY; ANTHROPIC_API_KEY for Claude, else keyword rules)
npm run dev:chat    # chat app on :5176
```

---

## WhatsApp bot

`whatsapp-bot/` is the customer-facing WhatsApp assistant. It works with all three apps:

| | What happens |
|---|---|
| **Customer** | Writes on WhatsApp (English / Hindi / Hinglish). The bot identifies them by number (or by registered number + OTP sent with the WhatsApp OTP template), checks the plan, asks the mandatory questions, takes the live location, and creates the case through `POST /api/bot/cases`. The case also appears in the customer app. The customer app's "Talk to Across Assist" sheet has a **Chat on WhatsApp** option (`VITE_WHATSAPP_NUMBER`). |
| **Vendor** | Offers show "Booked on WhatsApp". Every vendor-app step (accept, en route, reached, completed) and every reassignment is pushed to the customer on WhatsApp automatically. The push runs from the case broadcast and is deduplicated in `cases.wa_status`. Completion sends a rating list, and the rating is saved on the case. |
| **CRM** | Cases show "via WhatsApp" and link to the chat. **WhatsApp** in the sidebar is a live inbox: hand-offs from the bot (customer asks for an agent, expired plan, failed OTP…) arrive in real time with an AI summary and suggested reply. Agents join, reply, and hand the chat back to the bot or close it. |

Run it locally:
```bash
# backend/.env:       BOT_URL=http://localhost:4100   BOT_API_KEY=<secret>
# whatsapp-bot/.env:  RSA_API_URL=http://localhost:4000   BOT_API_KEY=<same secret>   (see whatsapp-bot/.env.example)
npm run dev:bot           # bot on :4100 (dry run unless TATA_WA_URL is set)
npm run test:bot          # bot conversation tests (stand-in CRM)
npm run test:bot-e2e      # real API + real bot + vendor + CRM inbox, in-memory DB, nothing sent
```
Tata Omni inbound webhook: `https://<bot>/webhooks/tatatele?secret=<TATA_WEBHOOK_SECRET>`. The bot refuses unsigned webhooks in production, because it trusts the sender's number.

Free-text WhatsApp messages only reach customers who wrote to the bot in the last 24 h. Status updates therefore go only to WhatsApp-booked cases by default (`BOT_NOTIFY_ALL_CASES=true` widens that; use approved templates for reliability).

---

## Automation journey (voice + chat bots, CRM as the brain)

Built from *RSA Assistance Automation Journey — Detailed Build Summary* and its flowchart. Every bot is stateless:
it reads the case from the CRM and writes every answer, location, transcript and event back.

| Stage | Where it lives |
|---|---|
| 1 · Caller identified, repeat caller re-entry | `POST /api/voice/elevenlabs/init` (first message already states the open case) · `GET /api/bot/context` · chat greeting |
| 2 · Policy verification (2 failures → human) | voice tool `verify_policy` · chat OTP flow |
| 3 · WhatsApp location link + read-back, landmark fallback | `/l/:token` page · tools `send_location_request` / `check_location` / `confirm_location` / `locate_landmark` · a WhatsApp pin answers the link too |
| 4 · Safety + questionnaire | `flag_safety` (Priority: Safety, human alerted **in parallel**) · catalogue questions |
| 5 · Case + promised ETA | `promiseEta`: system ETA + 10 min (on-spot) / 15 min (towing) buffer, said on the call / chat |
| 6 · Vendor offer (app push + optional voice call) | dispatch engine · `vendor_decision` tool (`ELEVENLABS_VENDOR_AGENT_ID`) |
| 7 · Proactive update | WhatsApp: partner, vehicle no., one ETA, live tracking link `/t/:token` |
| 8 · ETA monitoring | breach #1 → reassignment + apology + new ETA (a partner driving ≤10 min away is kept); breach #2 or 2nd reassignment → human |
| 9 · Arrival confirmed with the customer | WhatsApp yes/no — "no" pings the partner and escalates |
| 10 · Closure confirmed | WhatsApp yes/no before the rating — "no" escalates |
| 11 · CSAT 1–5 + one open question | rating ≤ `CSAT_FOLLOWUP_MAX` opens a follow-up task |

**Human takeover.** `escalate()` sets owner = human, opens a task in the CRM **Human queue** (SLA timer), and writes the
AI summary card (customer, incident, timeline, mood trend, why escalated, next action — Claude via the bot when
`ANTHROPIC_API_KEY` is set, rules otherwise). The bot stops outbound actions on that case but keeps logging; resolving a
task with "hand back to the bot" (or releasing the live chat to the bot) re-arms the ETA rule.

**Events** (`EVENT_WEBHOOK_URLS`, HMAC `x-rsa-signature`): `case.created`, `case.state_changed`, `location.received`,
`location.confirmed`, `vendor.offered/accepted/declined/arrived`, `eta.breached`, `case.reassigned`, `case.escalated`,
`case.closed`, `interaction.started/ended`, `call.dropped`.

**Voice (ElevenLabs), online only.** Customers tap 📞 in the chat app (`POST /api/chat/voice-call`, with the
phone's GPS so the agent only reads the address back); partners tap **Answer by voice** on an offer in the Vendor
App (`POST /api/vendor/cases/:id/voice-call`). The API returns a short-lived WebRTC token for the private agent plus
the call's dynamic variables, including a signed `session_key` that every server tool is bound to — the browser
can't pose as another customer. Escalation hands the customer to a person in the same chat; a dropped call gets a
"tap 📞 to talk again" message there. Persona prompt and vendor prompt in `backend/voice/`;
`node backend/scripts/elevenlabs-setup.mjs` prints (or with `--apply` creates) the tools and both agents
(`VOICE_MODE=phone` for telephony later). Post-call webhook → transcript on the case timeline, drop detection. KPIs (call drop, containment, on-time vs promise,
verification / location times, CSAT, "bot detected") are on the Human queue page.

Tests: `npm test` (backend, incl. `test/journey.test.js`), `npm run test:bot`, `DATABASE_URL= PGLITE_DIR=memory:// npm run test:bot-e2e`.

## Deploy

### 1 · Database — Neon
Create a project and copy the **pooled** connection string. The API migrates on boot. It seeds demo data only if the database is empty (`AUTO_SEED=false` to disable).

### 2 · API — Render
*New → Blueprint* → select this repo (`render.yaml`). Set:
- `DATABASE_URL`: Neon pooled URL
- `CORS_ORIGINS`: the four Vercel URLs (customer, vendor, CRM, chat), comma-separated
- `JWT_SECRET`: generated automatically

Use a paid instance. Free instances sleep, which pauses SLA timers and live tracking.

The blueprint also creates **rsa-whatsapp-bot** (with a 1 GB disk for conversation state). Set:
- on the bot: `RSA_API_URL` (the API URL), `BOT_API_KEY`, `TATA_WA_API_KEY`, `TATA_WEBHOOK_SECRET`, and optionally `ANTHROPIC_API_KEY`
- on the API: `BOT_URL` (the bot URL) and the same `BOT_API_KEY`

Then register `https://<bot>/webhooks/tatatele?secret=<TATA_WEBHOOK_SECRET>` as the inbound webhook in Tata Omni.

### 3 · Frontends — Vercel (four projects, same repo)
For each of `apps/customer`, `apps/vendor`, `apps/crm` and `apps/chat`: *Add New → Project*, set **Root Directory** to the app folder, and keep "Include files outside the root directory" on (the default). Add the env var `VITE_API_URL=https://<your-render-service>.onrender.com`. Each `vercel.json` already contains the monorepo install/build commands and the SPA rewrites. The chat app also takes `VITE_CUSTOMER_APP_URL`, which powers the "track" link in the journey banner.

---

## Stubbed for now, and what's needed to go live

| Area | Today | To go live |
|---|---|---|
| Customer OTP | `OTP_MODE=dev`: any code works (the API warns at startup in production) | **WhatsApp via Tata is built** (`services/whatsappService.js`). Fill in the `TATA_WA_*` settings in `backend/.env`, check with `npm run wa:test -- <mobile>`, then set `OTP_MODE=whatsapp` |
| Payments | Mock gateway: records a transaction, refunds on cancellation | Razorpay/PayU in `services/paymentService.js` (same return shape) |
| SMS/WhatsApp updates | Logged | Provider in `services/smsService.js` |
| Maps & routing | OpenStreetMap tiles, Nominatim geocoding, public OSRM demo router | Fine for a pilot. For production volume, self-host OSRM (`OSRM_URL`) or use a paid router, set `VITE_MAP_TILE_URL`, and switch the geocoder |
| VCRF photos | Stored in Postgres (`media` table) | Move to object storage (S3/R2) when volumes grow |
| Background alerts | Sounds and vibration while the partner app is open | Web Push (VAPID) for locked-screen alerts |

**Stack note:** you asked for "React Native + Vite". React Native doesn't run on Vite or produce PWAs, so the PWAs are **React + Vite**. All domain logic and the API client live in `packages/shared` as plain JS, so native React Native apps can reuse them later.
