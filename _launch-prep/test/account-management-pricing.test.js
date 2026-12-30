"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const accountHtml = fs.readFileSync(path.join(root, "account-management/index.html"), "utf8");
const servicesHtml = fs.readFileSync(path.join(root, "services/index.html"), "utf8");
const expectedPrices = [
  {
    marketplace: "Myntra",
    service: "Myntra Account Management",
    amount: "₹5,000",
    message: "Hi Desiretech, I am interested in Myntra Account Management at ₹5,000 per month. Please share the service scope and next steps."
  },
  {
    marketplace: "Amazon",
    service: "Amazon Account Management",
    amount: "₹3,500",
    message: "Hi Desiretech, I am interested in Amazon Account Management at ₹3,500 per month. Please share the service scope and next steps."
  },
  {
    marketplace: "Flipkart",
    service: "Flipkart Account Management",
    amount: "₹3,500",
    message: "Hi Desiretech, I am interested in Flipkart Account Management at ₹3,500 per month. Please share the service scope and next steps."
  },
  {
    marketplace: "Meesho",
    service: "Meesho Account Management",
    amount: "₹3,500",
    message: "Hi Desiretech, I am interested in Meesho Account Management at ₹3,500 per month. Please share the service scope and next steps."
  }
];

function pricingCard(marketplace) {
  const cards = [...accountHtml.matchAll(/<article\b[^>]*class="pricing-card"[^>]*>([\s\S]*?)<\/article>/g)];
  const found = cards.find((match) => match[1].includes(`class="pricing-marketplace">${marketplace}<`));
  assert.ok(found, `${marketplace} pricing card should exist`);
  return found[1];
}

test("four account management cards show the confirmed monthly prices", () => {
  const cards = [...accountHtml.matchAll(/<article\b[^>]*class="pricing-card"/g)];
  assert.equal(cards.length, 4);

  for (const price of expectedPrices) {
    const card = pricingCard(price.marketplace);
    assert.match(card, new RegExp(`<h3[^>]*>${price.service}<\\/h3>`));
    assert.match(card, new RegExp(`<span>${price.amount.replace(/[₹,]/g, "\\$&")}<\\/span><span class="pricing-period">\\/month<\\/span>`));
    assert.match(card, /<p class="pricing-description">[^<]+<\/p>/);
  }
});

test("each pricing card opens WhatsApp with the right number and distinct prefilled message", () => {
  const messages = new Set();
  for (const price of expectedPrices) {
    const card = pricingCard(price.marketplace);
    const link = card.match(/href="(https:\/\/wa\.me\/918310747603\?text=[^"]+)"/);
    assert.ok(link, `${price.marketplace} should use the business WhatsApp number`);
    const message = new URL(link[1]).searchParams.get("text");
    assert.equal(message, price.message);
    messages.add(message);
  }
  assert.equal(messages.size, 4);
});

test("pricing terms and FAQ structured data state the monthly fees consistently", () => {
  const terms = "Prices shown are monthly service fees. Final scope, responsibilities, working arrangements and applicable terms will be confirmed before the engagement begins.";
  assert.ok(accountHtml.includes(`<p class="pricing-terms">${terms}</p>`));

  const jsonLd = accountHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(jsonLd);
  const graph = JSON.parse(jsonLd[1])["@graph"];
  assert.ok(graph.some((item) => item["@type"] === "Organization" && item.name === "DESIRETECH SOLUTIONS PRIVATE LIMITED"));
  const faq = graph.find((item) => item["@type"] === "FAQPage");
  const pricingAnswer = faq.mainEntity.find((item) => item.name === "How much does monthly account management cost?").acceptedAnswer.text;
  for (const price of expectedPrices) {
    assert.ok(pricingAnswer.includes(`${price.service} is ${price.amount} per month`));
  }
  assert.doesNotMatch(pricingAnswer, /depends on the marketplaces|receive a proposal/i);
});

test("services overview lists all four fees without changing the five service destinations", () => {
  const accountCard = servicesHtml.match(/<article class="service-card" id="account-card">([\s\S]*?)<\/article>/)?.[1];
  assert.ok(accountCard);
  assert.match(accountCard, /href="https:\/\/desire2tech\.in\/account-management\/"/);
  assert.equal((accountCard.match(/class="engagement-price-list"/g) || []).length, 1);

  for (const price of expectedPrices) {
    const row = new RegExp(`<li><span>${price.marketplace}<\\/span><strong>${price.amount.replace(/[₹,]/g, "\\$&")}\\/month<\\/strong><\\/li>`);
    assert.match(accountCard, row);
  }

  for (const id of ["myntra-card", "blinkit-card", "catalogue-card", "growth-card"]) {
    const card = servicesHtml.match(new RegExp(`<article class="service-card[^\"]*" id="${id}">([\\s\\S]*?)<\\/article>`))?.[1];
    assert.ok(card, `${id} should remain present`);
    assert.doesNotMatch(card, /₹\s?[\d,]+|\d[\d,]*\s*\/month/, `${id} should not receive account management pricing`);
  }
  assert.match(servicesHtml, /href="https:\/\/desire2tech\.in\/myntra-seller-services\/"/);
  assert.match(servicesHtml, /href="https:\/\/desire2tech\.in\/blinkit-seller-services\/"/);
  assert.match(servicesHtml, /href="https:\/\/desire2tech\.in\/catalog\/"/);
  assert.match(servicesHtml, /href="https:\/\/desire2tech\.in\/growth-discovery\/"/);
});

test("pricing cards use a responsive single-column mobile layout and visible focus", () => {
  const css = fs.readFileSync(path.join(root, "account-management/styles.css"), "utf8");
  assert.match(css, /\.pricing-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2/);
  assert.match(css, /@media\s*\(max-width:\s*600px\)[\s\S]*?\.pricing-grid\s*\{[^}]*grid-template-columns:\s*1fr/);
  assert.match(css, /:focus-visible/);
});
