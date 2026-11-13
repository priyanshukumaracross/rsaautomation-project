-- Payments (mock gateway today; swap provider in services/paymentService.js)
CREATE TABLE payments (
  id           serial PRIMARY KEY,
  txn          text NOT NULL UNIQUE,
  customer_id  integer NOT NULL REFERENCES customers(id),
  amount       integer NOT NULL,            -- rupees
  purpose      text NOT NULL CHECK (purpose IN ('service','renewal')),
  method       text NOT NULL,
  status       text NOT NULL DEFAULT 'success' CHECK (status IN ('success','failed','refunded')),
  ref_id       text,                        -- case id or plan id once consumed
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_customer_idx ON payments(customer_id, created_at DESC);
