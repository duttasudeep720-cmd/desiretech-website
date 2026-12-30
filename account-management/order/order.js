(function () {
  "use strict";

  const core = window.DesiretechOrder;
  const form = document.getElementById("order-form");
  const serviceSelect = document.getElementById("service");
  const status = document.getElementById("submit-status");
  const submitButton = document.getElementById("submit-order");
  const fields = ["fullName", "businessName", "whatsapp", "email", "sellerStatus", "storeUrl", "requirements", "companyWebsite"];
  let submitting = false;
  let previousPayload = "";
  let idempotencyKey = "";

  function updateService(serviceKey) {
    const supported = Object.hasOwn(core.services, serviceKey);
    const service = supported ? core.services[serviceKey] : core.services.myntra;
    serviceSelect.value = supported ? serviceKey : "myntra";
    document.getElementById("service-marketplace").textContent = service.marketplace;
    document.getElementById("service-name").textContent = service.name;
    document.getElementById("service-price").textContent = service.display;
    document.getElementById("service-scope").textContent = service.scope;
    document.getElementById("review-service").textContent = service.name;
    document.getElementById("review-price").textContent = `${service.display}/month`;
  }

  const requestedService = new URLSearchParams(window.location.search).get("service");
  updateService(requestedService);
  serviceSelect.addEventListener("change", () => updateService(serviceSelect.value));

  function collectFields() {
    const result = { service: serviceSelect.value, consent: document.getElementById("consent").checked };
    for (const name of fields) result[name] = form.elements[name].value.trim();
    return result;
  }

  function showErrors(errors) {
    const first = Object.keys(errors)[0];
    if (!first) return false;
    const targets = { fullName: "full-name", businessName: "business-name", whatsapp: "whatsapp", service: "service", consent: "consent" };
    status.textContent = errors[first];
    document.getElementById(targets[first] || "full-name").focus();
    return true;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    const data = collectFields();
    const errors = core.validate(data);
    if (data.email && !form.elements.email.validity.valid) errors.email = "Enter a valid email address.";
    if (data.storeUrl && !form.elements.storeUrl.validity.valid) errors.storeUrl = "Enter a valid seller URL.";
    if (showErrors(errors)) return;

    const endpoint = window.DESIRETECH_ORDER_API_URL;
    if (!endpoint) {
      status.textContent = "Online order submission is not available yet. Your details were not sent or saved. Please contact Desiretech on WhatsApp to discuss the service.";
      return;
    }
    let endpointUrl;
    try {
      endpointUrl = new URL(endpoint, window.location.href);
    } catch (error) {
      status.textContent = "The order service is not configured correctly. Your details were not sent or saved.";
      return;
    }
    if (endpointUrl.protocol !== "https:") {
      status.textContent = "The order service must use HTTPS. Your details were not sent or saved.";
      return;
    }

    submitting = true;
    submitButton.disabled = true;
    status.textContent = "Submitting your service request securely…";
    try {
      const requestBody = {
        service: data.service,
        displayedAmount: core.services[data.service].amount,
        customer: {
          fullName: data.fullName,
          businessName: data.businessName,
          whatsapp: core.normalizePhone(data.whatsapp),
          email: data.email || null,
          sellerStatus: data.sellerStatus || null,
          storeUrl: data.storeUrl || null,
          requirements: data.requirements || null
        },
        consent: { accepted: true, version: "order-request-v1" },
        honeypot: data.companyWebsite
      };
      const serializedBody = JSON.stringify(requestBody);
      if (serializedBody !== previousPayload) {
        previousPayload = serializedBody;
        idempotencyKey = crypto.randomUUID();
      }
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: serializedBody
      });
      const result = await response.json();
      if (!response.ok || !result.orderReference || !["Payment Pending", "Awaiting Payment Instructions"].includes(result.status)) {
        throw new Error("The order service did not confirm this request.");
      }
      form.hidden = true;
      document.querySelector(".order-panel[aria-labelledby='service-title']").hidden = true;
      document.querySelector(".order-steps").hidden = true;
      const confirmation = document.createElement("section");
      confirmation.className = "order-panel order-confirmation";
      confirmation.setAttribute("role", "status");
      confirmation.tabIndex = -1;
      const title = document.createElement("h2");
      title.textContent = "Your order request has been received.";
      const reference = document.createElement("p");
      reference.textContent = `Order reference: ${result.orderReference}`;
      const next = document.createElement("p");
      next.textContent = "Our team will contact you with the next steps and payment instructions. Your service will begin after confirmation of the engagement.";
      const pending = document.createElement("p");
      pending.textContent = `Status: ${result.status}. No payment has been made or authorized.`;
      confirmation.append(title, reference, next, pending);
      document.querySelector(".order-layout").prepend(confirmation);
      confirmation.focus?.();
    } catch (error) {
      status.textContent = "We could not confirm your request. It may not have been received. Please try again later or contact Desiretech on WhatsApp.";
      submitButton.disabled = false;
    } finally {
      submitting = false;
    }
  });
})();
