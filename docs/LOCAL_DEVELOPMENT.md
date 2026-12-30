# Local development

## Stack

Bun 1.4.4, SvelteKit 3 / Svelte 5 Runes, strict TypeScript, Vite, Tailwind CSS v4, shadcn-svelte, Lucide Svelte, Superforms + Zod, openapi-fetch, Vitest, Playwright, ESLint and Prettier. Exact versions and the frozen dependency graph are in package.json and bun.lock. The official adapter-bun builds and runs using Bun.

```sh
export PATH="$PWD/../.tools/bun:$PATH"
bun install --frozen-lockfile
bun run check
bun run lint
bun run test:unit
bun run build
bun run start
```

Open http://localhost:5173. The listener binds only to 127.0.0.1. `bun run dev` starts the dev server; `bun run start` runs the production build. Authentication requires the canonical localhost hostname and port, not its numeric IP alias.

The canonical origin is compiled with Kit `paths.origin` in vite.config.ts. adapter-bun 1.0 does not read adapter-node's runtime `ORIGIN` variable and defaults to HTTPS origin normalization when this option is absent. Keep the BFF's original Host validation. Never disable CSRF or widen trusted origins to bypass an origin mismatch.

## Checks

```sh
bun --bun playwright install chromium
bun run test:e2e
# Optional public UI checks with two WebKit profiles and desktop Firefox
bun --bun playwright install webkit firefox
bun --bun playwright test --config playwright.browsers.config.ts
bun run api:generate
# With the local API/PostgreSQL running, and this Web port free:
bun run build
bun run test:auth
# Public health/version diagnostic only:
bun run api:smoke
```

The normal E2E suite covers the public shell and synthetic unsupported/cancelled/expired authentication states without a live API. The separate auth suite starts the Web server on canonical localhost:5173 and accesses the fixed local API at 127.0.0.1:8080 through the allowlisted same-origin BFF. It uses only a CDP resident/UV virtual authenticator, never real TouchID or a password manager. Local temporary keys were authorized by the user; they must not be used for production or real accounts. Trace/video/screenshots/HAR/storage-state recording and credential/cookie/CSRF/private-key logging are prohibited.

The optional browser configuration runs only `tests/e2e` with the same loopback server and recording settings as the default Chromium checks. Select one profile with `--project=webkit-desktop`, `--project=webkit-mobile`, or `--project=firefox-desktop`. The WebKit profiles exercise Playwright's engine and viewport emulation. Safari, iOS hardware, and platform authenticators need separate validation.

OpenAPI snapshots come from sauna-api/Sources/SaunaAPIContract/openapi.yaml. Regenerate types with api:generate rather than editing generated code. Public health/version diagnostics are server-only and do not gate the public page.

## Scope and review gates

Customers can register and then sign in using a signed assertion. Registration alone creates no session. Staff UI denies anonymous enrollment; authenticated users may manage only their own Passkeys. Workspace membership, facility management authorization, reservation confirmation and live payments remain unimplemented. Authentication does not unlock those operations. In-memory session metadata is cleared on expiry.

See LOCAL_VALIDATION.md for actual local test evidence, including three successful real-browser repetitions per profile. Mobile Playwright means Chromium viewport emulation, not Safari/iOS validation. Safari MCP is not connected, and real platform authenticators remain unverified. Production deployment and external API authorization have not been performed.

Use branches and PRs. Review results must match the latest commit. Resolve findings, reply to review threads, and request a fresh `@codex review`; merge only after Codex reports no findings, all threads are resolved, and required CI succeeds. Review failures or usage limits are not a clean review.

## Passkey management

Authenticated users can list their own credentials and authorize addition using fresh signed UV, then explicitly create the new Passkey in a separate action. Revocation requires confirmation of the selected target and an assertion from another active key. The server protects the last active key and the ten-key limit even under concurrency. Successful changes revoke all account sessions and require login again. Credential count does not identify physical devices; full-loss recovery is not provided. No credential/key/session values are persisted in browser storage.

The real management auth test uses two ephemeral CDP authenticators without exporting keys. For the staff suite, the customer production preview must also run at localhost:5173 to bootstrap an account through the customer enrollment UI; staff anonymous enrollment remains forbidden. Keep canonical ports free for the corresponding Playwright-managed server. `test:auth` is separate from synthetic public UI E2E and requires the updated API and PostgreSQL.

## Availability

Visit `/availability?facilityID=<public UUID>` or enter the facility ID supplied by the facility. To prefill the form from the home page, optionally set `SAUNA_PUBLIC_FACILITY_ID` to the public UUID in the Web server environment. No facility, inventory or opening hours are seeded by the Web app. The [API](https://github.com/sauna-studio/sauna-api/pull/106) needs its database-backed local service enabled and published offerings with sales rules and openings.

The GET form works without JavaScript. Dates and times are in Asia/Tokyo. Day visits ending at 00:00 end at the following midnight. Overnight tent stays require a checkout date after arrival. Server validation checks the selected fields and converts times to exact UTC minutes before querying. Repeating a search reloads the results. The form URL contains only public search conditions. Never put customer details or tokens in the URL.

The server sends anonymous GET requests to the published product list and per-product availability endpoints on 127.0.0.1:8080. It rejects redirects and unexpected responses, sends no authentication headers and returns no-store pages. To bound usage of the API's shared rate limit, a search shows the first eight products of one kind, requests two at a time, stops scheduling on 429 and uses a five-second deadline. There is no pagination. Each remaining count is an independent snapshot. A failed request does not imply zero stock. The search neither reserves inventory nor calculates prices.

Public Playwright tests use a test-only Bun preload for synthetic upstream responses. Normal start, development and Passkey tests never load that fixture. The OpenAPI snapshot matches sauna-api at eff222a0cc9308bc7a4317153efdc572d9dca5f8. Only generated types are committed alongside that snapshot.

## Booking cart

On `http://localhost:5173/availability`, add an available offering, choosing the number of tents where applicable. Search again to add another item. A cart holds up to 16 items for one facility and party size. Day visits must share a date in Japan. An overnight stay extends the allowed dates through checkout. Use the link back to the cart after signing in. JavaScript and tab storage are required for the cart.

Only the API prices items. A quote lasts up to ten minutes without reserving stock. A successful hold lasts up to fifteen minutes. Both deadlines are capped by the first use. A customer must release an existing hold at that facility before replacing it. Creating a pending reservation does not start payment. Confirm cancellation to release its inventory before changing the cart.

Before holding inventory, a matching tent search lets the customer replace the tent count in place, even at 16 items. The facility, party size, product, kind and both ends of the interval must match. The new count must fit the displayed availability. A saved change clears the old quote and requires new API pricing. An unchanged count or a failed save leaves the previous quote intact.

The cart makes the total and applicable deadline the accessible name of the result and describes the operation state separately. Keyboard users can Tab from a result to the next available action. A delayed response leaves focus on a field selected while waiting. The cart tests cover these behaviors on desktop and mobile-width Chromium. Screen readers and physical devices require separate checks.

The booking proxy permits same-origin customer POST requests for quotes, holds, pending reservations, hold cancellation, test checkout sessions and the preview, application and receipt of a confirmed booking's cancellation, and GET requests for the customer's reservations and their details, either before checkout or with the full history, and reading and sending the messages of an own booking. The server checks ownership and facility access. The public search does not send the customer cookie. The current tab stores the public selection in sessionStorage. After quoting, the selection and operation state are encrypted with a key derived from the current session's in-memory CSRF token. The token and key are never written to storage. This isolates recovery across sessions but does not protect against code running in the same authenticated page.

If a response is lost, reload the same tab and retry explicitly. An uncertain hold uses its original idempotency key even past the quote deadline. Reloading performs no mutation. Restored data reflects the last known result. Closing the tab, clearing its storage or losing the session can prevent recovery and does not cancel a server-side hold. Use the customer reservations page to look up created reservations. Checkout starts only from a reservation detail. The cart cannot report the payment outcome.

`bun run test:e2e` exercises synthetic cart states in desktop and mobile-width Chromium. [The local integration test](../tests/auth/README.md) requires a fresh disposable PostgreSQL 18 database, the real loopback API and a virtual authenticator. It runs separately from public CI.

## Customer reservations

Open `/reservations` and enter the public facility ID or follow the link from the cart. An optional public ID can be supplied as `facilityID` or through the same server setting as availability. A sign-in round trip only carries this validated public ID. Submit the form explicitly to read a page of up to ten reservations. Use the next-page button for older records or submit again to restart from the latest. Choose the range before submitting. Changing it discards the current result.

- 「決済前の予約」 is the default and uses [the pre-checkout API](https://github.com/sauna-studio/sauna-api/pull/116). A reservation is absent once a checkout attempt exists, regardless of payment outcome. This list cannot be used to infer a payment outcome. It does not carry the API's review flag. The API checks the allocation again before a cancellation or checkout.
- 「決済後も含むすべて」 uses [the history API](https://github.com/sauna-studio/sauna-api/pull/240). It separates the booking, payment and refund, marks records that staff must check, and offers only the operations in the reply. The proxy and browser reject a reply for the other range and combinations that the API does not report.

The default API executable has no history connection and returns 503. The page then says that the history is unavailable. It never shows the narrower list instead. Browser tests cover the history with synthetic replies. When the API offers no cancellation for a confirmed booking, the page asks the customer to contact the facility until the first visit starts.

To check the history against the real API, start it with [a dedicated history connection](https://github.com/sauna-studio/sauna-api/blob/main/docs/LOCAL_DEVELOPMENT.md#予約履歴の専用接続) to a disposable database. Passkey sign-in is not available with that database. Only its synthetic sessions work.

Details show the saved item order, product names, times in Japan, billing quantities and integer amounts. A hold can be cancelled only from a pending, unexpired detail after explicit confirmation. [Confirmed bookings](#cancelling-a-confirmed-booking) follow separate steps. A cancelled or expired record is read-only. Expiry alone does not prove stock release. A lost cancellation response requires another lookup. The page never automatically repeats a cancellation.

The page keeps all reservation data in memory. Switching away, login changes, invalid sessions, failed reads and facility edits discard the list, details and confirmation. An already open cart in another tab may reflect an earlier operation. Look up the latest state before acting. No reservation history data is saved to the address bar, localStorage or sessionStorage. An unresolved cancellation is the only exception, as described below.

## Messages with the facility

Below the detail of any booking the customer can read and write messages. The rules are in [ADR-0061](https://github.com/sauna-studio/sauna-docs/blob/main/docs/adr/0061-booking-messages.md) and the [API guide](https://github.com/sauna-studio/sauna-api/blob/main/docs/LOCAL_BOOKING_MESSAGES.md).

- The page never says who answered for the facility. It shows the text as it is, without links, because a link could lead to a false payment page.
- One page holds 25 messages, so that the longest texts fit in one reply of the proxy. Both the proxy and the browser reject a page with a gap. While the detail is open the page asks for newer messages once a minute.
- A send fixes one random key. If the reply is lost, the text and the key stay and the customer can send them again without a second copy, or give up. A refusal of the first attempt proves that nothing was saved, so the text stays editable.
- Closing the detail or switching away clears the messages. An unsent text or an attempt with an unknown result stays in memory and returns only for the same person and booking. Reloading the page discards it.

There is no notification. The page tells the customer to look here for a reply.

## Cancelling a confirmed booking

The page follows [ADR-0051](https://github.com/sauna-studio/sauna-docs/blob/main/docs/adr/0051-customer-cancellation-http.md) and appears only when the history contains `preview_cancellation`.

1. The customer asks for the fee and the planned refund. This reserves nothing. The offer must match the booking's currency, total and first visit.
2. The customer applies on those terms. The page creates one random UUID v4 and saves it with the facility, booking and amounts before sending. Without storage it does not apply. The API checks the amounts again and answers 409 if they changed. The page never adopts new amounts by itself.
3. Acceptance is not a completed refund. The page points to the history for the state of the refund.

If the automatic refund stops and the facility handles it by hand, the history says so instead of asking the customer to contact the facility. This is only a statement by the facility, so the page never calls it a completed refund and asks the customer to get in touch if the money does not arrive. See [ADR-0063](https://github.com/sauna-studio/sauna-docs/blob/main/docs/adr/0063-decided-seat-release.md).

If the reply is lost or the customer leaves, the next look at that booking shows the unresolved application. The customer looks it up with the original ID. A missing receipt does not prove a failure. Only then can the customer send the same application again, with the same ID and terms.

The unresolved record is encrypted in the current tab with a key derived from the session's CSRF token, like the cart. Another login cannot read it. It is removed after a receipt, once the history shows the booking as cancelled, and on sign-out in that tab. After a 409 the page checks the session and looks for a receipt before it removes the record.

The same customer cannot recover the record after signing in again. The history then shows whether the booking was cancelled. A new application cannot cause a second cancellation because the API accepts one per booking.

The default API executable accepts no cancellations, even with a history connection. Browser tests use synthetic replies.

## Test checkout

The customer explicitly starts checkout from a pending, positive-amount reservation before the hold expires. The booking proxy forwards only the reservation ID in the request body to the fixed API. The proxy and browser validate the private test URL and the reservation ID. The browser also verifies the original deadline and the customer session again before navigation. A matching cart in the current tab is discarded after a valid response. Other drafts are kept.

A checkout that was started can be resumed from the history while the API offers it and the hold has not expired. This also takes an explicit click and reuses the existing attempt.

Success and cancellation both return to `/reservations`. Query parameters never establish a payment or cancellation. Reloading or returning to the page sends no payment request. A lost response can mean the attempt already exists and the reservation no longer appears in the pre-checkout list. Only the history can report the outcome. The page tells the customer to check it, or ask the facility, before booking or paying again.

The default API executable has no payment gateway and returns 503 after checking the session. Run the [isolated cart test](../tests/auth/README.md) to verify this path. Public browser tests intercept a synthetic test URL before it leaves the browser. Do not use a real payment link, Stripe key or customer account.
