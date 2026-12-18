-- What the voice bots learn from their own calls. A lesson is only a PROPOSAL until someone in the CRM approves it;
-- approved lessons are handed to the agent on the next call ({{learned_scenarios}}).
CREATE TABLE IF NOT EXISTS bot_lessons (
  id           serial PRIMARY KEY,
  agent        text NOT NULL CHECK (agent IN ('customer','vendor')),
  scenario     text NOT NULL,                  -- "Customer's fuel ran out and they don't know the fuel type"
  handling     text NOT NULL,                  -- what the bot should do
  status       text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected')),
  seen_count   integer NOT NULL DEFAULT 1,     -- calls it came up in
  sources      jsonb NOT NULL DEFAULT '[]',    -- interactions.ext_id of those calls (latest 20)
  reviewed_by  text,
  reviewed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bot_lessons_status_idx ON bot_lessons(agent, status, seen_count DESC);
