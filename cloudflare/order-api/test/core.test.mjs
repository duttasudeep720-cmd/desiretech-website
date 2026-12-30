import test from "node:test";
import assert from "node:assert/strict";
import { SERVICES, normalizePhone, retentionDays, validPhone, validateOrder } from "../src/core.mjs";

function validInput(overrides = {}) {
  return {
    service: "myntra",
    displayedAmount: 5000,
    customer: {
      fullName: "A Person",
      businessName: "A Brand",
      whatsapp: "+91 98765 43210",
      email: null,
      sellerStatus: "Already selling",
      storeUrl: "https://shop.example.in",
      requirements: "Monthly account support"
    },
    consent: { accepted: true, version: "order-request-v1" },
    honeypot: "",
    ...overrides
  };
}

test("authoritative service prices are the four confirmed monthly amounts", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(SERVICES).map(([key, service]) => [key, service.amount])), {
    myntra: 5000, amazon: 3500, flipkart: 3500, meesho: 3500
  });
});

test("valid order input is normalized and contains only allowlisted business fields", () => {
  const result = validateOrder(validInput());
  assert.deepEqual(result.errors, {});
  assert.equal(result.order.amount, 5000);
  assert.equal(result.order.customer.whatsapp, "+919876543210");
  assert.equal(result.order.customer.fullName, "A Person");
  assert.equal(result.order.consentVersion, "order-request-v1");
});

test("untrusted service price, required fields, consent, seller state, and invalid phones fail validation", () => {
  assert.ok(validateOrder(validInput({ displayedAmount: 3500 })).errors.displayedAmount);
  assert.ok(validateOrder(validInput({ service: "blinkit", displayedAmount: 3500 })).errors.service);
  assert.ok(validateOrder(validInput({ service: "constructor", displayedAmount: 3500 })).errors.service);
  assert.ok(validateOrder(validInput({ consent: { accepted: false, version: "order-request-v1" } })).errors.consent);
  assert.ok(validateOrder(validInput({ customer: { ...validInput().customer, fullName: " " } })).errors.fullName);
  assert.ok(validateOrder(validInput({ customer: { ...validInput().customer, whatsapp: "12345" } })).errors.whatsapp);
  assert.ok(validateOrder(validInput({ customer: { ...validInput().customer, sellerStatus: "fake status" } })).errors.sellerStatus);
});

test("unexpected credential-like fields are rejected and phone formats are checked", () => {
  assert.ok(validateOrder(validInput({ password: "secret" })).errors.body);
  assert.ok(validateOrder(validInput({ customer: { ...validInput().customer, otp: "123456" } })).errors.customer);
  assert.equal(normalizePhone("+91 (98765) 43210"), "+919876543210");
  assert.equal(validPhone("98765 43210"), true);
  assert.equal(validPhone("+44 20 7946 0958"), true);
  assert.equal(validPhone("+91 12345 67890"), false);
});

test("only HTTPS seller URLs are accepted and field lengths are bounded", () => {
  const base = validInput();
  assert.ok(validateOrder({ ...base, customer: { ...base.customer, storeUrl: "http://shop.example.in" } }).errors.storeUrl);
  assert.ok(validateOrder({ ...base, customer: { ...base.customer, requirements: "x".repeat(2001) } }).errors.requirements);
  assert.ok(validateOrder({ ...base, customer: { ...base.customer, fullName: "x".repeat(121) } }).errors.fullName);
});

test("retention must be explicitly configured within the supported range", () => {
  assert.equal(retentionDays(undefined), null);
  assert.equal(retentionDays("0"), null);
  assert.equal(retentionDays("45"), 45);
  assert.equal(retentionDays("3651"), null);
});
