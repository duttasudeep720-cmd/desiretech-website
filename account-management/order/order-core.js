(function (root) {
  "use strict";

  const services = Object.freeze({
    myntra: Object.freeze({ marketplace: "Myntra", name: "Myntra Account Management", amount: 5000, display: "₹5,000", scope: "Ongoing support for agreed catalogue, account operations and coordination needs after seller onboarding." }),
    amazon: Object.freeze({ marketplace: "Amazon", name: "Amazon Account Management", amount: 3500, display: "₹3,500", scope: "Support for catalogue upkeep, listing operations, account tasks, issue follow-through and agreed advertising coordination." }),
    flipkart: Object.freeze({ marketplace: "Flipkart", name: "Flipkart Account Management", amount: 3500, display: "₹3,500", scope: "Help coordinate product listings, catalogue updates, routine seller operations and marketplace issue follow-through." }),
    meesho: Object.freeze({ marketplace: "Meesho", name: "Meesho Account Management", amount: 3500, display: "₹3,500", scope: "Support with product catalogue maintenance, routine account operations and performance review coordination." })
  });

  function normalizePhone(value) {
    return String(value || "").trim().replace(/[\s().-]/g, "");
  }

  function isValidPhone(value) {
    const phone = normalizePhone(value);
    if (!/^\+?\d{8,15}$/.test(phone)) return false;
    const digits = phone.replace(/^\+/, "");
    if (digits.length === 10) return /^[6-9]\d{9}$/.test(digits);
    if (digits.startsWith("91") && digits.length === 12) return /^[6-9]\d{9}$/.test(digits.slice(2));
    return phone.startsWith("+") && digits.length >= 8 && digits.length <= 15;
  }

  function validate(fields) {
    const errors = {};
    if (!String(fields.fullName || "").trim()) errors.fullName = "Enter your full name.";
    if (!String(fields.businessName || "").trim()) errors.businessName = "Enter your business or brand name.";
    if (!isValidPhone(fields.whatsapp)) errors.whatsapp = "Enter a valid mobile number, including country code if outside India.";
    if (!Object.hasOwn(services, fields.service)) errors.service = "Choose an available account management service.";
    if (!fields.consent) errors.consent = "Accept the request and payment terms to continue.";
    return errors;
  }

  const api = Object.freeze({ services, normalizePhone, isValidPhone, validate });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.DesiretechOrder = api;
})(typeof window !== "undefined" ? window : globalThis);
