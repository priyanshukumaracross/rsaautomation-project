-- Structured claim intimation captured by the AI assistant (chat app / WhatsApp):
-- { channel, summary, language, emergency, answers: [{ q, a }], location: { address, lat, lng, source } }
ALTER TABLE cases ADD COLUMN intake jsonb;
