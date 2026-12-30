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

  function updateService(key) {
    const supported = Object.hasOwn(core.services, key);
    const service = supported ? core.services[key] : core.services.myntra;
    serviceSelect.value = supported ? key : "myntra";
    document.getElementById("service-marketplace").textContent = service.marketplace;
    document.getElementById("service-name").textContent = service.name;
    document.getElementById("service-price").textContent = service.display;
    document.getElementById("service-scope").textContent = service.scope;
    document.getElementById("review-service").textContent = service.name;
    document.getElementById("review-price").textContent = `${service.display}/month`;
  }
  updateService(new URLSearchParams(window.location.search).get("service"));
  serviceSelect.addEventListener("change", () => updateService(serviceSelect.value));

  function collectFields() {
    const data = { service: serviceSelect.value, consent: document.getElementById("consent").checked };
    for (const name of fields) data[name] = form.elements[name].value.trim();
    return data;
  }
  function showErrors(errors) {
    const first = Object.keys(errors)[0];
    if (!first) return false;
    const targets = { fullName: "full-name", businessName: "business-name", whatsapp: "whatsapp", service: "service", consent: "consent" };
    status.textContent = errors[first];
    document.getElementById(targets[first] || "full-name").focus();
    return true;
  }
  function showConfirmation(titleText, lines) {
    form.hidden = true;
    document.querySelector(".order-panel[aria-labelledby='service-title']").hidden = true;
    document.querySelector(".order-steps").hidden = true;
    const section = document.createElement("section");
    section.className = "order-panel order-confirmation";
    section.setAttribute("role", "status");
    section.tabIndex = -1;
    const title = document.createElement("h2");
    title.textContent = titleText;
    section.append(title);
    for (const line of lines) {
      const p = document.createElement("p");
      p.textContent = line;
      section.append(p);
    }
    document.querySelector(".order-layout").prepend(section);
    section.focus();
  }
  async function verifyPayment(endpoint, reference, payment) {
    const response = await fetch(`${endpoint}/api/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderReference: reference, ...payment })
    });
    const result = await response.json();
    if (!response.ok || result.status !== "Paid") throw new Error("Payment is not yet verified as captured.");
    return result;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    const data = collectFields();
    const errors = core.validate(data);
    if (data.email && !form.elements.email.validity.valid) errors.email = "Enter a valid email address.";
    if (data.storeUrl && !form.elements.storeUrl.validity.valid) errors.storeUrl = "Enter a valid seller URL.";
    if (showErrors(errors)) return;

    if (!window.DESIRETECH_ORDER_API_URL || !window.DESIRETECH_RAZORPAY_KEY_ID || typeof window.Razorpay !== "function") {
      status.textContent = "Secure Test Mode checkout is not configured. Your details were not sent or saved.";
      return;
    }
    let endpointUrl;
    try { endpointUrl = new URL(window.DESIRETECH_ORDER_API_URL, window.location.href); }
    catch { status.textContent = "The order service is not configured correctly. Your details were not sent or saved."; return; }
    if (endpointUrl.protocol !== "https:" || (endpointUrl.origin !== window.location.origin && !endpointUrl.hostname.endsWith(".workers.dev"))) {
      status.textContent = "The order service must use an approved HTTPS endpoint. Your details were not sent or saved.";
      return;
    }
    const endpoint = endpointUrl.origin;
    submitting = true;
    submitButton.disabled = true;
    status.textContent = "Creating your secure one-time Test Mode payment…";
    try {
      const body = {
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
      const serialized = JSON.stringify(body);
      if (serialized !== previousPayload) {
        previousPayload = serialized;
        idempotencyKey = crypto.randomUUID();
      }
      const response = await fetch(`${endpoint}/api/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: serialized
      });
      const order = await response.json();
      if (!response.ok || !order.orderReference || order.status !== "Payment Pending" || !order.razorpayOrderId) {
        throw new Error(order.error || "The payment order could not be created.");
      }
      if (order.keyId !== window.DESIRETECH_RAZORPAY_KEY_ID) throw new Error("The public test key does not match the server configuration.");
      const checkout = new window.Razorpay({
        key: order.keyId,
        order_id: order.razorpayOrderId,
        amount: order.amount,
        currency: order.currency,
        name: order.name,
        description: order.description,
        prefill: { name: data.fullName, email: data.email || undefined, contact: core.normalizePhone(data.whatsapp) },
        notes: { order_reference: order.orderReference },
        theme: { color: "#18c7d9" },
        handler: async (payment) => {
          status.textContent = "Payment submitted. Verifying captured status with the server…";
          try {
            await verifyPayment(endpoint, order.orderReference, payment);
            showConfirmation("Test payment verified.", [
              `Order reference: ${order.orderReference}`,
              "Razorpay confirmed this simulated payment as captured in Test Mode.",
              "No real money was collected. This test does not activate a service."
            ]);
          } catch {
            showConfirmation("Payment verification is pending.", [
              `Order reference: ${order.orderReference}`,
              "Do not pay again. The server has not confirmed a captured payment. Contact Desiretech with this reference if the status does not update."
            ]);
          }
        },
        modal: { ondismiss: () => {
          status.textContent = `Checkout closed. Order ${order.orderReference} remains pending; no payment success has been recorded.`;
          submitButton.disabled = false;
          submitting = false;
        } }
      });
      checkout.on("payment.failed", () => {
        status.textContent = `Payment attempt failed. Order ${order.orderReference} remains pending. You may retry checkout; no service has been activated.`;
        submitButton.disabled = false;
        submitting = false;
      });
      checkout.open();
    } catch (error) {
      status.textContent = error.message || "Checkout could not be prepared. Do not make a separate payment.";
      submitButton.disabled = false;
      submitting = false;
    }
  });
})();
