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
const backendDoc = fs.readFileSync(path.join(root, "docs/online-order-backend.md"), "utf8");\nconst privacy = fs.readFileSync(path.join(root, "privacy-policy/index.html"), "utf8");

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
    assert.ok(html.includes(`${service.name} — ${service.display}/month`));
    assert.ok(html.includes(`id=\"${service.marketplace.toLowerCase()}\"`) || html.includes(`value=\"${service.marketplace.toLowerCase()}\"`));
  }
  assert.match(script, /new URLSearchParams\(window\.location\.search\)\.get\("service"\)/);
  assert.match(script, /Object\.hasOwn\(core\.services, serviceKey\)/);
  assert.match(script, /serviceSelect\.value = supported \? serviceKey : "myntra"/);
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

test("only backend-confirmed requests show a server-created reference and pending status", () => {
  assert.match(script, /if \(!response\.ok \|\| !result\.orderReference \|\| !\["Payment Pending", "Awaiting Payment Instructions"\]\.includes\(result\.status\)\)/);
  assert.match(script, /Order reference: \$\{result\.orderReference\}/);
  assert.doesNotMatch(script, /orderReference\s*[:=]\s*(?:crypto|Date|Math\.random)/);
  assert.match(backendDoc, /server-generated-reference/);
  assert.match(backendDoc, /enforce idempotency/i);
  assert.match(script, /if \(submitting\) return/);
  assert.match(script, /if \(serializedBody !== previousPayload\)[\s\S]*?idempotencyKey = crypto\.randomUUID\(\)/);
  assert.match(script, /"Idempotency-Key": idempotencyKey/);
  assert.match(script, /endpointUrl\.protocol !== "https:"/);
});

test("static deployment does not store customer details or claim an unsubmitted request was received", () => {
  assert.doesNotMatch(script, /localStorage|sessionStorage|indexedDB/i);
  assert.match(script, /Online order submission is not available yet\. Your details were not sent or saved/);
  assert.match(backendDoc, /static Jekyll site to GitHub Pages/);
  assert.match(backendDoc, /no deployed or configured order API, database, private server environment/);
  assert.match(html, /No payment is collected on this page/);
  assert.match(html, /does not authorize recurring payments, automatic renewal or automatic debit/);
  assert.doesNotMatch(`${html}\n${script}`, /razorpay|cashfree|payment-sdk|payment link|upi pin/i);
  assert.match(config, /window\.DESIRETECH_ORDER_API_URL = ""/);
});

test("monthly fee terms, separate charges, and account-management-only scope are clear", () => {
  assert.match(html, /Prices shown are monthly service fees/);
  assert.match(html, /Any applicable taxes or third-party charges will be disclosed separately/);
  assert.match(html, /Your service will begin after confirmation of the engagement/);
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
  assert.ok(privacy.includes("90 days from the date of submission"));
  assert.ok(privacy.includes("Cloudflare D1"));
  assert.ok(privacy.includes("does not itself authorise a payment, recurring debit, automatic renewal or automatic charge"));
  assert.ok(backendDoc.includes("DATA_RETENTION_DAYS=90"));
  assert.ok(backendDoc.includes("90-day retention period"));
  assert.ok(fs.existsSync(path.join(root, "privacy-policy/index.html")));
  assert.ok(fs.readFileSync(path.join(root, "sitemap.xml"), "utf8").includes("https://desire2tech.in/privacy-policy/"));
});
