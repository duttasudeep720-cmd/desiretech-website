CREATE TABLE IF NOT EXISTS orders (
  order_reference TEXT PRIMARY KEY,
  idempotency_hash TEXT NOT NULL UNIQUE,
  payload_hash TEXT NOT NULL,
  service TEXT NOT NULL CHECK (service IN ('myntra', 'amazon', 'flipkart', 'meesho')),
  amount_inr INTEGER NOT NULL CHECK (
    (service = 'myntra' AND amount_inr = 5000) OR
    (service IN ('amazon', 'flipkart', 'meesho') AND amount_inr = 3500)
  ),
  full_name TEXT NOT NULL,
  business_name TEXT NOT NULL,
  whatsapp TEXT NOT NULL,
  email TEXT,
  seller_status TEXT,
  store_url TEXT,
  requirements TEXT,
  consent_version TEXT NOT NULL,
  consented_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Awaiting Payment Instructions'
    CHECK (status IN ('Payment Pending', 'Awaiting Payment Instructions', 'Engagement Confirmed', 'Cancelled', 'Paid'))
);

CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders(created_at);
CREATE INDEX IF NOT EXISTS orders_status_created_idx ON orders(status, created_at);

CREATE TABLE IF NOT EXISTS order_rate_limits (
  ip_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 1)
);
