"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const pagePath = path.join(root, "services/index.html");
const html = fs.readFileSync(pagePath, "utf8");
const expectedServices = [
  {
    id: "myntra-card",
    destination: "https://desire2tech.in/myntra-seller-services/",
    message: "Hi Desiretech, I'm interested in Myntra seller onboarding. Please share the requirements and next steps."
  },
  {
    id: "blinkit-card",
    destination: "https://desire2tech.in/blinkit-seller-services/",
    message: "Hi Desiretech, I'm interested in Blinkit brand onboarding. Please share the requirements and quotation process."
  },
  {
    id: "account-card",
    destination: "https://desire2tech.in/account-management/",
    message: "Hi Desiretech, I'm interested in marketplace account management. Please share your services and pricing."
  },
  {
    id: "catalogue-card",
    destination: "https://desire2tech.in/catalog/",
    message: "Hi Desiretech, I need catalogue and listing optimization support. Please share the details."
  },
  {
    id: "growth-card",
    destination: "https://desire2tech.in/growth-discovery/",
    message: "Hi Desiretech, I'm interested in marketplace advertising and growth support. Please contact me with the next steps."
  }
];

function cardById(id) {
  const card = [...html.matchAll(/<article\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/article>/g)]
    .find((match) => match[1] === id);
  assert.ok(card, `service card ${id} should exist`);
  return card[2];
}

test("catalogue includes the five requested service cards and destinations", () => {
  const cards = [...html.matchAll(/<article\b[^>]*class="service-card[^\"]*"[^>]*>/g)];
  assert.equal(cards.length, 5);

  for (const service of expectedServices) {
    const card = cardById(service.id);
    assert.ok(card.includes(service.destination), `${service.id} should link to its existing service page`);
  }
});

test("each service card has its own contextual WhatsApp message", () => {
  for (const service of expectedServices) {
    const card = cardById(service.id);
    const link = card.match(/href="(https:\/\/wa\.me\/918310747603\?text=[^"]+)"/);
    assert.ok(link, `${service.id} should have a WhatsApp link for the business number`);
    assert.equal(decodeURIComponent(new URL(link[1]).searchParams.get("text")), service.message);
  }
});

test("page has unique SEO metadata and structured data for the service list", () => {
  assert.match(html, /<title>Marketplace Services &amp; Growth Support \| Desiretech<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]+">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/desire2tech\.in\/services\/">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/desire2tech\.in\/services\/">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);

  const jsonLd = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(jsonLd, "page should include JSON-LD structured data");
  const graph = JSON.parse(jsonLd[1])["@graph"];
  assert.ok(graph.some((item) => item["@type"] === "Organization"));
  assert.ok(graph.some((item) => item["@type"] === "BreadcrumbList"));
  assert.ok(graph.some((item) => item["@type"] === "FAQPage"));
  const list = graph.find((item) => item["@type"] === "ItemList");
  assert.equal(list.numberOfItems, 5);
  assert.equal(graph.filter((item) => item["@type"] === "Service").length, 5);

  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, "HTML ids should be unique");
  const sitemap = fs.readFileSync(path.join(root, "sitemap.xml"), "utf8");
  assert.match(sitemap, /<loc>https:\/\/desire2tech\.in\/services\/<\/loc>/);
});

test("all local assets, stylesheet, and same-site links resolve", () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  const attributes = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((match) => match[1]);

  for (const value of attributes) {
    if (value.startsWith("#")) {
      assert.ok(ids.has(value.slice(1)), `fragment ${value} should target an existing id`);
      continue;
    }
    if (value.startsWith("/")) {
      const rootPath = decodeURIComponent(value.split("#")[0]);
      const filePath = rootPath === "/"
        ? path.join(root, "index.html")
        : path.join(root, rootPath.slice(1), rootPath.endsWith("/") ? "index.html" : "");
      assert.ok(fs.existsSync(filePath), `root-relative link ${value} should resolve`);
      continue;
    }
    if (/^(?:https?:|mailto:|tel:|data:)/i.test(value)) {
      if (value.startsWith("https://desire2tech.in/")) {
        const urlPath = decodeURIComponent(new URL(value).pathname);
        const filePath = urlPath === "/"
          ? path.join(root, "index.html")
          : path.join(root, urlPath.slice(1), "index.html");
        assert.ok(fs.existsSync(filePath), `same-site link ${value} should resolve`);
      }
      continue;
    }
    const localPath = path.resolve(path.dirname(pagePath), value.split("#")[0]);
    assert.ok(localPath.startsWith(root + path.sep), `local path ${value} should stay inside the repository`);
    const filePath = value.endsWith("/") ? path.join(localPath, "index.html") : localPath;
    assert.ok(fs.existsSync(filePath), `local asset ${value} should exist`);
  }
});

test("page sections and responsive accessibility support are present", () => {
  for (const sectionId of ["services", "how-it-works", "faq"]) {
    assert.match(html, new RegExp(`id="${sectionId}"`));
  }
  assert.equal([...html.matchAll(/<h1\b/g)].length, 1, "page should have one main heading");
  assert.match(html, /class="skip-link" href="#main"/);
  assert.match(html, /<main id="main">/);
  assert.doesNotMatch(html, /href="tel:/i, "WhatsApp remains the primary conversion path");
  assert.match(html, /<script defer src="\.\.\/analytics-config\.js"><\/script>/);
  assert.match(html, /<script defer src="\.\.\/analytics\.js"><\/script>/);

  const css = fs.readFileSync(path.join(root, "services/styles.css"), "utf8");
  assert.match(css, /:focus-visible/);
  assert.match(css, /@media\s*\(max-width:\s*680px\)/);
  assert.match(css, /@media\s*\(max-width:\s*900px\)/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /@media\s*\(max-width:\s*680px\)[\s\S]*?\.mobile-cta\s*\{[^}]*position:\s*fixed/s);
});
