"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../../account-management/order/order-core.js");

const root = path.resolve(__dirname, "../..");
const html = fs.readFileSync(path.join(root, "account-management/order/index.html"), "utf8");
const script = fs.readFileSync(path.join(root, "account-management/order/order.js"), "utf8");
const config = fs.readFileSync(path.join(root, "account-management/order/order-config.js"), "utf8");
const backendDoc = fs.readFileSync(path.join(root, "docs/online-order-backend.md"), "utf8");
const privacy = fs.readFileSync(path.join(root, "privacy-policy/index.html"), "utf8");

test("all four allowlisted services have the confirmed monthly price and scope", () => {
  assert.deepEqual(Object.keys(core.services), ["myntra", "amazon", "flipkart", "meesho"]);
  assert.deepEqual(Object.fromEntries(Object.entries(core.services).map(([key, service]) => [key, service.amount])), {
    myntra: 5000, amazon: 3500, flipkart: 3500, meesho: 3500
  });
  for (const service of Object.values(core.services)) {
    assert.ok(service.name.includes(service.marketplace));
    assert.ok(service.scope.length > 30);
  }
});

test("selection is allowlisted and displays the matching amount and service", () => {
  for (const service of Object.values(core.services)) {
    assert.ok(html.includes(service.name + " — " + service.display + "/month"));
    assert.ok(html.includes('id="' + service.marketplace.toLowerCase() + '"') || html.includes('value="' + service.marketplace.toLowerCase() + '"'));
  }
  assert.match(script, /new URLSearchParams\(window\.location\.search\)\.get\("service"\)/);
  assert.match(script, /Object\.hasOwn\(core\.services, key\)/);
  assert.match(script, /serviceSelect\.value = supported \? key : "myntra"/);
  assert.match(script, /displayedAmount: core\.services\[data\.service\]\.amount/);
});

test("required details, consent, Indian mobile numbers, and valid international numbers are checked", () => {
  const valid = { service: "amazon", fullName: "A Person", businessName: "A Shop", whatsapp: "98765 43210", consent: true };
  assert.deepEqual(core.validate(valid), {});
  assert.equal(core.validate({ ...valid, fullName: " " }).fullName, "Enter your full name.");
  assert.equal(core.validate({ ...valid, businessName: "" }).businessName, "Enter your business or brand name.");
  assert.ok(core.validate({ ...valid, consent: false }).consent);
  assert.equal(core.isValidPhone("+44 20 7946 0958"), true);
  assert.equal(core.isValidPhone("+91 (98765) 43210"), true);
  assert.equal(core.isValidPhone("12345"), false);
  assert.equal(core.isValidPhone("+91 12345 67890"), false);
  assert.equal(core.isValidPhone("98765 43210"), true);
});

test("checkout requires a server-created Razorpay order and server-side payment verification", () => {
  assert.match(script, /order\.status !== "Payment Pending"/);
  assert.match(script, /order\.razorpayOrderId/);
  assert.match(script, /api\/payments\/verify/);
  assert.match(script, /result\.status !== "Paid"/);
  assert.match(script, /Do not pay again/);
  assert.match(backendDoc, /server-side credentials/i);
  assert.match(backendDoc, /captured/);
  assert.match(script, /if \(submitting\) return/);
  assert.match(script, /if \(serialized !== previousPayload\)[\s\S]*?idempotencyKey = crypto\.randomUUID\(\)/);
  assert.match(script, /"Idempotency-Key": idempotencyKey/);
  assert.match(script, /endpointUrl\.protocol !== "https:"/);
  assert.match(script, /endpointUrl\.origin !== "https:\/\/api\.desire2tech\.in"/);
  assert.doesNotMatch(script, /hostname\.endsWith\("\.workers\.dev"\)/);
});

test("Test Mode checkout uses only public credentials and does not store customer details in browser storage", () => {
  assert.doesNotMatch(script, /localStorage|sessionStorage|indexedDB/i);
  assert.match(script, /Secure Test Mode checkout is not configured/);
  assert.match(backendDoc, /Test Mode/);
  assert.match(html, /does not authorize recurring payments, automatic renewal or automatic debit/);
  assert.match(html, /one-time payment covers one month/);
  assert.match(config, /window\.DESIRETECH_ORDER_API_URL = "https:\/\/api\.desire2tech\.in"/);
  assert.match(config, /window\.DESIRETECH_RAZORPAY_KEY_ID = "rzp_test_[A-Za-z0-9]+"/);
  assert.doesNotMatch(config, /rzp_live_|RAZORPAY_KEY_SECRET|WEBHOOK_SECRET/i);
});

test("Test Mode config is cache-versioned and runs before the checkout client", () => {
  assert.match(html, /<script src="order-config\.js\?v=75cfbee" defer><\/script>/);
  assert.ok(html.indexOf("order-config.js?v=75cfbee") < html.indexOf("src=\"order.js\""));
  assert.ok(html.indexOf("order-core.js") < html.indexOf("src=\"order.js\""));
  assert.match(config, /window\.DESIRETECH_ORDER_API_URL = "https:\/\/api\.desire2tech\.in"/);
  assert.match(config, /window\.DESIRETECH_RAZORPAY_KEY_ID = "rzp_test_UILCBsKn6ZwFDo"/);
});

test("monthly fee terms, separate charges, and account-management-only scope are clear", () => {
  assert.match(html, /Prices shown are monthly service fees/);
  assert.match(html, /Any applicable taxes or third-party charges will be disclosed separately/);
  assert.match(html, /Service begins only after payment is verified/);
  assert.match(backendDoc, /does not authorize recurring payments|automatic renewal/i);
  for (const quoteService of ["Blinkit", "catalogue", "growth support"]) assert.match(backendDoc, new RegExp(quoteService, "i"));
});

test("page has accessible responsive form, metadata, and valid internal destinations", () => {
  assert.match(html, /<title>Account Management Order Request \| Desiretech<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/desire2tech\.in\/account-management\/order\/">/);
  assert.match(html, /<main id="main" class="order-main wrap">/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /autocomplete="organization"/);
  assert.match(html, /id="consent"[^>]*required/);
  const css = fs.readFileSync(path.join(root, "account-management/order/order.css"), "utf8");
  assert.match(css, /@media\(max-width:800px\)\s*\{[^}]*grid-template-columns:1fr/);
  assert.match(css, /@media\(max-width:560px\)/);
  assert.match(css, /:focus-visible/);
  for (const target of ["../../catalog/styles.css", "../../DESIRETECH.png", "../../catalog/desiretech-logo.png", "../styles.css", "order.css", "order-core.js", "order.js", "../", "../../services/"]) {
    assert.ok(fs.existsSync(path.resolve(root, "account-management/order", target)), `${target} exists`);
  }
  assert.match(fs.readFileSync(path.join(root, "sitemap.xml"), "utf8"), /https:\/\/desire2tech\.in\/account-management\/order\//);
});

test("order privacy notice is linked, scoped to checkout, and states the approved 90-day retention", () => {
  assert.ok(html.includes('href="/privacy-policy/">Order Request Privacy Notice'));
  assert.ok(html.includes('Please review the <a href="/privacy-policy/">Order Request Privacy Notice</a> before submitting.'));
  assert.ok(privacy.includes('canonical" href="https://desire2tech.in/privacy-policy/"'));
  assert.ok(privacy.includes("90 days from the server-created submission timestamp"));
  assert.ok(privacy.includes("regardless of payment status"));
  assert.ok(privacy.includes("Cloudflare D1"));
  assert.ok(privacy.includes("one-time payment for one month"));
  assert.ok(privacy.includes("restricted to Test Mode"));
  assert.ok(backendDoc.includes("DATA_RETENTION_DAYS=90"));
  assert.ok(backendDoc.includes("90-day retention period"));
  assert.ok(fs.existsSync(path.join(root, "privacy-policy/index.html")));
  assert.ok(fs.readFileSync(path.join(root, "sitemap.xml"), "utf8").includes("https://desire2tech.in/privacy-policy/"));
});
