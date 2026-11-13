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
apps/crm          CRM (React + react-router)
design/           the original prototypes (reference)
scripts/          smoke test, LAN URLs, tunnel
```

---

## Deploy

### 1 · Database — Neon
Create a project and copy the **pooled** connection string. The API migrates on boot. It seeds demo data only if the database is empty (`AUTO_SEED=false` to disable).

### 2 · API — Render
*New → Blueprint* → select this repo (`render.yaml`). Set:
- `DATABASE_URL`: Neon pooled URL
- `CORS_ORIGINS`: the three Vercel URLs, comma-separated
- `JWT_SECRET`: generated automatically

Use a paid instance. Free instances sleep, which pauses SLA timers and live tracking.

### 3 · Frontends — Vercel (three projects, same repo)
For each of `apps/customer`, `apps/vendor` and `apps/crm`: *Add New → Project*, set **Root Directory** to the app folder, and keep "Include files outside the root directory" on (the default). Add the env var `VITE_API_URL=https://<your-render-service>.onrender.com`. Each `vercel.json` already contains the monorepo install/build commands and the SPA rewrites.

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
