"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeLeadId, makeTrackedFormUrl } = require("../../funnel-tracking");

test("creates a service-specific lead id", () => {
  assert.equal(makeLeadId("CAT", "synthetic-id"), "CAT-synthetic-id");
});

test("preserves UTMs and page attribution without transmitting form answers", () => {
  const result = new URL(makeTrackedFormUrl(
    "https://tally.so/r/Ab12Cd",
    "cataloging",
    "https://desire2tech.in/catalog/?utm_source=instagram&utm_medium=organic&utm_campaign=summer&utm_content=reel&utm_term=listing&source=social",
    "https://instagram.com/",
    "CAT-test-0001"
  ));
  assert.equal(result.origin, "https://tally.so");
  assert.equal(result.searchParams.get("service"), "cataloging");
  assert.equal(result.searchParams.get("source"), "social");
  assert.equal(result.searchParams.get("campaign"), "summer");
  assert.equal(result.searchParams.get("utm_source"), "instagram");
  assert.equal(result.searchParams.get("utm_medium"), "organic");
  assert.equal(result.searchParams.get("utm_campaign"), "summer");
  assert.equal(result.searchParams.get("utm_content"), "reel");
  assert.equal(result.searchParams.get("utm_term"), "listing");
  assert.equal(result.searchParams.get("landing_page"), "/catalog/");
  assert.equal(result.searchParams.get("referrer"), "https://instagram.com");
  assert.equal(result.searchParams.get("lead_id"), "CAT-test-0001");
  assert.equal(result.searchParams.has("email"), false);
  assert.equal(result.searchParams.has("phone"), false);
});

test("defaults source and campaign cleanly when there are no UTM parameters", () => {
  const result = new URL(makeTrackedFormUrl("https://tally.so/r/Ab12Cd", "account_management", "https://desire2tech.in/account-management/", "", "AM-test-0002"));
  assert.equal(result.searchParams.get("source"), "website");
  assert.equal(result.searchParams.get("campaign"), "");
  assert.equal(result.searchParams.get("service"), "account_management");
});

test("refuses non-HTTPS, external domains, and unexpected Tally paths", () => {
  const page = "https://desire2tech.in/catalog/";
  assert.equal(makeTrackedFormUrl("http://tally.so/r/Ab12Cd", "cataloging", page, ""), null);
  assert.equal(makeTrackedFormUrl("https://not-tally.example/r/Ab12Cd", "cataloging", page, ""), null);
  assert.equal(makeTrackedFormUrl("https://tally.so/embed/Ab12Cd", "cataloging", page, ""), null);
});

test("each funnel CTA points to its own published Tally form", () => {
  const root = path.resolve(__dirname, "../..");
  const mappings = [
    ["catalog/index.html", "catalog/app.js", "https://tally.so/r/2j46oM"],
    ["account-management/index.html", "account-management/app.js", "https://tally.so/r/gb5ZxD"]
  ];

  for (const [htmlFile, appFile, expectedUrl] of mappings) {
    const html = fs.readFileSync(path.join(root, htmlFile), "utf8");
    const app = fs.readFileSync(path.join(root, appFile), "utf8");
    assert.match(app, new RegExp(expectedUrl.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")));
    assert.doesNotMatch(html, /aria-disabled\s*=\s*["']true["']/i);
    assert.doesNotMatch(html, /class\s*=\s*["'][^"']*is-disabled/i);
    assert.match(html, new RegExp(`<a\\b(?=[^>]*data-tally-cta)(?=[^>]*href=["']${expectedUrl.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}["'])(?=[^>]*target=["']_blank["'])(?=[^>]*rel=["']noopener noreferrer["'])[^>]*>`, "i"));
  }
});
