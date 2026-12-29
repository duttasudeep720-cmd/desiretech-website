(function () {
  "use strict";

  var config = window.DESIRETECH_ANALYTICS_CONFIG || {};
  var consentKey = config.consentStorageKey || "desiretech_analytics_consent";
  var utmKey = config.utmStorageKey || "desiretech_utm_attribution";
  var utmNames = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
  var consent = readStorage("localStorage", consentKey);

  function readStorage(storageName, key) {
    try { return window[storageName].getItem(key); } catch (_) { return null; }
  }
  function writeStorage(storageName, key, value) {
    try { window[storageName].setItem(key, value); } catch (_) {}
  }
  function readAttribution() {
    try { return JSON.parse(readStorage("sessionStorage", utmKey) || "{}"); } catch (_) { return {}; }
  }
  function captureAttribution() {
    var current = new URL(window.location.href);
    var incoming = {};
    utmNames.forEach(function (name) {
      var value = current.searchParams.get(name);
      if (value) incoming[name] = value.slice(0, 200);
    });
    var stored = readAttribution();
    if (Object.keys(incoming).length) {
      if (!Object.keys(stored).length) incoming.landing_page = current.pathname;
      stored = Object.assign({}, stored, incoming);
      writeStorage("sessionStorage", utmKey, JSON.stringify(stored));
    }
    return stored;
  }
  var attribution = captureAttribution();

  function providerConfigured(value, placeholder) {
    return typeof value === "string" && value.trim() && value.indexOf(placeholder) === -1;
  }
  function loadScript(src, attrs) {
    if (document.querySelector('script[src="' + src + '"]')) return;
    var script = document.createElement("script");
    script.async = true;
    script.src = src;
    Object.keys(attrs || {}).forEach(function (key) { script.setAttribute(key, attrs[key]); });
    document.head.appendChild(script);
  }
  function loadCloudflareBeacon() {
    if (!providerConfigured(config.cloudflareToken, "YOUR_CLOUDFLARE_BEACON_TOKEN")) return;
    if (window.__desiretechCloudflareBeaconInitialized) return;
    var existingBeacon = document.querySelector('script[src*="static.cloudflareinsights.com/beacon.min.js"], script[data-cf-beacon]');
    if (existingBeacon) {
      window.__desiretechCloudflareBeaconInitialized = true;
      return;
    }
    window.__desiretechCloudflareBeaconInitialized = true;
    loadScript("https://static.cloudflareinsights.com/beacon.min.js", {
      type: "module",
      "data-cf-beacon": JSON.stringify({ token: config.cloudflareToken })
    });
  }
  function enableProviders() {
    if (providerConfigured(config.ga4MeasurementId, "XXXXXXXXXX")) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
      window.gtag("js", new Date());
      window.gtag("config", config.ga4MeasurementId, { send_page_view: false });
      loadScript("https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(config.ga4MeasurementId));
      track("page_view", { page_path: window.location.pathname });
    }
    if (window.location.pathname.indexOf("/growth-discovery/") === -1 && providerConfigured(config.clarityProjectId, "YOUR_CLARITY_PROJECT_ID")) {
      (function (w, d, id) {
        if (w.clarity) return;
        var q = function () { q.q.push(arguments); };
        q.q = [];
        w.clarity = q;
        var s = d.createElement("script");
        s.async = true;
        s.src = "https://www.clarity.ms/tag/" + encodeURIComponent(id);
        d.head.appendChild(s);
      })(window, document, config.clarityProjectId);
    }
    loadCloudflareBeacon();
  }
  function track(name, details) {
    if (consent !== "granted") return;
    var payload = Object.assign({ page_path: window.location.pathname }, attribution, details || {});
    if (typeof window.gtag === "function") window.gtag("event", name, payload);
  }
  function marketplaceFor(href, text) {
    var value = (href + " " + text).toLowerCase();
    if (value.indexOf("myntra") !== -1) return "myntra";
    if (value.indexOf("blinkit") !== -1) return "blinkit";
    if (value.indexOf("account-management") !== -1 || value.indexOf("account management") !== -1) return "account_management";
    return "";
  }
  document.addEventListener("click", function (event) {
    var link = event.target.closest && event.target.closest("a[href]");
    if (!link) return;
    var href = link.getAttribute("href") || "";
    if (/^https?:\/\/(?:wa\.me|api\.whatsapp\.com)\//i.test(href)) {
      track("whatsapp_click", { link_domain: "whatsapp" });
      return;
    }
    if (link.hasAttribute("data-tally-cta")) {
      track("contact_form_cta_click", { form_provider: "tally", service: marketplaceFor(href, "") || "cataloging" });
      return;
    }
    var service = marketplaceFor(href, "");
    if (service) track("service_cta_click", { service: service });
  });
  document.addEventListener("submit", function (event) {
    var form = event.target;
    if (!form || form.tagName !== "FORM") return;
    track("contact_form_submit", { form_id: form.id || "contact", service: marketplaceFor(window.location.pathname, "") || "general" });
  }, true);

  function showConsent() {
    if (consent === "granted" || consent === "denied" || document.getElementById("analytics-consent")) return;
    var panel = document.createElement("aside");
    panel.id = "analytics-consent";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Analytics preferences");
    var style = document.createElement("style");
    style.textContent = "#analytics-consent{position:fixed;z-index:10000;left:16px;right:16px;bottom:16px;max-width:760px;margin:auto;padding:18px 20px;background:#0b1730;color:#e8eef7;border:1px solid rgba(255,255,255,.2);border-radius:14px;box-shadow:0 8px 32px rgba(0,0,0,.35);font:14px/1.5 system-ui,sans-serif;display:flex;align-items:center;gap:20px;justify-content:space-between}#analytics-consent p{margin:4px 0 0;color:#c5d0e0}#analytics-consent .analytics-consent-actions{display:flex;gap:8px;flex:none}#analytics-consent button{padding:9px 13px;border:1px solid #9fb0c6;border-radius:22px;background:transparent;color:#fff;font:600 13px system-ui,sans-serif;cursor:pointer}#analytics-consent button[data-choice=granted]{background:#22c3d8;color:#06121b;border-color:#22c3d8}@media(max-width:620px){#analytics-consent{display:block}#analytics-consent .analytics-consent-actions{margin-top:12px;justify-content:flex-end}}";
    document.head.appendChild(style);
    panel.innerHTML = '<div><strong>Help us improve Desiretech</strong><p>Optional analytics help us understand visits and service interest. They start only if you allow them. We do not send form answers or WhatsApp messages to analytics.</p></div><div class="analytics-consent-actions"><button type="button" data-choice="denied">Decline</button><button type="button" data-choice="granted">Allow analytics</button></div>';
    document.body.appendChild(panel);
    panel.addEventListener("click", function (event) {
      var button = event.target.closest("button[data-choice]");
      if (!button) return;
      consent = button.getAttribute("data-choice");
      writeStorage("localStorage", consentKey, consent);
      panel.remove();
      if (consent === "granted") enableProviders();
    });
  }
  if (consent === "granted") enableProviders();
  else if (consent !== "denied") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", showConsent, { once: true });
    else showConsent();
  }
})();
