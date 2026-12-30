export const SERVICES = Object.freeze({
  myntra: Object.freeze({ name: "Myntra Account Management", amount: 5000 }),
  amazon: Object.freeze({ name: "Amazon Account Management", amount: 3500 }),
  flipkart: Object.freeze({ name: "Flipkart Account Management", amount: 3500 }),
  meesho: Object.freeze({ name: "Meesho Account Management", amount: 3500 })
});

const CUSTOMER_FIELDS = new Set(["fullName", "businessName", "whatsapp", "email", "sellerStatus", "storeUrl", "requirements"]);
const SELLER_STATUSES = new Set(["", "Already selling", "Registered, not yet selling", "Not yet registered", "Prefer to discuss"]);
const CONSENT_VERSION = "order-request-v1";

function text(value) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "";
}

export function normalizePhone(value) {
  return text(value).replace(/[\s().-]/g, "");
}

export function validPhone(value) {
  const phone = normalizePhone(value);
  if (!/^\+?\d{8,15}$/.test(phone)) return false;
  const digits = phone.replace(/^\+/, "");
  if (digits.length === 10) return /^[6-9]\d{9}$/.test(digits);
  if (digits.startsWith("91") && digits.length === 12) return /^[6-9]\d{9}$/.test(digits.slice(2));
  return phone.startsWith("+") && digits.length >= 8 && digits.length <= 15;
}

function optionalText(value, max, field, errors) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    errors[field] = `${field} must be text.`;
    return null;
  }
  const clean = text(value);
  if (clean.length > max) errors[field] = `${field} is too long.`;
  return clean || null;
}

export function validateOrder(input) {
  const errors = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return { errors: { body: "A JSON object is required." } };
  const allowedTop = new Set(["service", "displayedAmount", "customer", "consent", "honeypot"]);
  if (Object.keys(input).some((key) => !allowedTop.has(key))) errors.body = "Unexpected request field.";
  const service = Object.hasOwn(SERVICES, input.service) ? SERVICES[input.service] : undefined;
  if (!service) errors.service = "Choose a supported account management service.";
  if (!Number.isInteger(input.displayedAmount) || !service || input.displayedAmount !== service.amount) errors.displayedAmount = "The selected service fee does not match the current price.";
  if (text(input.honeypot)) errors.spam = "Request could not be accepted.";
  if (!input.customer || typeof input.customer !== "object" || Array.isArray(input.customer)) {
    errors.customer = "Customer details are required.";
    return { errors };
  }
  if (Object.keys(input.customer).some((key) => !CUSTOMER_FIELDS.has(key))) errors.customer = "Unexpected customer field.";
  const customer = input.customer;
  const fullName = text(customer.fullName);
  const businessName = text(customer.businessName);
  if (!fullName || fullName.length > 120) errors.fullName = "Enter a name up to 120 characters.";
  if (!businessName || businessName.length > 160) errors.businessName = "Enter a business name up to 160 characters.";
  const whatsapp = normalizePhone(customer.whatsapp);
  if (!validPhone(whatsapp)) errors.whatsapp = "Enter a valid mobile number.";
  const email = optionalText(customer.email, 254, "email", errors);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid email address.";
  const sellerStatus = optionalText(customer.sellerStatus, 40, "sellerStatus", errors) || "";
  if (!SELLER_STATUSES.has(sellerStatus)) errors.sellerStatus = "Choose a supported seller status.";
  const storeUrl = optionalText(customer.storeUrl, 2048, "storeUrl", errors);
  if (storeUrl) {
    try {
      if (new URL(storeUrl).protocol !== "https:") errors.storeUrl = "The seller URL must use HTTPS.";
    } catch {
      errors.storeUrl = "Enter a valid HTTPS seller URL.";
    }
  }
  const requirements = optionalText(customer.requirements, 2000, "requirements", errors);
  if (!input.consent || input.consent.accepted !== true || input.consent.version !== CONSENT_VERSION) errors.consent = "The current order request consent is required.";
  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    order: {
      service: input.service,
      amount: service.amount,
      customer: { fullName, businessName, whatsapp, email, sellerStatus: sellerStatus || null, storeUrl, requirements },
      consentVersion: CONSENT_VERSION
    }
  };
}

export function retentionDays(value) {
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= 3650 ? days : null;
}
