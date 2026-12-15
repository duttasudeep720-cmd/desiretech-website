"use strict";

const CATALOG_TALLY_URL = "https://tally.so/r/2j46oM";
const notice = document.getElementById("form-notice");
const tracked = window.DesiretechTracking.makeTrackedFormUrl(
  CATALOG_TALLY_URL,
  "cataloging",
  window.location.href,
  document.referrer
);

document.querySelectorAll("[data-tally-cta]").forEach((formLink) => {
  if (!tracked) {
    formLink.href = "#request";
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
    notice.textContent = "The Cataloging Enquiry form is opening in a new tab. Your source and campaign tags will be included in the form URL.";
  });
});
