ALTER TABLE orders ADD COLUMN razorpay_order_id TEXT;
ALTER TABLE orders ADD COLUMN razorpay_payment_id TEXT;
ALTER TABLE orders ADD COLUMN payment_status TEXT;
ALTER TABLE orders ADD COLUMN paid_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS orders_razorpay_order_id_idx ON orders(razorpay_order_id);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  event_id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL
);
