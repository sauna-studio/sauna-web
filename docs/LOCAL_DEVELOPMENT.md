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
bun run api:generate
# With the local API/PostgreSQL running, and this Web port free:
bun run build
bun run test:auth
# Public health/version diagnostic only:
bun run api:smoke
```

The normal E2E suite covers the public shell and synthetic unsupported/cancelled/expired authentication states without a live API. The separate auth suite starts the Web server on canonical localhost:5173 and accesses the fixed local API at 127.0.0.1:8080 through the allowlisted same-origin BFF. It uses only a CDP resident/UV virtual authenticator, never real TouchID or a password manager. Local temporary keys were authorized by the user; they must not be used for production or real accounts. Trace/video/screenshots/HAR/storage-state recording and credential/cookie/CSRF/private-key logging are prohibited.

OpenAPI snapshots come from sauna-api/Sources/SaunaAPIContract/openapi.yaml. Regenerate types with api:generate rather than editing generated code. Public health/version diagnostics are server-only and do not gate the public page.

## Scope and review gates

Customers can register and then sign in using a signed assertion; registration alone creates no session. Staff UI denies anonymous enrollment; authenticated users may manage only their own Passkeys. Workspace membership, facility management authorization, booking and payment remain unimplemented. Authentication does not unlock those operations. In-memory session metadata is cleared on expiry.

See LOCAL_VALIDATION.md for actual local test evidence, including three successful real-browser repetitions per profile. Mobile Playwright means Chromium viewport emulation, not Safari/iOS validation. Safari MCP is not connected, and real platform authenticators remain unverified. Production deployment and external API authorization have not been performed.

Use branches and PRs. Review results must match the latest commit. Resolve findings, reply to review threads, and request a fresh `@codex review`; merge only after Codex reports no findings, all threads are resolved, and required CI succeeds. Review failures or usage limits are not a clean review.

## Passkey management

Authenticated users can list their own credentials and authorize addition using fresh signed UV, then explicitly create the new Passkey in a separate action. Revocation requires confirmation of the selected target and an assertion from another active key. The server protects the last active key and the ten-key limit even under concurrency. Successful changes revoke all account sessions and require login again. Credential count does not identify physical devices; full-loss recovery is not provided. No credential/key/session values are persisted in browser storage.

The real management auth test uses two ephemeral CDP authenticators without exporting keys. For the staff suite, the customer production preview must also run at localhost:5173 to bootstrap an account through the customer enrollment UI; staff anonymous enrollment remains forbidden. Keep canonical ports free for the corresponding Playwright-managed server. `test:auth` is separate from synthetic public UI E2E and requires the updated API and PostgreSQL.

## Availability

Visit `/availability?facilityID=<public UUID>` or enter the facility ID supplied by the facility. To prefill the form from the home page, optionally set `SAUNA_PUBLIC_FACILITY_ID` to the public UUID in the Web server environment. No facility, inventory or opening hours are seeded by the Web app. The [API](https://github.com/sauna-studio/sauna-api/pull/106) needs its database-backed local service enabled and published offerings with sales rules and openings.

The GET form works without JavaScript. Dates and times are in Asia/Tokyo. Day visits ending at 00:00 end at the following midnight. Overnight tent stays require a checkout date after arrival. Server validation checks the selected fields and converts times to exact UTC minutes before querying. Repeating a search reloads the results. The form URL contains only public search conditions. Never put customer details or tokens in the URL.

The server sends anonymous GET requests to the published product list and per-product availability endpoints on 127.0.0.1:8080. It rejects redirects and unexpected responses, sends no authentication headers and returns no-store pages. To bound usage of the API's shared rate limit, a search shows the first eight products of one kind, requests two at a time, stops scheduling on 429 and uses a five-second deadline. There is no pagination. Each remaining count is an independent snapshot. A failed request does not imply zero stock. The search neither reserves inventory nor calculates prices.

Public Playwright tests use a test-only Bun preload for synthetic upstream responses. Normal start, development and Passkey tests never load that fixture. The OpenAPI snapshot matches sauna-api at cc96f4de73384cdd2e9c73947cc43b1347741695. Only generated types are committed alongside that snapshot.
