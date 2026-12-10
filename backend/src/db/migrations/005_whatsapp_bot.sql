-- WhatsApp bot integration
--   cases.ext_ref    idempotency key of the channel that created the case (bot registration flow id)
--   cases.whatsapp   WhatsApp number that registered the case — status updates go there
--   cases.wa_status  last status pushed to WhatsApp (dedupes notifications across broadcasts)
ALTER TABLE cases ADD COLUMN ext_ref text;
ALTER TABLE cases ADD COLUMN whatsapp text;
ALTER TABLE cases ADD COLUMN wa_status text;
CREATE UNIQUE INDEX cases_ext_ref_idx ON cases(ext_ref) WHERE ext_ref IS NOT NULL;

-- Live-chat hand-offs from the bot (one row per WhatsApp number) and their messages.
CREATE TABLE wa_chats (
  phone            text PRIMARY KEY,
  customer_id      integer REFERENCES customers(id) ON DELETE SET NULL,
  customer_name    text,
  status           text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','active','closed')),
  reason           text,
  priority         boolean NOT NULL DEFAULT false,
  summary          text,
  suggested_reply  text,
  context          jsonb,
  transcript       text,
  agent_id         integer,
  agent_name       text,
  unread           integer NOT NULL DEFAULT 0,
  last_message_at  timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_chats_status_idx ON wa_chats(status, last_message_at DESC);

CREATE TABLE wa_messages (
  id          serial PRIMARY KEY,
  phone       text NOT NULL REFERENCES wa_chats(phone) ON DELETE CASCADE,
  sender      text NOT NULL CHECK (sender IN ('customer','agent','system')),
  text        text NOT NULL DEFAULT '',
  data        jsonb,
  agent_name  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_messages_phone_idx ON wa_messages(phone, id);
