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
  prepare(sql) {
    return {
  run: async () => {
    if (sql.includes("DELETE FROM")) {
      this.deleteStatements.push({ sql, values: [] });
    }
    return { success: true };
  },
  bind: (...values) => ({
      first: async () => {
        if (sql.includes("INSERT INTO order_rate_limits")) {
          const [hash] = values; const count = (this.rateCounts.get(hash) || 0) + 1;
          this.rateCounts.set(hash, count); return { request_count: count };
        }
        if (sql.includes("FROM orders WHERE idempotency_hash")) {
          const [hash] = values; return [...this.orders.values()].find((row) => row.idempotency_hash === hash) || null;
        }
        if (sql.includes("FROM orders WHERE order_reference")) {
          const [ref] = values; return this.orders.get(ref) || null;
        }
        if (sql.includes("FROM orders WHERE razorpay_order_id")) {
          const [id] = values; return [...this.orders.values()].find((row) => row.razorpay_order_id === id) || null;
        }
        return null;
      },
      run: async () => {
        if (sql.includes("INSERT INTO orders")) {
          const [order_reference,idempotency_hash,payload_hash,service,amount_inr,full_name,business_name,whatsapp,email,seller_status,store_url,requirements,consent_version,consented_at,created_at] = values;
          this.orders.set(order_reference,{order_reference,idempotency_hash,payload_hash,service,amount_inr,full_name,business_name,whatsapp,email,seller_status,store_url,requirements,consent_version,consented_at,created_at,status:"Awaiting Payment Instructions"});
        } else if (sql.includes("UPDATE orders SET razorpay_order_id")) {
          const [id,ref]=values; const row=this.orders.get(ref); if(row){row.razorpay_order_id=id;row.status="Payment Pending";}
        } else if (sql.includes("UPDATE orders SET status = 'Paid'")) {
          const [paymentId,paidAt,ref]=values; const row=this.orders.get(ref);
          if(row){row.status="Paid";row.razorpay_payment_id=paymentId;row.payment_status="captured";row.paid_at=paidAt;}
        } else if (sql.includes("INSERT OR IGNORE INTO payment_webhook_events")) {
          this.webhookEvents.add(values[0]);
        } else if (sql.includes("DELETE FROM")) this.deleteStatements.push({sql,values});
        return {success:true};
      }
    }) };
  }
}
function env(db=new FakeD1(), extra={}) {
  return {ORDERS_DB:db,DATA_RETENTION_DAYS:"90",ORDER_HASH_SECRET:"test-secret-0123456789-abcdefghijklmnopqrstuvwxyz",
    ALLOWED_ORIGINS:ORIGIN,RAZORPAY_MODE:"test",RAZORPAY_KEY_ID:"rzp_test_demo",RAZORPAY_KEY_SECRET:"test-key-secret-123456",
    RAZORPAY_WEBHOOK_SECRET:"test-webhook-secret-123456",...extra};
}
function payload(overrides={}) {
  return {service:"amazon",displayedAmount:3500,customer:{fullName:"A Person",businessName:"A Brand",whatsapp:"+919876543210",email:null,sellerStatus:null,storeUrl:null,requirements:null},
    consent:{accepted:true,version:"order-request-v1"},honeypot:"",...overrides};
}
function request({data=payload(),origin=ORIGIN,idempotency=ID_KEY,path="/api/orders",headers={}}={}) {
  return new Request(`https://desiretech-order-api.workers.dev${path}`,{method:"POST",headers:{Origin:origin,"CF-Connecting-IP":"203.0.113.40","Content-Type":"application/json","Idempotency-Key":idempotency,...headers},body:JSON.stringify(data)});
}
async function signature(message, secret) {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(message))),b=>b.toString(16).padStart(2,"0")).join("");
}

test("creates a Razorpay Test Mode order using server-owned INR amount", async () => {
  const db=new FakeD1();
  globalThis.fetch=async (url,options)=>{
    assert.equal(url,"https://api.razorpay.com/v1/orders");
    assert.match(options.headers.Authorization,/^Basic /);
    const body=JSON.parse(options.body); assert.equal(body.amount,350000); assert.equal(body.currency,"INR");
    return new Response(JSON.stringify({id:"order_test_123",amount:350000,currency:"INR"}),{status:200});
  };
  try {
    const res=await worker.fetch(request(),env(db)); const data=await res.json();
    assert.equal(res.status,201); assert.equal(data.status,"Payment Pending"); assert.equal(data.razorpayOrderId,"order_test_123");
    assert.equal(data.keyId,"rzp_test_demo"); assert.equal(db.orders.size,1);
  } finally { globalThis.fetch=originalFetch; }
});

test("rejects live-mode configuration and invalid origins", async () => {
  assert.equal((await worker.fetch(request(),env(new FakeD1(),{RAZORPAY_MODE:"live"}))).status,503);
  assert.equal((await worker.fetch(request({origin:"https://attacker.example"}),env())).status,403);
});

test("callback signature alone is insufficient; server confirms captured amount and order", async () => {
  const db=new FakeD1();
  db.orders.set("DT-TEST",{order_reference:"DT-TEST",service:"amazon",amount_inr:3500,status:"Payment Pending",razorpay_order_id:"order_test_123"});
  const base={orderReference:"DT-TEST",razorpay_payment_id:"pay_test_123",razorpay_order_id:"order_test_123"};
  assert.equal((await worker.fetch(request({data:{...base,razorpay_signature:"bad"},path:"/api/payments/verify"}),env(db))).status,400);
  const sig=await signature("order_test_123|pay_test_123","test-key-secret-123456");
  globalThis.fetch=async()=>new Response(JSON.stringify({id:"pay_test_123",order_id:"order_test_123",amount:350000,currency:"INR",status:"captured"}),{status:200});
  try {
    const res=await worker.fetch(request({data:{...base,razorpay_signature:sig},path:"/api/payments/verify"}),env(db));
    assert.equal(res.status,200); assert.equal((await res.json()).status,"Paid"); assert.equal(db.orders.get("DT-TEST").status,"Paid");
  } finally { globalThis.fetch=originalFetch; }
});

test("authorised-but-not-captured payments remain pending", async () => {
  const db=new FakeD1();
  db.orders.set("DT-TEST",{order_reference:"DT-TEST",service:"amazon",amount_inr:3500,status:"Payment Pending",razorpay_order_id:"order_test_123"});
  const sig=await signature("order_test_123|pay_test_123","test-key-secret-123456");
  globalThis.fetch=async()=>new Response(JSON.stringify({order_id:"order_test_123",amount:350000,currency:"INR",status:"authorized"}),{status:200});
  try {
    const res=await worker.fetch(request({data:{orderReference:"DT-TEST",razorpay_payment_id:"pay_test_123",razorpay_order_id:"order_test_123",razorpay_signature:sig},path:"/api/payments/verify"}),env(db));
    assert.equal(res.status,409); assert.equal(db.orders.get("DT-TEST").status,"Payment Pending");
  } finally { globalThis.fetch=originalFetch; }
});

test("webhook raw-body signature is verified before processing", async () => {
  const raw=JSON.stringify({event:"order.paid",payload:{payment:{entity:{id:"pay_1",order_id:"order_1",amount:350000,currency:"INR",status:"captured"}}}});
  const invalid=new Request("https://worker/api/payments/webhook",{method:"POST",headers:{"X-Razorpay-Signature":"invalid","x-razorpay-event-id":"evt_1"},body:raw});
  assert.equal((await worker.fetch(invalid,env())).status,400);
  const validSignature=await signature(raw,"test-webhook-secret-123456");
  const valid=new Request("https://worker/api/payments/webhook",{method:"POST",headers:{"X-Razorpay-Signature":validSignature,"x-razorpay-event-id":"evt_1"},body:raw});
  const db=new FakeD1();
  db.orders.set("DT-TEST",{order_reference:"DT-TEST",amount_inr:3500,status:"Payment Pending",razorpay_order_id:"order_1"});
  assert.equal((await worker.fetch(valid,env(db))).status,200);
  assert.equal(db.orders.get("DT-TEST").status,"Paid");
});

test("scheduled cleanup preserves the existing 90-day retention policy", async () => {
  const db=new FakeD1(); await worker.scheduled({},env(db));
  assert.equal(db.deleteStatements.length,3);
  assert.match(db.deleteStatements[0].sql,/DELETE FROM orders/);
});
