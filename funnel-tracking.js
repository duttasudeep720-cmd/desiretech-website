(function (root) {
  "use strict";

  function makeLeadId(prefix, uuid) {
    let value = uuid;
    if (!value) {
      try { value = root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : ""; } catch (_) { value = ""; }
    }
    if (!value) value = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    return `${prefix}-${value}`;
  }

  function makeTrackedFormUrl(formUrl, service, pageUrl, referrer, leadId) {
    let url;
    try { url = new URL(formUrl); } catch (_) { return null; }
    if (url.protocol !== "https:" || !["tally.so", "www.tally.so"].includes(url.hostname.toLowerCase())) return null;
    if (!/^\/r\/[A-Za-z0-9]+\/?$/.test(url.pathname)) return null;

    let page;
    try { page = new URL(pageUrl); } catch (_) { return null; }
    const sourceParams = page.searchParams;
    let referrerOrigin = "";
    try { referrerOrigin = referrer ? new URL(referrer).origin : ""; } catch (_) { referrerOrigin = ""; }
    const hidden = {
      lead_id: leadId || makeLeadId(service === "cataloging" ? "CAT" : "AM"),
      service,
      source: sourceParams.get("source") || sourceParams.get("utm_source") || "website",
      campaign: sourceParams.get("campaign") || sourceParams.get("utm_campaign") || "",
      utm_source: sourceParams.get("utm_source") || "",
      utm_medium: sourceParams.get("utm_medium") || "",
      utm_campaign: sourceParams.get("utm_campaign") || "",
      utm_content: sourceParams.get("utm_content") || "",
      utm_term: sourceParams.get("utm_term") || "",
      landing_page: page.pathname,
      referrer: referrerOrigin
    };
    for (const [key, value] of Object.entries(hidden)) url.searchParams.set(key, value);
    return url.href;
  }

  const api = Object.freeze({ makeLeadId, makeTrackedFormUrl });
  root.DesiretechTracking = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
