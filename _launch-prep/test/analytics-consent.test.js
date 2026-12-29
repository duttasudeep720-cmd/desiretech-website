"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(__dirname, "../../analytics.js"), "utf8");

function createStorage(initial) {
  const values = new Map(Object.entries(initial || {}));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    values
  };
}

function createElement(tagName) {
  const attributes = {};
  const listeners = {};
  return {
    tagName: tagName.toUpperCase(),
    attributes,
    listeners,
    children: [],
    setAttribute(name, value) { attributes[name] = String(value); },
    getAttribute(name) { return attributes[name] || null; },
    hasAttribute(name) { return Object.hasOwn(attributes, name); },
    appendChild(child) { this.children.push(child); return child; },
    addEventListener(name, handler) { listeners[name] = handler; },
    remove() { this.removed = true; }
  };
}

function createPage(options = {}) {
  const localStorage = options.localStorage || createStorage();
  const sessionStorage = createStorage();
  const scripts = (options.existingScripts || []).map((script) => {
    const element = createElement("script");
    element.src = script.src;
    if (script.cfBeacon) element.setAttribute("data-cf-beacon", "{}");
    return element;
  });
  const headChildren = [];
  const documentListeners = {};
  let panel = null;
  const document = {
    readyState: "complete",
    head: { appendChild(element) { headChildren.push(element); return element; } },
    body: { appendChild(element) { if (element.id === "analytics-consent") panel = element; return element; } },
    createElement,
    addEventListener(name, handler) { documentListeners[name] = handler; },
    getElementById(id) { return id === "analytics-consent" && panel && !panel.removed ? panel : null; },
    querySelector(selector) {
      if (selector.includes("static.cloudflareinsights.com/beacon.min.js")) {
        return scripts.concat(headChildren).find((element) => element.src && element.src.includes("static.cloudflareinsights.com/beacon.min.js")) || null;
      }
      if (selector.includes("script[data-cf-beacon]")) {
        return scripts.concat(headChildren).find((element) => element.hasAttribute("data-cf-beacon")) || null;
      }
      const exact = selector.match(/^script\[src="([^"]+)"\]$/);
      return exact ? scripts.concat(headChildren).find((element) => element.src === exact[1]) || null : null;
    }
  };
  const window = {
    DESIRETECH_ANALYTICS_CONFIG: {
      ga4MeasurementId: "G-TEST123456",
      clarityProjectId: "test-clarity-project",
      cloudflareToken: "test-cloudflare-token",
      consentStorageKey: "desiretech_analytics_consent",
      utmStorageKey: "desiretech_utm_attribution"
    },
    localStorage,
    sessionStorage,
    location: { href: options.href || "https://desire2tech.in/", pathname: options.pathname || "/" }
  };
  vm.runInNewContext(source, { window, document, URL, Object, JSON, Date });
  return {
    window,
    document,
    localStorage,
    headChildren,
    get panel() { return panel; },
    choose(value) {
      assert.ok(panel && panel.listeners.click, "consent panel click handler should exist");
      panel.listeners.click({ target: { closest() { return { getAttribute() { return value; } }; } } });
    },
    scripts() { return scripts.concat(headChildren).filter((element) => element.tagName === "SCRIPT"); }
  };
}

function providerScripts(page) {
  return page.scripts().filter((script) => /googletagmanager\.com|clarity\.ms|static\.cloudflareinsights\.com/.test(script.src || ""));
}

test("fresh visitor sees consent panel and loads no providers", () => {
  const page = createPage();
  assert.ok(page.panel);
  assert.deepEqual(providerScripts(page), []);
});

test("Allow initializes configured providers and Cloudflare beacon as a module", () => {
  const page = createPage();
  page.choose("granted");
  const scripts = providerScripts(page);
  assert.equal(scripts.filter((script) => script.src.includes("googletagmanager.com")).length, 1);
  assert.equal(scripts.filter((script) => script.src.includes("clarity.ms")).length, 1);
  const cloudflare = scripts.filter((script) => script.src.includes("static.cloudflareinsights.com/beacon.min.js"));
  assert.equal(cloudflare.length, 1);
  assert.equal(cloudflare[0].getAttribute("type"), "module");
  assert.ok(cloudflare[0].getAttribute("data-cf-beacon"));
  assert.equal(page.localStorage.getItem("desiretech_analytics_consent"), "granted");
});

test("Deny loads no providers and remains denied after reload", () => {
  const firstPage = createPage();
  firstPage.choose("denied");
  assert.deepEqual(providerScripts(firstPage), []);
  assert.equal(firstPage.localStorage.getItem("desiretech_analytics_consent"), "denied");

  const reloadedPage = createPage({ localStorage: firstPage.localStorage });
  assert.equal(reloadedPage.panel, null);
  assert.deepEqual(providerScripts(reloadedPage), []);
});

test("saved granted consent initializes providers after reload without showing the panel", () => {
  const firstPage = createPage();
  firstPage.choose("granted");
  const reloadedPage = createPage({ localStorage: firstPage.localStorage });
  assert.equal(reloadedPage.panel, null);
  assert.equal(providerScripts(reloadedPage).length, 3);
});

test("Cloudflare beacon is not duplicated when a differently addressed beacon already exists", () => {
  const page = createPage({ existingScripts: [{
    src: "https://static.cloudflareinsights.com/beacon.min.js/test-token-path",
    cfBeacon: true
  }] });
  page.choose("granted");
  assert.equal(page.scripts().filter((script) => script.src.includes("static.cloudflareinsights.com/beacon.min.js")).length, 1);
});

test("Growth Discovery remains excluded from Clarity after consent", () => {
  const page = createPage({ pathname: "/growth-discovery/", href: "https://desire2tech.in/growth-discovery/" });
  page.choose("granted");
  assert.equal(providerScripts(page).filter((script) => script.src.includes("clarity.ms")).length, 0);
});
