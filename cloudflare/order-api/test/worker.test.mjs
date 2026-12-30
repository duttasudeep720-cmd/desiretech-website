
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.mjs";

const ORIGIN = "https://desire2tech.in";
const ID_KEY = "d22b54c1-3e3a-4f85-8701-4bf2b8e907c8";
const originalFetch = globalThis.fetch;

class FakeD1 {
  orders = new Map();
  rateCounts = new Map();
  deleteStatements = [];
  webhookEvents = new Set();

  async batch(statements) {
    const ordersSnapshot = structuredClone([...this.orders.entries()]);
    const rateSnapshot = new Map(this.rateCounts);
    const eventsSnapshot = new Set(this.webhookEvents);
    const deletesSnapshot = structuredClone(this.deleteStatements);

    try {
      const results = [];

      for (const statement of statements) {
        results.push(await statement.run());
      }

      return results;
    } catch (error) {
      this.orders = new Map(ordersSnapshot);
      this.rateCounts = rateSnapshot;
      this.webhookEvents = eventsSnapshot;
      this.deleteStatements = deletesSnapshot;
      throw error;
    }
  }

  prepare(sql) {
    const normalizedSql = sql.replace(/\s+/g, " ").trim().toUpperCase();

    const run = async (values = []) => {
      let changes = 0;

      if (normalizedSql.includes("INSERT INTO ORDERS")) {
        const [
          order_reference,
          idempotency_hash,
          payload_hash,
          service,
          amount_inr,
          full_name,
          business_name,
          whatsapp,
          email,
          seller_status,
          store_url,
          requirements,
          consent_version,
          consented_at,
          created_at
        ] = values;

        if (!this.orders.has(order_reference)) {
          this.orders.set(order_reference, {
            order_reference,
            idempotency_hash,
            payload_hash,
            service,
            amount_inr,
            full_name,
            business_name,
            whatsapp,
            email,
            seller_status,
            store_url,
            requirements,
            consent_version,
            consented_at,
            created_at,
            status: "Awaiting Payment Instructions"
          });

          changes = 1;
        }
      } else if (
        normalizedSql.includes("UPDATE ORDERS SET RAZORPAY_ORDER_ID")
      ) {
        const [id, ref] = values;
        const row = this.orders.get(ref);

        if (
          row &&
          row.status !== "Paid" &&
          !row.razorpay_order_id
        ) {
          row.razorpay_order_id = id;
          row.status = "Payment Pending";
          changes = 1;
        }
      } else if (
        normalizedSql.includes("UPDATE ORDERS SET STATUS = 'PAID'")
      ) {
        const [
          paymentId,
          paidAt,
          ref,
          razorpayOrderId,
          allowedPaymentId
        ] = values;

        const row = this.orders.get(ref);

        if (
          row &&
          row.razorpay_order_id === razorpayOrderId &&
          row.status !== "Paid" &&
          (
            row.razorpay_payment_id == null ||
            row.razorpay_payment_id === allowedPaymentId
          )
        ) {
          row.status = "Paid";
          row.razorpay_payment_id = paymentId;
          row.payment_status = "captured";
          row.paid_at = paidAt;
          changes = 1;
        }
      } else if (
        normalizedSql.includes(
          "INSERT OR IGNORE INTO PAYMENT_WEBHOOK_EVENTS"
        )
      ) {
        const [
          eventId,
          receivedAt,
          orderReference,
          razorpayOrderId,
          paymentId
        ] = values;

        const row = this.orders.get(orderReference);
        const conditionalInsert = normalizedSql.includes("SELECT");

        const orderMatches = !conditionalInsert || (
          row &&
          row.razorpay_order_id === razorpayOrderId &&
          row.status === "Paid" &&
          row.razorpay_payment_id === paymentId
        );

        if (
          eventId &&
          orderMatches &&
          !this.webhookEvents.has(eventId)
        ) {
          this.webhookEvents.add(eventId);
          changes = 1;
        }
      } else if (normalizedSql.includes("DELETE FROM")) {
        this.deleteStatements.push({ sql, values });
      }

      return {
        success: true,
        meta: { changes }
      };
    };

    return {
      run: async () => {
        if (normalizedSql.includes("DELETE FROM")) {
          this.deleteStatements.push({ sql, values: [] });
        }

        return {
          success: true,
          meta: { changes: 0 }
        };
      },

      bind: (...values) => ({
        first: async () => {
          if (normalizedSql.includes("INSERT INTO ORDER_RATE_LIMITS")) {
            const [hash] = values;
            const count = (this.rateCounts.get(hash) || 0) + 1;
            this.rateCounts.set(hash, count);
            return { request_count: count };
          }

          if (normalizedSql.includes("FROM PAYMENT_WEBHOOK_EVENTS")) {
            const [eventId] = values;

            return this.webhookEvents.has(eventId)
              ? { event_id: eventId }
              : null;
          }

          if (normalizedSql.includes("FROM ORDERS WHERE IDEMPOTENCY_HASH")) {
            const [hash] = values;

            return [...this.orders.values()].find(
              (row) => row.idempotency_hash === hash
            ) || null;
          }

          if (normalizedSql.includes("FROM ORDERS WHERE ORDER_REFERENCE")) {
            const [ref, razorpayOrderId] = values;
            const row = this.orders.get(ref);

            if (!row) return null;

            if (
              normalizedSql.includes("AND RAZORPAY_ORDER_ID = ?") &&
              row.razorpay_order_id !== razorpayOrderId
            ) {
              return null;
            }

            return row;
          }

          if (normalizedSql.includes("FROM ORDERS WHERE RAZORPAY_ORDER_ID")) {
            const [id] = values;

            return [...this.orders.values()].find(
              (row) => row.razorpay_order_id === id
            ) || null;
          }

          return null;
        },

        run: async () => run(values)
      })
    };
  }
}

function env(db = new FakeD1(), extra = {}) {
  return {
    ORDERS_DB: db,
    DATA_RETENTION_DAYS: "365",
    ORDER_HASH_SECRET: "test-secret-0123456789-abcdefghijklmnopqrstuvwxyz",
    ALLOWED_ORIGINS: ORIGIN,
    RAZORPAY_MODE: "test",
    RAZORPAY_KEY_ID: "rzp_test_demo",
    RAZORPAY_KEY_SECRET: "test-key-secret-123456",
    RAZORPAY_WEBHOOK_SECRET: "test-webhook-secret-123456",
    ...extra
  };
}

function payload(overrides = {}) {
  return {
    service: "amazon",
    displayedAmount: 3500,
    customer: {
      fullName: "A Person",
      businessName: "A Brand",
      whatsapp: "+919876543210",
      email: null,
      sellerStatus: null,
      storeUrl: null,
      requirements: null
    },
    consent: {
      accepted: true,
      version: "order-request-v1"
    },
    honeypot: "",
    ...overrides
  };
}

function request({
  data = payload(),
  origin = ORIGIN,
  idempotency = ID_KEY,
  path = "/api/orders",
  headers = {}
} = {}) {
  return new Request(
    `https://desiretech-order-api.workers.dev${path}`,
    {
      method: "POST",
      headers: {
        Origin: origin,
        "CF-Connecting-IP": "203.0.113.40",
        "Content-Type": "application/json",
        "Idempotency-Key": idempotency,
        ...headers
      },
      body: JSON.stringify(data)
    }
  );
}

async function signature(message, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  return Array.from(
    new Uint8Array(
      await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(message)
      )
    ),
    (byte) => byte.toString(16).padStart(2, "0")
  ).join("");
}

function webhookRequest(raw, eventId, webhookSignature) {
  return new Request(
    "https://worker/api/payments/webhook",
    {
      method: "POST",
      headers: {
        "X-Razorpay-Signature": webhookSignature,
        "x-razorpay-event-id": eventId
      },
      body: raw
    }
  );
}

function webhookBody({
  paymentId = "pay_1",
  orderId = "order_1"
} = {}) {
  return JSON.stringify({
    event: "order.paid",
    payload: {
      payment: {
        entity: {
          id: paymentId,
          order_id: orderId,
          amount: 350000,
          currency: "INR",
          status: "captured"
        }
      }
    }
  });
}

test("creates a Razorpay Test Mode order using server-owned INR amount", async () => {
  const db = new FakeD1();

  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.razorpay.com/v1/orders");
    assert.match(options.headers.Authorization, /^Basic /);

    const body = JSON.parse(options.body);
    assert.equal(body.amount, 350000);
    assert.equal(body.currency, "INR");

    return new Response(
      JSON.stringify({
        id: "order_test_123",
        amount: 350000,
        currency: "INR"
      }),
      { status: 200 }
    );
  };

  try {
    const res = await worker.fetch(request(), env(db));
    const data = await res.json();

    assert.equal(res.status, 201);
    assert.equal(data.status, "Payment Pending");
    assert.equal(data.razorpayOrderId, "order_test_123");
    assert.equal(data.keyId, "rzp_test_demo");
    assert.equal(db.orders.size, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects live-mode configuration and invalid origins", async () => {
  assert.equal(
    (await worker.fetch(
      request(),
      env(new FakeD1(), { RAZORPAY_MODE: "live" })
    )).status,
    503
  );

  assert.equal(
    (await worker.fetch(
      request({ origin: "https://attacker.example" }),
      env()
    )).status,
    403
  );
});

test("payment verification has an independent limit of eight requests per minute", async () => {
  const db = new FakeD1();
  const testEnv = env(db);

  const orderResponse = await worker.fetch(
    request({ data: {} }),
    testEnv
  );

  assert.equal(orderResponse.status, 400);

  for (let i = 0; i < 8; i += 1) {
    const verifyResponse = await worker.fetch(
      request({
        data: {},
        path: "/api/payments/verify"
      }),
      testEnv
    );

    assert.equal(verifyResponse.status, 400);
  }

  const blockedResponse = await worker.fetch(
    request({
      data: {},
      path: "/api/payments/verify"
    }),
    testEnv
  );

  assert.equal(blockedResponse.status, 429);
  assert.equal(db.rateCounts.size, 2);

  assert.deepEqual(
    [...db.rateCounts.values()].sort((a, b) => a - b),
    [1, 9]
  );
});

test("callback signature alone is insufficient; server confirms captured amount and order", async () => {
  const db = new FakeD1();

  db.orders.set("DT-TEST", {
    order_reference: "DT-TEST",
    service: "amazon",
    amount_inr: 3500,
    status: "Payment Pending",
    razorpay_order_id: "order_test_123"
  });

  const base = {
    orderReference: "DT-TEST",
    razorpay_payment_id: "pay_test_123",
    razorpay_order_id: "order_test_123"
  };

  assert.equal(
    (await worker.fetch(
      request({
        data: {
          ...base,
          razorpay_signature: "bad"
        },
        path: "/api/payments/verify"
      }),
      env(db)
    )).status,
    400
  );

  const sig = await signature(
    "order_test_123|pay_test_123",
    "test-key-secret-123456"
  );

  globalThis.fetch = async () => new Response(
    JSON.stringify({
      id: "pay_test_123",
      order_id: "order_test_123",
      amount: 350000,
      currency: "INR",
      status: "captured"
    }),
    { status: 200 }
  );

  try {
    const res = await worker.fetch(
      request({
        data: {
          ...base,
          razorpay_signature: sig
        },
        path: "/api/payments/verify"
      }),
      env(db)
    );

    assert.equal(res.status, 200);
    assert.equal((await res.json()).status, "Paid");
    assert.equal(db.orders.get("DT-TEST").status, "Paid");
    assert.equal(
      db.orders.get("DT-TEST").razorpay_payment_id,
      "pay_test_123"
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("payment verification rejects a captured payment with the wrong amount", async () => {
  const db = new FakeD1();

  db.orders.set("DT-TEST", {
    order_reference: "DT-TEST",
    service: "amazon",
    amount_inr: 3500,
    status: "Payment Pending",
    razorpay_order_id: "order_test_123"
  });

  const sig = await signature(
    "order_test_123|pay_wrong_amount",
    "test-key-secret-123456"
  );

  globalThis.fetch = async () => new Response(
    JSON.stringify({
      id: "pay_wrong_amount",
      order_id: "order_test_123",
      amount: 100000,
      currency: "INR",
      status: "captured"
    }),
    { status: 200 }
  );

  try {
    const res = await worker.fetch(
      request({
        data: {
          orderReference: "DT-TEST",
          razorpay_payment_id: "pay_wrong_amount",
          razorpay_order_id: "order_test_123",
          razorpay_signature: sig
        },
        path: "/api/payments/verify"
      }),
      env(db)
    );

    assert.equal(res.status, 409);
    assert.equal(db.orders.get("DT-TEST").status, "Payment Pending");
    assert.equal(
      db.orders.get("DT-TEST").razorpay_payment_id,
      undefined
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("payment verification rejects a payment belonging to a different Razorpay order", async () => {
  const db = new FakeD1();

  db.orders.set("DT-TEST", {
    order_reference: "DT-TEST",
    service: "amazon",
    amount_inr: 3500,
    status: "Payment Pending",
    razorpay_order_id: "order_test_123"
  });

  const sig = await signature(
    "order_test_123|pay_wrong_order",
    "test-key-secret-123456"
  );

  globalThis.fetch = async () => new Response(
    JSON.stringify({
      id: "pay_wrong_order",
      order_id: "order_another",
      amount: 350000,
      currency: "INR",
      status: "captured"
    }),
    { status: 200 }
  );

  try {
    const res = await worker.fetch(
      request({
        data: {
          orderReference: "DT-TEST",
          razorpay_payment_id: "pay_wrong_order",
          razorpay_order_id: "order_test_123",
          razorpay_signature: sig
        },
        path: "/api/payments/verify"
      }),
      env(db)
    );

    assert.equal(res.status, 409);
    assert.equal(db.orders.get("DT-TEST").status, "Payment Pending");
    assert.equal(
      db.orders.get("DT-TEST").razorpay_payment_id,
      undefined
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("authorised-but-not-captured payments remain pending", async () => {
  const db = new FakeD1();

  db.orders.set("DT-TEST", {
    order_reference: "DT-TEST",
    service: "amazon",
    amount_inr: 3500,
    status: "Payment Pending",
    razorpay_order_id: "order_test_123"
  });

  const sig = await signature(
    "order_test_123|pay_test_123",
    "test-key-secret-123456"
  );

  globalThis.fetch = async () => new Response(
    JSON.stringify({
      order_id: "order_test_123",
      amount: 350000,
      currency: "INR",
      status: "authorized"
    }),
    { status: 200 }
  );

  try {
    const res = await worker.fetch(
      request({
        data: {
          orderReference: "DT-TEST",
          razorpay_payment_id: "pay_test_123",
          razorpay_order_id: "order_test_123",
          razorpay_signature: sig
        },
        path: "/api/payments/verify"
      }),
      env(db)
    );

    assert.equal(res.status, 409);
    assert.equal(db.orders.get("DT-TEST").status, "Payment Pending");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("webhook rejects an invalid raw-body signature", async () => {
  const raw = webhookBody();
  const invalid = webhookRequest(raw, "evt_1", "invalid");

  assert.equal(
    (await worker.fetch(invalid, env())).status,
    400
  );
});

test("webhook atomically marks a matching order Paid and records its event", async () => {
  const raw = webhookBody();
  const validSignature = await signature(
    raw,
    "test-webhook-secret-123456"
  );

  const db = new FakeD1();

  db.orders.set("DT-TEST", {
    order_reference: "DT-TEST",
    amount_inr: 3500,
    status: "Payment Pending",
    razorpay_order_id: "order_1"
  });

  const res = await worker.fetch(
    webhookRequest(raw, "evt_1", validSignature),
    env(db)
  );

  assert.equal(res.status, 200);
  assert.equal(db.orders.get("DT-TEST").status, "Paid");
  assert.equal(db.orders.get("DT-TEST").razorpay_payment_id, "pay_1");
  assert.equal(db.webhookEvents.has("evt_1"), true);
});

test("duplicate webhook events do not create duplicate processing", async () => {
  const raw = webhookBody();
  const validSignature = await signature(
    raw,
    "test-webhook-secret-123456"
  );

  const db = new FakeD1();

  db.orders.set("DT-TEST", {
    order_reference: "DT-TEST",
    amount_inr: 3500,
    status: "Payment Pending",
    razorpay_order_id: "order_1"
  });

  const testEnv = env(db);

  const first = await worker.fetch(
    webhookRequest(raw, "evt_duplicate", validSignature),
    testEnv
  );

  assert.equal(first.status, 200);
  assert.equal(db.webhookEvents.has("evt_duplicate"), true);

  const second = await worker.fetch(
    webhookRequest(raw, "evt_duplicate", validSignature),
    testEnv
  );

  assert.equal(second.status, 200);
  assert.equal(db.orders.get("DT-TEST").razorpay_payment_id, "pay_1");
  assert.equal(db.webhookEvents.size, 1);
});

test("webhook cannot overwrite a different payment already associated with an order", async () => {
  const raw = webhookBody({
    paymentId: "pay_different"
  });

  const validSignature = await signature(
    raw,
    "test-webhook-secret-123456"
  );

  const db = new FakeD1();

  db.orders.set("DT-TEST", {
    order_reference: "DT-TEST",
    amount_inr: 3500,
    status: "Paid",
    razorpay_order_id: "order_1",
    razorpay_payment_id: "pay_original",
    payment_status: "captured",
    paid_at: "2026-12-30T10:00:00.000Z"
  });

  const res = await worker.fetch(
    webhookRequest(raw, "evt_conflict", validSignature),
    env(db)
  );

  assert.equal(res.status, 409);
  assert.equal(db.orders.get("DT-TEST").status, "Paid");
  assert.equal(
    db.orders.get("DT-TEST").razorpay_payment_id,
    "pay_original"
  );
  assert.equal(db.webhookEvents.has("evt_conflict"), false);
});

test("scheduled cleanup applies 365-day order retention and separate cleanup windows", async () => {
  const db = new FakeD1();

  await worker.scheduled({}, env(db));

  assert.equal(db.deleteStatements.length, 3);

  // Orders: configured 365-day retention.
  assert.match(db.deleteStatements[0].sql, /DELETE FROM orders/i);
  assert.deepEqual(db.deleteStatements[0].values, ["-365 days"]);

  // Rate limits: one-hour cleanup.
  assert.match(
    db.deleteStatements[1].sql,
    /DELETE FROM order_rate_limits/i
  );
  assert.equal(db.deleteStatements[1].values.length, 1);
  assert.equal(typeof db.deleteStatements[1].values[0], "number");

  // Webhook events: separate 90-day retention.
  assert.match(
    db.deleteStatements[2].sql,
    /DELETE FROM payment_webhook_events/i
  );
  assert.match(db.deleteStatements[2].sql, /-90 days/i);
});
