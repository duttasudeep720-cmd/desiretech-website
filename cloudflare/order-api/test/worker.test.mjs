import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.mjs";

const ORIGIN = "https://desire2tech.in";
const ID_KEY = "d22b54c1-3e3a-4f85-8701-4bf2b8e907c8";

class FakeD1 {
  orders = new Map();
  rateCounts = new Map();
  deleteStatements = [];

  prepare(sql) {
    return {
      bind: (...values) => ({
        first: async () => {
          if (sql.includes("INSERT INTO order_rate_limits")) {
            const [ipHash] = values;
            const count = (this.rateCounts.get(ipHash) || 0) + 1;
            this.rateCounts.set(ipHash, count);
            return { request_count: count };
          }
          if (sql.includes("FROM orders WHERE idempotency_hash")) {
            const [hash] = values;
            return [...this.orders.values()].find((order) => order.idempotency_hash === hash) || null;
          }
          return null;
        },
        run: async () => {
          if (sql.includes("INSERT INTO orders")) {
            const [order_reference, idempotency_hash, payload_hash, service, amount_inr,
              full_name, business_name, whatsapp, email, seller_status, store_url, requirements,
              consent_version, consented_at, created_at] = values;
            this.orders.set(order_reference, { order_reference, idempotency_hash, payload_hash, service, amount_inr,
              full_name, business_name, whatsapp, email, seller_status, store_url, requirements,
              consent_version, consented_at, created_at, status: "Awaiting Payment Instructions" });
          } else if (sql.includes("DELETE FROM")) {
            this.deleteStatements.push({ sql, values });
          }
          return { success: true };
        }
      })
    };
  }
}

function env(db = new FakeD1(), extras = {}) {
  return { ORDERS_DB: db, DATA_RETENTION_DAYS: "45", ORDER_HASH_SECRET: "test-secret-0123456789-abcdefghijklmnopqrstuvwxyz", ALLOWED_ORIGINS: ORIGIN, ...extras };
}

function body(overrides = {}) {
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
    consent: { accepted: true, version: "order-request-v1" },
    honeypot: "",
    ...overrides
  };
}

function request({ data = body(), origin = ORIGIN, idempotency = ID_KEY, path = "/api/orders" } = {}) {
  return new Request(`https://desiretech-order-api.workers.dev${path}`, {
    method: "POST",
    headers: {
      Origin: origin,
      "CF-Connecting-IP": "203.0.113.40",
      "Content-Type": "application/json",
      "Idempotency-Key": idempotency
    },
    body: JSON.stringify(data)
  });
}

test("stores a valid order once and returns only its reference and initial pending status", async () => {
  const db = new FakeD1();
  const response = await worker.fetch(request(), env(db));
  const data = await response.json();
  assert.equal(response.status, 201);
  assert.match(data.orderReference, /^DT-[0-9A-F-]{36}$/);
  assert.equal(data.status, "Awaiting Payment Instructions");
  assert.deepEqual(Object.keys(data).sort(), ["orderReference", "status"]);
  assert.equal(db.orders.size, 1);
  assert.equal([...db.orders.values()][0].amount_inr, 3500);
  assert.equal([...db.orders.values()][0].full_name, "A Person");
});

test("identical retries reuse an order and a changed payload with the same key conflicts", async () => {
  const db = new FakeD1();
  const first = await worker.fetch(request(), env(db));
  const firstData = await first.json();
  const retry = await worker.fetch(request(), env(db));
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).orderReference, firstData.orderReference);
  assert.equal(db.orders.size, 1);
  const changed = body({ customer: { ...body().customer, fullName: "Different Person" } });
  const conflict = await worker.fetch(request({ data: changed }), env(db));
  assert.equal(conflict.status, 409);
});

test("origin, method, price, consent, and request rate are checked", async () => {
  assert.equal((await worker.fetch(request({ origin: "https://evil.example" }), env())).status, 403);
  assert.equal((await worker.fetch(new Request("https://api.workers.dev/api/orders", { method: "GET", headers: { Origin: ORIGIN } }), env())).status, 404);
  assert.equal((await worker.fetch(request({ data: body({ displayedAmount: 5000 }) }), env())).status, 400);
  assert.equal((await worker.fetch(request({ data: body({ consent: { accepted: false, version: "order-request-v1" } }) }), env())).status, 400);
  const wrongType = new Request("https://api.workers.dev/api/orders", {
    method: "POST",
    headers: { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.40", "Idempotency-Key": ID_KEY, "Content-Type": "text/plain" },
    body: JSON.stringify(body())
  });
  assert.equal((await worker.fetch(wrongType, env())).status, 415);
  const db = new FakeD1();
  for (let index = 0; index < 8; index += 1) {
    const result = await worker.fetch(request({ idempotency: `d22b54c1-3e3a-4f85-8701-4bf2b8e907${String(index).padStart(2, "0")}` }), env(db));
    assert.notEqual(result.status, 429);
  }
  const limited = await worker.fetch(request({ idempotency: "d22b54c1-3e3a-4f85-8701-4bf2b8e90799" }), env(db));
  assert.equal(limited.status, 429);
});

test("rejects oversize, malformed, honeypot, and unconfigured requests", async () => {
  const fakeDb = new FakeD1();
  assert.equal((await worker.fetch(request({ data: body({ honeypot: "bot" }) }), env(fakeDb))).status, 400);
  const tooBig = new Request("https://api.workers.dev/api/orders", {
    method: "POST",
    headers: { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.40", "Content-Length": "20000", "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal((await worker.fetch(tooBig, env(fakeDb))).status, 413);
  const streamedTooBig = new Request("https://api.workers.dev/api/orders", {
    method: "POST",
    headers: { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.40", "Content-Type": "application/json", "Idempotency-Key": ID_KEY },
    body: JSON.stringify(body({ customer: { ...body().customer, requirements: "x".repeat(20000) } }))
  });
  assert.equal((await worker.fetch(streamedTooBig, env(fakeDb))).status, 413);
  const malformed = new Request("https://api.workers.dev/api/orders", {
    method: "POST",
    headers: { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.40", "Content-Type": "application/json", "Idempotency-Key": ID_KEY },
    body: "not-json"
  });
  assert.equal((await worker.fetch(malformed, env(fakeDb))).status, 400);
  assert.equal((await worker.fetch(request(), env(fakeDb, { DATA_RETENTION_DAYS: undefined }))).status, 503);
  assert.equal((await worker.fetch(request(), env(fakeDb, { ORDER_HASH_SECRET: undefined }))).status, 503);
});

test("public routes do not expose admin order listing and preflight is scoped to an allowed origin", async () => {
  const admin = await worker.fetch(request({ path: "/admin/orders" }), env());
  assert.equal(admin.status, 404);
  const preflight = await worker.fetch(new Request("https://api.workers.dev/api/orders", { method: "OPTIONS", headers: { Origin: ORIGIN } }), env());
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.match(preflight.headers.get("Access-Control-Allow-Headers"), /Idempotency-Key/);
});

test("scheduled cleanup is inactive until retention is explicitly configured", async () => {
  const db = new FakeD1();
  await worker.scheduled({}, env(db, { DATA_RETENTION_DAYS: undefined }));
  assert.equal(db.deleteStatements.length, 0);
  await worker.scheduled({}, env(db));
  assert.equal(db.deleteStatements.length, 2);
  assert.match(db.deleteStatements[0].sql, /DELETE FROM orders/);
});
