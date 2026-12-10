# Across Assist — Gen AI WhatsApp bot

> **Integrated with the RSA platform.** Set `RSA_API_URL` + `BOT_API_KEY` (and `BOT_URL` + the same key on the API). The API implements the CRM contract below at `/api/bot/*`, pushes case events from the vendor app, receives hand-offs into the CRM's WhatsApp inbox, and sends OTPs with the WhatsApp template. Outbound messages use the Tata Omni format (`TATA_WA_URL`, raw token). See the root README → *WhatsApp bot*.

This bot service sits between Tata Tele WhatsApp and your existing systems (CRM, vendor app, live chat).
It holds no case data of its own: cases are created in your CRM, partners accept them in your vendor app, and agents chat from your live-chat system.

```
Customer WhatsApp ⇄ Tata Tele ⇄ [ this bot ] ⇄ your CRM          (customer lookup, create case, rating)
                                     ⇅  ⇄ your SMS gateway  (OTP to registered number)
                                     ⇅  ⇄ your live chat    (hand-off + agent messages)
                                     ⇅  ← your CRM / vendor app (case status events → WhatsApp)
                                Claude (understanding, knowledge Q&A, agent summary)
```

The AI understands what the customer writes, and code decides what happens next.
Claude extracts the intent, service category and answers from free text in English, Hindi or Hinglish.
A deterministic flow then enforces verification, the active-plan check and the mandatory fields before calling `POST /cases`.
As a result the AI cannot skip OTP, invent a case number, or register an incomplete case.

## Customer flow

1. The customer writes anything, for example *"front tyre burst near Cyber Hub, no spare"*. The bot extracts the category and answers from that message.
2. The bot looks up the WhatsApp number in the CRM. If it isn't the registered number, the bot asks for the registered number and sends an OTP by SMS.
3. The customer picks the vehicle (list message) and the bot checks that the plan is active. An expired plan goes to a live agent.
4. The bot asks only for the mandatory fields that are still missing, using buttons where possible.
5. The customer shares a WhatsApp location pin or types an address.
6. The customer confirms, `POST /cases` runs in the CRM (idempotent), and the bot sends the case number.
7. Your CRM or vendor app sends status events, and the bot relays them on WhatsApp. On completion the bot asks for a rating, which it writes back to the CRM.

At any point the customer can also:
- ask a service question (answered only from `src/knowledge/services.md`; anything off-domain is declined),
- type *track*,
- or ask for an agent.

## Integration contract

**Your CRM** (`src/integrations/crm.js`): change paths and field mapping in that file only.

| Bot calls | Purpose |
|---|---|
| `GET /customers?phone=` → `{ id, name, phone, vehicles[{ registration, makeModel, fuel, policy{ number, plan, status, validTill } }] }` | Identify the customer (404 = not found) |
| `GET /customers/{id}` | Reload the customer |
| `POST /cases` + `Idempotency-Key` → `{ caseId \| id, … }` | Register the case |
| `GET /cases?customerId=&open=true` | Track open cases |
| `PATCH /cases/{caseId}` `{ rating }` | Save the customer's rating |

The `POST /cases` body sent by the bot:
- `channel`, `priority`
- `customer{ id, name, phone, whatsapp }`
- `vehicle{ registration, makeModel, fuel, policyNumber, plan }`
- `service{ code, name, type }`
- `summary`
- `answers{ field: { question, answer } }`
- `location{ lat, lng, address, source }`
- `language`

**Your systems call the bot.** Every call needs the header `x-api-key: INTEGRATION_API_KEY`.

| Endpoint | Caller | Body |
|---|---|---|
| `POST /api/case-events` | CRM / vendor app | `{ caseId, phone, status, dealer?{ name, contact, phone, etaMinutes } }`<br>`status`: `DEALER_ASSIGNED`, `REASSIGNING`, `ON_THE_WAY`, `REACHED`, `COMPLETED` or `DELAYED`<br>`phone` = `customer.whatsapp` from the case |
| `POST /api/agent/join` | Live chat | `{ phone, agentName }` |
| `POST /api/agent/messages` | Live chat | `{ phone, text, agentName }` |
| `POST /api/agent/release` | Live chat | `{ phone, returnToBot }` |
| `GET /api/agent/assist/{phone}` | Live chat | Returns an AI summary and a suggested reply |

**The bot calls your live chat** (`LIVECHAT_WEBHOOK_URL`) with two events:
- `handoff.created`: `{ phone, customer, reason, priority, summary, suggestedReply, transcript, context }`
- `customer.message`: `{ phone, message }`. While the chat is with an agent, the bot stays silent and forwards every customer message as this event.

**SMS gateway** (`SMS_API_URL`): the bot sends `POST { to, text, purpose }` for OTPs. It only does this when the WhatsApp number differs from the registered number.

## Tata Tele (TTBS)

`src/channels/tatatele.js` uses the Meta Cloud API message format (interactive buttons and lists, location request, templates with quick-reply payloads), which most BSPs pass through.

Ask TTBS to:
1. Point the number's inbound webhook to `https://<host>/webhooks/tatatele`.
2. Confirm:
   - the send API URL and auth,
   - the inbound payload format,
   - how webhooks are verified (signature, header or IP allow-list),
   - whether interactive list and location-request messages are supported.

If their format differs, only `toProviderPayload()`, `parseInbound()` and `verifyWebhook()` need to change.

Messages sent more than 24 hours after the customer's last message must be approved templates. Case events usually arrive inside that window. For later ones, send a template from your CRM's template flow.

## Configuration

These files are configuration, not code:
- `src/data/catalogue.js`: service categories, mandatory questions and button options. Align them with your CRM's service codes.
- `src/knowledge/services.md`: the only source the AI may use to answer questions. It is sample content: review it with the ops team.

## Run

```bash
npm install
cp .env.example .env        # fill in values
npm run dev                 # http://localhost:4100/health
npm run test:flow           # end-to-end test against stand-in CRM / SMS / live chat
```

For Claude, run `ant auth login`, or set `ANTHROPIC_API_KEY`. Without credentials the bot falls back to keyword rules.

Before production:
- Move `src/lib/store.js` (sessions) to Redis.
- Run more than one instance only after that move.
