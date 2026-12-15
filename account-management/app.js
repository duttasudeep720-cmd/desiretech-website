"use strict";

const ACCOUNT_TALLY_URL = "https://tally.so/r/gb5ZxD";
const notice = document.getElementById("form-notice");
const tracked = window.DesiretechTracking.makeTrackedFormUrl(
  ACCOUNT_TALLY_URL,
  "account_management",
  window.location.href,
  document.referrer
);

document.querySelectorAll("[data-tally-cta]").forEach((formLink) => {
  if (!tracked) {
    formLink.href = "#audit";
    formLink.classList.add("is-disabled");
    formLink.setAttribute("aria-disabled", "true");
    formLink.addEventListener("click", (event) => {
      event.preventDefault();
      notice.focus();
    });
    return;
  }

  formLink.href = tracked;
  formLink.classList.remove("is-disabled");
  formLink.removeAttribute("aria-disabled");
  formLink.target = "_blank";
  formLink.rel = "noopener noreferrer";
  formLink.addEventListener("click", () => {
    notice.textContent = "The Account Management Audit form is opening in a new tab. Your source and campaign tags will be included in the form URL.";
  });
});
