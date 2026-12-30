
import { retentionDays, validateOrder } from "./core.mjs";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_REQUESTS_PER_MINUTE = 8;
const RAZORPAY_API = "https://api.razorpay.com/v1";

function response(body, status, headers = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers
    }
  });
}

function allowedOrigins(env) {
  return new Set(
    String(env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean)
  );
}

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Idempotency-Key",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin"
  };
}

async function hmacHex(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(value)
  );

  return Array.from(
    new Uint8Array(digest),
    (byte) => byte.toString(16).padStart(2, "0")
  ).join("");
}

function safeEqual(left, right) {
  if (
    typeof left !== "string" ||
    typeof right !== "string" ||
    left.length !== right.length
  ) {
    return false;
  }

  let mismatch = 0;

  for (let i = 0; i < left.length; i += 1) {
    mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }

  return mismatch === 0;
}

async function fingerprint(value, secret) {
  return hmacHex(value, secret);
}

async function readLimitedBody(request, maximumBytes) {
  if (!request.body) {
    return { text: "", tooLarge: false };
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";

  while (true) {
    const { done, value } = await reader.read();

    if (done) break;

    bytes += value.byteLength;

    if (bytes > maximumBytes) {
      await reader.cancel();
      return { text: "", tooLarge: true };
    }

    text += decoder.decode(value, { stream: true });
  }

  text += decoder.decode();

  return { text, tooLarge: false };
}

async function rateLimit(db, ip, secret, namespace = "orders") {
  const now = Date.now();
  const windowStartedAt = Math.floor(now / 60000) * 60000;
  const ipHash = await fingerprint(`${namespace}:${ip}`, secret);

  const row = await db.prepare(`
    INSERT INTO order_rate_limits (ip_hash, window_started_at, request_count)
    VALUES (?, ?, 1)
    ON CONFLICT(ip_hash) DO UPDATE SET
      request_count = CASE
        WHEN order_rate_limits.window_started_at = excluded.window_started_at
        THEN order_rate_limits.request_count + 1
        ELSE 1
      END,
      window_started_at = excluded.window_started_at
    RETURNING request_count
  `).bind(ipHash, windowStartedAt).first();

  return Number(row?.request_count || 0) <= MAX_REQUESTS_PER_MINUTE;
}

function paymentConfig(env) {
  return env.RAZORPAY_MODE === "test"
    && typeof env.RAZORPAY_KEY_ID === "string"
    && env.RAZORPAY_KEY_ID.startsWith("rzp_test_")
    && typeof env.RAZORPAY_KEY_SECRET === "string"
    && env.RAZORPAY_KEY_SECRET.length >= 16
    && typeof env.RAZORPAY_WEBHOOK_SECRET === "string"
    && env.RAZORPAY_WEBHOOK_SECRET.length >= 16;
}

async function razorpayRequest(env, path, options = {}) {
  const auth = btoa(
    `${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`
  );

  const result = await fetch(`${RAZORPAY_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  const data = await result.json().catch(() => ({}));

  if (!result.ok) {
    throw new Error("Razorpay API request failed.");
  }

  return data;
}

async function createRazorpayOrder(env, order) {
  const created = await razorpayRequest(env, "/orders", {
    method: "POST",
    body: JSON.stringify({
      amount: order.amount_inr * 100,
      currency: "INR",
      receipt: order.order_reference,
      notes: {
        desiretech_order_reference: order.order_reference,
        service: order.service
      }
    })
  });

  if (
    !created.id ||
    created.amount !== order.amount_inr * 100 ||
    created.currency !== "INR"
  ) {
    throw new Error("Razorpay returned an unexpected order.");
  }

  const result = await env.ORDERS_DB.prepare(`
    UPDATE orders
    SET razorpay_order_id = ?, status = 'Payment Pending'
    WHERE order_reference = ?
      AND status != 'Paid'
      AND razorpay_order_id IS NULL
  `).bind(created.id, order.order_reference).run();

  if (Number(result.meta?.changes || 0) === 0) {
    const current = await env.ORDERS_DB.prepare(`
      SELECT status, razorpay_order_id
      FROM orders
      WHERE order_reference = ?
      LIMIT 1
    `).bind(order.order_reference).first();

    if (current?.status === "Paid") {
      throw new Error("Order was already paid.");
    }

    if (current?.razorpay_order_id !== created.id) {
      throw new Error("Payment order could not be safely attached.");
    }
  }

  return created;
}

async function createOrder(db, order, idempotencyKey, secret) {
  const canonicalOrder = JSON.stringify(order);

  const [idempotencyHash, payloadHash] = await Promise.all([
    fingerprint(idempotencyKey, secret),
    fingerprint(canonicalOrder, secret)
  ]);

  const existing = await db.prepare(`
    SELECT order_reference, payload_hash, status, service,
           amount_inr, razorpay_order_id
    FROM orders
    WHERE idempotency_hash = ?
    LIMIT 1
  `).bind(idempotencyHash).first();

  if (existing) {
    if (existing.payload_hash !== payloadHash) {
      return { conflict: true };
    }

    return { order: existing, replay: true };
  }

  const orderReference = `DT-${crypto.randomUUID().toUpperCase()}`;
  const createdAt = new Date().toISOString();

  try {
    await db.prepare(`
      INSERT INTO orders (
        order_reference, idempotency_hash, payload_hash, service,
        amount_inr, full_name, business_name, whatsapp, email,
        seller_status, store_url, requirements,
        consent_version, consented_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      orderReference,
      idempotencyHash,
      payloadHash,
      order.service,
      order.amount,
      order.customer.fullName,
      order.customer.businessName,
      order.customer.whatsapp,
      order.customer.email,
      order.customer.sellerStatus,
      order.customer.storeUrl,
      order.customer.requirements,
      order.consentVersion,
      createdAt,
      createdAt
    ).run();
  } catch (error) {
    const raced = await db.prepare(`
      SELECT order_reference, payload_hash, status, service,
             amount_inr, razorpay_order_id
      FROM orders
      WHERE idempotency_hash = ?
      LIMIT 1
    `).bind(idempotencyHash).first();

    if (raced?.payload_hash === payloadHash) {
      return { order: raced, replay: true };
    }

    if (raced) {
      return { conflict: true };
    }

    throw error;
  }

  return {
    order: {
      order_reference: orderReference,
      status: "Awaiting Payment Instructions",
      service: order.service,
      amount_inr: order.amount
    },
    replay: false
  };
}

async function ensurePaymentOrder(env, order) {
  if (order.razorpay_order_id) {
    return {
      id: order.razorpay_order_id,
      amount: order.amount_inr * 100,
      currency: "INR"
    };
  }

  return createRazorpayOrder(env, order);
}

/*
 * Atomically claim an unpaid order for one captured payment.
 * A previously Paid order can only be acknowledged for the same payment ID.
 */
async function markOrderPaid(db, orderReference, razorpayOrderId, paymentId) {
  const result = await db.prepare(`
    UPDATE orders
    SET status = 'Paid',
        razorpay_payment_id = ?,
        payment_status = 'captured',
        paid_at = ?
    WHERE order_reference = ?
      AND razorpay_order_id = ?
      AND status != 'Paid'
      AND (
        razorpay_payment_id IS NULL
        OR razorpay_payment_id = ?
      )
  `).bind(
    paymentId,
    new Date().toISOString(),
    orderReference,
    razorpayOrderId,
    paymentId
  ).run();

  if (Number(result.meta?.changes || 0) > 0) {
    return "paid";
  }

  const current = await db.prepare(`
    SELECT status, razorpay_payment_id
    FROM orders
    WHERE order_reference = ?
      AND razorpay_order_id = ?
    LIMIT 1
  `).bind(orderReference, razorpayOrderId).first();

  if (
    current?.status === "Paid" &&
    current.razorpay_payment_id === paymentId
  ) {
    return "paid";
  }

  return "conflict";
}

async function handleOrderCreate(request, env, headers) {
  if (
    !env.ORDERS_DB ||
    !retentionDays(env.DATA_RETENTION_DAYS) ||
    typeof env.ORDER_HASH_SECRET !== "string" ||
    env.ORDER_HASH_SECRET.length < 32 ||
    !paymentConfig(env)
  ) {
    return response({
      error: "Order and test payment service is not configured."
    }, 503, headers);
  }

  if (
    !(request.headers.get("Content-Type") || "")
      .toLowerCase()
      .includes("application/json")
  ) {
    return response({
      error: "Content-Type must be application/json."
    }, 415, headers);
  }

  const ip = request.headers.get("CF-Connecting-IP");

  if (
    !ip ||
    !await rateLimit(env.ORDERS_DB, ip, env.ORDER_HASH_SECRET)
  ) {
    return response({
      error: "Please wait before trying again."
    }, 429, headers);
  }

  const body = await readLimitedBody(request, MAX_BODY_BYTES);

  if (body.tooLarge) {
    return response({ error: "Request is too large." }, 413, headers);
  }

  let input;

  try {
    input = JSON.parse(body.text);
  } catch {
    return response({
      error: "A valid JSON body is required."
    }, 400, headers);
  }

  const validation = validateOrder(input);

  if (Object.keys(validation.errors).length) {
    return response({
      error: "Check the order details and try again."
    }, 400, headers);
  }

  const idempotencyKey = request.headers.get("Idempotency-Key") || "";

  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(idempotencyKey)
  ) {
    return response({
      error: "A valid idempotency key is required."
    }, 400, headers);
  }

  try {
    const created = await createOrder(
      env.ORDERS_DB,
      validation.order,
      idempotencyKey,
      env.ORDER_HASH_SECRET
    );

    if (created.conflict) {
      return response({
        error: "This request key was already used for different order details."
      }, 409, headers);
    }

    if (created.order.status === "Paid") {
      return response({
        error: "This order has already been paid."
      }, 409, headers);
    }

    const paymentOrder = await ensurePaymentOrder(env, created.order);

    return response({
      orderReference: created.order.order_reference,
      status: "Payment Pending",
      keyId: env.RAZORPAY_KEY_ID,
      razorpayOrderId: paymentOrder.id,
      amount: paymentOrder.amount,
      currency: paymentOrder.currency,
      name: "Desiretech",
      description: `${created.order.service} account management — one month`
    }, created.replay ? 200 : 201, headers);

  } catch {
    return response({
      error: "The order was saved but payment setup could not be completed. Please retry; do not make a separate payment."
    }, 503, headers);
  }
}

async function handlePaymentVerify(request, env, headers) {
  if (
    !(request.headers.get("Content-Type") || "")
      .toLowerCase()
      .includes("application/json")
  ) {
    return response({
      error: "Content-Type must be application/json."
    }, 415, headers);
  }

  if (!env.ORDERS_DB || !paymentConfig(env)) {
    return response({
      error: "Test payment verification is not configured."
    }, 503, headers);
  }

  if (
    typeof env.ORDER_HASH_SECRET !== "string" ||
    env.ORDER_HASH_SECRET.length < 32
  ) {
    return response({
      error: "Payment verification is not configured."
    }, 503, headers);
  }

  const ip = request.headers.get("CF-Connecting-IP");

  if (
    !ip ||
    !await rateLimit(
      env.ORDERS_DB,
      ip,
      env.ORDER_HASH_SECRET,
      "payment-verification"
    )
  ) {
    return response({
      error: "Please wait before trying again."
    }, 429, headers);
  }

  const body = await readLimitedBody(request, 8192);

  if (body.tooLarge) {
    return response({ error: "Request is too large." }, 413, headers);
  }

  let input;

  try {
    input = JSON.parse(body.text);
  } catch {
    return response({
      error: "A valid JSON body is required."
    }, 400, headers);
  }

  const {
    orderReference,
    razorpay_payment_id: paymentId,
    razorpay_order_id: razorpayOrderId,
    razorpay_signature: signature
  } = input || {};

  if (
    ![
      orderReference,
      paymentId,
      razorpayOrderId,
      signature
    ].every(
      (value) =>
        typeof value === "string" &&
        value.length > 0 &&
        value.length <= 200
    )
  ) {
    return response({
      error: "Payment verification details are incomplete."
    }, 400, headers);
  }

  try {
    const order = await env.ORDERS_DB.prepare(`
      SELECT order_reference, service, amount_inr, status,
             razorpay_order_id, razorpay_payment_id
      FROM orders
      WHERE order_reference = ?
      LIMIT 1
    `).bind(orderReference).first();

    if (
      !order ||
      !order.razorpay_order_id ||
      order.razorpay_order_id !== razorpayOrderId
    ) {
      return response({
        error: "Payment does not match this order."
      }, 400, headers);
    }

    if (order.status === "Paid") {
      if (order.razorpay_payment_id === paymentId) {
        return response({
          orderReference,
          status: "Paid"
        }, 200, headers);
      }

      return response({
        error: "This order is already paid using a different payment."
      }, 409, headers);
    }

    const expected = await hmacHex(
      `${order.razorpay_order_id}|${paymentId}`,
      env.RAZORPAY_KEY_SECRET
    );

    if (!safeEqual(expected, signature)) {
      return response({
        error: "Payment signature could not be verified."
      }, 400, headers);
    }

    const payment = await razorpayRequest(
      env,
      `/payments/${encodeURIComponent(paymentId)}`
    );

    if (
      payment.order_id !== order.razorpay_order_id ||
      payment.amount !== order.amount_inr * 100 ||
      payment.currency !== "INR" ||
      payment.status !== "captured"
    ) {
      return response({
        error: "Payment is not confirmed as captured. Your order remains pending."
      }, 409, headers);
    }

    const result = await markOrderPaid(
      env.ORDERS_DB,
      orderReference,
      razorpayOrderId,
      paymentId
    );

    if (result === "conflict") {
      return response({
        error: "The order payment state changed. Please contact Desiretech for verification."
      }, 409, headers);
    }

    return response({
      orderReference,
      status: "Paid"
    }, 200, headers);

  } catch {
    return response({
      error: "Payment verification is temporarily unavailable. Your order has not been marked paid."
    }, 503, headers);
  }
}

/*
 * Webhook processing:
 * - verifies the raw-body Razorpay signature
 * - validates captured payment, order, amount and currency
 * - atomically updates the order and records the event
 * - never overwrites a different confirmed payment
 */
async function handleWebhook(request, env) {
  if (request.method !== "POST") {
    return response({ error: "Not found." }, 404);
  }

  if (!env.ORDERS_DB || !paymentConfig(env)) {
    return response({
      error: "Webhook is not configured."
    }, 503);
  }

  const raw = await readLimitedBody(request, MAX_BODY_BYTES);

  if (raw.tooLarge) {
    return response({ error: "Request is too large." }, 413);
  }

  const signature = request.headers.get("X-Razorpay-Signature") || "";
  const eventId = request.headers.get("x-razorpay-event-id") || "";

  if (
    !/^[a-fA-F0-9]{64}$/.test(signature) ||
    !eventId ||
    eventId.length > 200
  ) {
    return response({
      error: "Invalid webhook headers."
    }, 400);
  }

  const expected = await hmacHex(
    raw.text,
    env.RAZORPAY_WEBHOOK_SECRET
  );

  if (!safeEqual(expected, signature)) {
    return response({
      error: "Invalid webhook signature."
    }, 400);
  }

  let event;

  try {
    event = JSON.parse(raw.text);
  } catch {
    return response({
      error: "Invalid webhook body."
    }, 400);
  }

  if (
    !event ||
    typeof event !== "object" ||
    Array.isArray(event)
  ) {
    return response({
      error: "Invalid webhook body."
    }, 400);
  }

  if (event.event !== "order.paid") {
    return response({ received: true }, 200);
  }

  const payment = event.payload?.payment?.entity;

  if (
    !payment ||
    typeof payment !== "object" ||
    Array.isArray(payment) ||
    typeof payment.id !== "string" ||
    !payment.id ||
    payment.id.length > 200 ||
    payment.status !== "captured" ||
    typeof payment.order_id !== "string" ||
    !payment.order_id ||
    payment.order_id.length > 200
  ) {
    return response({
      error: "Payment is not captured."
    }, 400);
  }

  try {
    // Fast path for previously processed webhook events.
    const existingEvent = await env.ORDERS_DB.prepare(`
      SELECT event_id
      FROM payment_webhook_events
      WHERE event_id = ?
      LIMIT 1
    `).bind(eventId).first();

    if (existingEvent) {
      return response({ received: true }, 200);
    }

    const order = await env.ORDERS_DB.prepare(`
      SELECT order_reference, amount_inr
      FROM orders
      WHERE razorpay_order_id = ?
      LIMIT 1
    `).bind(payment.order_id).first();

    if (
      !order ||
      payment.amount !== order.amount_inr * 100 ||
      payment.currency !== "INR"
    ) {
      return response({
        error: "Webhook payment does not match a known order."
      }, 400);
    }

    const now = new Date().toISOString();

    /*
     * D1 batch is transactional.
     *
     * First statement: claim the unpaid order for this payment.
     * Second statement: record the event only if the order is
     * Paid with this exact payment ID.
     *
     * A different payment ID cannot overwrite a Paid order.
     * If the batch fails, both statements are rolled back.
     */
    await env.ORDERS_DB.batch([
      env.ORDERS_DB.prepare(`
        UPDATE orders
        SET status = 'Paid',
            razorpay_payment_id = ?,
            payment_status = 'captured',
            paid_at = ?
        WHERE order_reference = ?
          AND razorpay_order_id = ?
          AND status != 'Paid'
          AND (
            razorpay_payment_id IS NULL
            OR razorpay_payment_id = ?
          )
      `).bind(
        payment.id,
        now,
        order.order_reference,
        payment.order_id,
        payment.id
      ),

      env.ORDERS_DB.prepare(`
        INSERT OR IGNORE INTO payment_webhook_events
          (event_id, received_at)
        SELECT ?, ?
        WHERE EXISTS (
          SELECT 1
          FROM orders
          WHERE order_reference = ?
            AND razorpay_order_id = ?
            AND status = 'Paid'
            AND razorpay_payment_id = ?
        )
      `).bind(
        eventId,
        now,
        order.order_reference,
        payment.order_id,
        payment.id
      )
    ]);

    // Verify the committed order and event state.
    const [currentOrder, recordedEvent] = await Promise.all([
      env.ORDERS_DB.prepare(`
        SELECT status, razorpay_payment_id
        FROM orders
        WHERE order_reference = ?
          AND razorpay_order_id = ?
        LIMIT 1
      `).bind(
        order.order_reference,
        payment.order_id
      ).first(),

      env.ORDERS_DB.prepare(`
        SELECT event_id
        FROM payment_webhook_events
        WHERE event_id = ?
        LIMIT 1
      `).bind(eventId).first()
    ]);

    if (
      currentOrder?.status === "Paid" &&
      currentOrder.razorpay_payment_id === payment.id &&
      recordedEvent
    ) {
      return response({ received: true }, 200);
    }

    if (
      currentOrder?.status === "Paid" &&
      currentOrder.razorpay_payment_id !== payment.id
    ) {
      return response({
        error: "A different payment is already associated with this order."
      }, 409);
    }

    return response({
      error: "Webhook payment could not be safely confirmed."
    }, 503);

  } catch {
    return response({
      error: "Webhook processing failed."
    }, 503);
  }
}

async function handleRequest(request, env) {
  const path = new URL(request.url).pathname;

  if (path === "/api/payments/webhook") {
    return handleWebhook(request, env);
  }

  const origin = request.headers.get("Origin");
  const origins = allowedOrigins(env);

  if (!origin || !origins.has(origin)) {
    return response({ error: "Origin is not allowed." }, 403);
  }

  const headers = corsHeaders(origin);

  if (request.method === "OPTIONS") {
    return response(null, 204, headers);
  }

  if (request.method !== "POST") {
    return response({ error: "Not found." }, 404, headers);
  }

  if (path === "/api/orders") {
    return handleOrderCreate(request, env, headers);
  }

  if (path === "/api/payments/verify") {
    return handlePaymentVerify(request, env, headers);
  }

  return response({ error: "Not found." }, 404, headers);
}

export default {
  fetch: handleRequest,

  async scheduled(_event, env) {
    const days = retentionDays(env.DATA_RETENTION_DAYS);

    if (!env.ORDERS_DB || !days) return;

    await env.ORDERS_DB.prepare(`
      DELETE FROM orders
      WHERE julianday(created_at) < julianday('now', ?)
    `).bind(`-${days} days`).run();

    await env.ORDERS_DB.prepare(`
      DELETE FROM order_rate_limits
      WHERE window_started_at < ?
    `).bind(Date.now() - 60 * 60 * 1000).run();

    await env.ORDERS_DB.prepare(`
      DELETE FROM payment_webhook_events
      WHERE julianday(received_at) < julianday('now', '-90 days')
    `).run();
  }
};
