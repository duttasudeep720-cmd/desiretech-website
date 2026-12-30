# Account management order backend and Razorpay Test Mode checkout

## Payment scope

This phase supports only a **one-time payment for one month** of one of the four fixed-price account-management services: Myntra ₹5,000; Amazon, Flipkart and Meesho ₹3,500 each. Razorpay is restricted to Test Mode. Test transactions are simulated and do not move real money.

There are no subscriptions, recurring debits, automatic renewals, live credentials, live payments, automatic service activation, or email/WhatsApp automation. Quote/enquiry services remain outside checkout: Myntra Seller Onboarding, Blinkit Brand Onboarding, Catalogue & Listing Optimization, and Marketplace Advertising & Growth Support.

## Payment verification boundary

- The Worker is authoritative for service, amount and INR currency. Browser-supplied amount is only a mismatch check.
- The Worker creates a Razorpay Order using server-side credentials and passes the resulting order ID to Standard Checkout.
- Checkout's success callback is not proof of payment. The Worker verifies the HMAC signature using the order ID stored in D1, then fetches the payment from Razorpay and requires matching order ID, INR amount and `captured` status before setting the order to `Paid`.
- The webhook endpoint verifies the HMAC signature over the exact raw request body using the webhook secret. Only a valid `order.paid` event with a captured payment matching a known order and exact INR amount can update the order.
- A pending, failed, dismissed, merely authorised, mismatched or unverifiable payment is never marked Paid. No service is automatically activated.
- Public Checkout key ID is not a secret. Key secret and webhook secret are Worker secrets only; never commit or expose them in browser code, configuration files, chat, logs or URLs.
- Duplicate order submissions reuse the stored Razorpay order ID. Checkout verification is idempotent for the same already-paid payment. Webhook event IDs are recorded for deduplication.

## Test Mode configuration prerequisites

The Worker refuses payment creation unless `RAZORPAY_MODE=test`, the key ID begins with `rzp_test_`, and both server secrets are configured. Required Worker variables/secrets:

- `RAZORPAY_MODE=test`
- `RAZORPAY_KEY_ID` (Test Mode public key ID)
- `RAZORPAY_KEY_SECRET` (Worker secret)
- `RAZORPAY_WEBHOOK_SECRET` (Worker secret)
- Existing `ORDERS_DB`, `DATA_RETENTION_DAYS=90`, `ORDER_HASH_SECRET` and approved `ALLOWED_ORIGINS`

Apply `migrations/0001_initial.sql` to a new database, then `migrations/0002_razorpay_test_mode.sql`. If migration 0001 has already been applied, apply only migration 0002.

After a separately approved Test Mode deployment, configure the public browser values `window.DESIRETECH_ORDER_API_URL` and `window.DESIRETECH_RAZORPAY_KEY_ID`. The key ID must match the server-side Test Mode key. Keep both blank while the Worker is inactive.

Configure a separate Test Mode webhook in the Razorpay Dashboard:
- URL: `https://<configured-worker-host>/api/payments/webhook`
- Event: `order.paid`
- Secret: same value as Worker secret `RAZORPAY_WEBHOOK_SECRET`.
Do not configure Live Mode keys or a Live Mode webhook in this phase.

## Existing order API and privacy boundary

Customer details are stored in D1 only after the Worker accepts the order request. The privacy notice at `/privacy-policy/` describes the order-request processing and approved 90-day retention period. The scheduled cleanup deletes order records after 90 days regardless of status, including payment references. Account for separate lawful recordkeeping needs before expiry.

There is no public order-list/admin endpoint. Order records are reviewed manually through authenticated Cloudflare D1 access. Restrict dashboard access to authorised operators. Do not expose order details in public files, URLs, analytics events or logs.

## Activation boundary

This PR does not create a D1 database, configure secrets, deploy a Worker, change DNS/routes, enable live payments, or publish an active checkout. Do not merge, deploy or activate until PR #18 privacy work is merged and deployed, migration and Test Mode secrets are configured, and end-to-end tests pass against a non-production D1 database. Live payments require a separate explicit approval and review phase.
