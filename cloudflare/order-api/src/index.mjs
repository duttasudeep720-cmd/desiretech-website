import { retentionDays, validateOrder } from "./core.mjs";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_REQUESTS_PER_MINUTE = 8;

function response(body, status, headers = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

function allowedOrigins(env) {
  return new Set(String(env.ALLOWED_ORIGINS || "").split(",").map((origin) => origin.trim()).filter(Boolean));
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

async function fingerprint(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function readLimitedBody(request, maximumBytes) {
  if (!request.body) return { text: "", tooLarge: false };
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

async function rateLimit(db, ip, secret) {
  const now = Date.now();
  const windowStartedAt = Math.floor(now / 60000) * 60000;
  const ipHash = await fingerprint(ip, secret);
  const row = await db.prepare(`
    INSERT INTO order_rate_limits (ip_hash, window_started_at, request_count)
    VALUES (?, ?, 1)
    ON CONFLICT(ip_hash) DO UPDATE SET
      request_count = CASE WHEN order_rate_limits.window_started_at = excluded.window_started_at
        THEN order_rate_limits.request_count + 1 ELSE 1 END,
      window_started_at = excluded.window_started_at
    RETURNING request_count
  `).bind(ipHash, windowStartedAt).first();
  return Number(row?.request_count || 0) <= MAX_REQUESTS_PER_MINUTE;
}

async function createOrder(db, order, idempotencyKey, secret) {
  const canonicalOrder = JSON.stringify(order);
  const [idempotencyHash, payloadHash] = await Promise.all([
    fingerprint(idempotencyKey, secret),
    fingerprint(canonicalOrder, secret)
  ]);
  const existing = await db.prepare(`
    SELECT order_reference, payload_hash, status
    FROM orders WHERE idempotency_hash = ? LIMIT 1
  `).bind(idempotencyHash).first();
  if (existing) {
    if (existing.payload_hash !== payloadHash) return { conflict: true };
    return { orderReference: existing.order_reference, status: existing.status, replay: true };
  }

  const orderReference = `DT-${crypto.randomUUID().toUpperCase()}`;
  const createdAt = new Date().toISOString();
  try {
    await db.prepare(`
      INSERT INTO orders (
        order_reference, idempotency_hash, payload_hash, service, amount_inr,
        full_name, business_name, whatsapp, email, seller_status, store_url, requirements,
        consent_version, consented_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      orderReference, idempotencyHash, payloadHash, order.service, order.amount,
      order.customer.fullName, order.customer.businessName, order.customer.whatsapp,
      order.customer.email, order.customer.sellerStatus, order.customer.storeUrl,
      order.customer.requirements, order.consentVersion, createdAt, createdAt
    ).run();
  } catch (error) {
    const raced = await db.prepare(`
      SELECT order_reference, payload_hash, status FROM orders WHERE idempotency_hash = ? LIMIT 1
    `).bind(idempotencyHash).first();
    if (raced?.payload_hash === payloadHash) return { orderReference: raced.order_reference, status: raced.status, replay: true };
    if (raced) return { conflict: true };
    throw error;
  }
  return { orderReference, status: "Awaiting Payment Instructions", replay: false };
}

async function handleRequest(request, env) {
  const origin = request.headers.get("Origin");
  const origins = allowedOrigins(env);
  if (!origin || !origins.has(origin)) return response({ error: "Origin is not allowed." }, 403);
  const headers = corsHeaders(origin);
  if (request.method === "OPTIONS") return response(null, 204, headers);
  if (request.method !== "POST" || new URL(request.url).pathname !== "/api/orders") {
    return response({ error: "Not found." }, 404, headers);
  }
  if (!env.ORDERS_DB || !retentionDays(env.DATA_RETENTION_DAYS) || typeof env.ORDER_HASH_SECRET !== "string" || env.ORDER_HASH_SECRET.length < 32) {
    return response({ error: "Order service is not configured." }, 503, headers);
  }
  if (!(request.headers.get("Content-Type") || "").toLowerCase().includes("application/json")) {
    return response({ error: "Content-Type must be application/json." }, 415, headers);
  }
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip || !await rateLimit(env.ORDERS_DB, ip, env.ORDER_HASH_SECRET)) return response({ error: "Please wait before trying again." }, 429, headers);
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > MAX_BODY_BYTES) return response({ error: "Request is too large." }, 413, headers);
  const body = await readLimitedBody(request, MAX_BODY_BYTES);
  if (body.tooLarge) return response({ error: "Request is too large." }, 413, headers);
  let input;
  try {
    input = JSON.parse(body.text);
  } catch {
    return response({ error: "A valid JSON body is required." }, 400, headers);
  }
  const validation = validateOrder(input);
  if (Object.keys(validation.errors).length) return response({ error: "Check the order details and try again." }, 400, headers);
  const idempotencyKey = request.headers.get("Idempotency-Key") || "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    return response({ error: "A valid idempotency key is required." }, 400, headers);
  }
  try {
    const created = await createOrder(env.ORDERS_DB, validation.order, idempotencyKey, env.ORDER_HASH_SECRET);
    if (created.conflict) return response({ error: "This request key was already used for different order details." }, 409, headers);
    return response({ orderReference: created.orderReference, status: created.status }, created.replay ? 200 : 201, headers);
  } catch {
    return response({ error: "The order service could not save this request." }, 503, headers);
  }
}

export default {
  fetch: handleRequest,
  async scheduled(_event, env) {
    const days = retentionDays(env.DATA_RETENTION_DAYS);
    if (!env.ORDERS_DB || !days) return;
    await env.ORDERS_DB.prepare(`
      DELETE FROM orders WHERE julianday(created_at) < julianday('now', ?)
    `).bind(`-${days} days`).run();
    await env.ORDERS_DB.prepare(`
      DELETE FROM order_rate_limits WHERE window_started_at < ?
    `).bind(Date.now() - 60 * 60 * 1000).run();
  }
};
