# ADR-003 — Local Cloudflare gateway foundation (M3.5)

Status: accepted for local implementation only. Baseline `30c68cc212081c2e5729a25ac07cfe04868dbbb6` on `milestone/m3.1-foundation`. This records the approved M3.4 direction without provisioning it. ADR-002 and all M3.1–M3.3 implementation remain unchanged.

## Boundaries and composition

The gateway lives in `src/gateway`, independently of Lovable/TanStack routes. Its Worker-compatible default export always returns sanitized503/no-store without reading arguments, bodies, bindings or credentials. There is no upload, consent-minting, permit, bootstrap, reconciliation or inference HTTP/RPC endpoint. No Wrangler configuration, resource migration, service binding, account, dependency or deployment was introduced.

`createLocalGatewayFoundation` accepts explicitly injected local storage and a signer. Even a successfully consumed permit cannot enable its budget, image processor or provider. The budget policy has `authorizedUntil:null`, monthly authorized spending0microdollars and ten global scans/day. The existing disabled vision provider remains the only composition. The $5/month value in M3.3 remains a planning figure, not authorization.

## SQLite budget adapter

`GatewaySqliteStore` implements the unchanged M3.3 `AtomicBudgetStore` contract using the structural subset of Cloudflare SQLite Durable Object storage: `sql.exec` and `transactionSync`. A parameterized single-row read/change/write occurs inside one synchronous transaction. It rejects asynchronous reducers, bounds serialized state to4million characters, and detaches results. No network or provider side effects belong in a reducer.

Explicit bootstrap writes the budget and admission records atomically into a new gateway-only SQLite table. It rejects an existing initialized store. Missing, corrupt or mismatched state is denied; runtime requests never bootstrap, reset or repair it. This is completely separate from guest Dexie schema7.

The existing engine retains conservative maximum reservations, separate estimates/holds/actuals, duplicate and binding-conflict handling, exactly-one dispatch ownership, expiration of undispatched leases, uncertain dispatched holds, verified-receipt reconciliation, and overrun circuit opening. Its logical two-second deadline does not cancel a late commit. Admission uses the same conservative deadline principle. Lost acknowledgements never authorize dispatch or return a late permit.

**Deployment prerequisite:** a future wrapper must choose ONE fixed project Durable Object identity, keep control-plane methods private, disable stub automatic retries, and verify the platform output durability gate before returning successful results. This milestone implements the adapter, not a deployed object wrapper. Local tests cannot prove multi-region durability. Durable Object APIs: <https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/>; retry behavior: <https://developers.cloudflare.com/durable-objects/best-practices/automatic-retries/>.

## Authenticated consent and permits

An explicitly injected32-byte HMAC-SHA256 key signs domain-separated, versioned consent receipts and scan permits. Keys are copied and imported nonextractably; none are generated, configured or read from environment in production. Tokens are bounded, base64url-canonicalized and signature-verified before JSON claims are trusted. They are signed, not encrypted: only opaque keyed identifiers belong in session/invite claims, never user content or raw identifying values.

Claims bind session, invite, ingredient-review operation, consent version and allowed configuration. The development policy pins `synthetic-offline-v1`. Consent receipts last at most five minutes. Permits last at most60seconds, bounded by receipt expiry and UTC midnight. Future-issued, expired, malformed, substituted, conflicting and replayed tokens are denied. Untrusted extra fields are rejected.

`signVerifiedConsent` is a trusted authority helper for local tests/future server authentication. It is NOT proof that a person clicked consent: a future adapter must authenticate session/invite credentials and capture the displayed consent before invoking it. No unchecked browser consent assertion can mint or substitute for a signed receipt in the admission service. No browser-facing minting path exists.

Issuance atomically consumes a receipt nonce and reserves preprocessing capacity. Consumption atomically marks the exact stored permit used once; a valid signature alone is insufficient. Context passed to these internal APIs must come from a future verified session adapter, not unchecked request JSON. Permits do not authorize transmission or money.

## Abuse and retention

Development admission limits are ten permits/day globally, three/session/day and five/invite/day, counted by UTC issuance day. These lower session/invite defaults are local policy choices. Expired, unused or lost-acknowledgement permits still count conservatively. Rotating anonymous identities cannot exceed the global allowance. Authenticated clock rollback is denied using a durable high-water mark; changing policy requires an explicit reviewed transition.

Replay records are bounded to4096 with no automatic pruning. At capacity the service stops issuing, preserving replay protection. A reviewed archival/watermark and key-rotation design is required before long-running production operation. There is no Turnstile, public identity issuance, cookie, origin/CORS, CSRF or reverse-proxy integration in this milestone. Those are required before exposure; per-invite quotas alone do not authenticate an invite.

## Managed image processing

`ManagedImagesBinding` describes the byte-stream input, scale-down transform and JPEG output shape; the only processor implementation is disabled and cannot receive a binding or image. The existing browser sanitizer, PNG ingress limits and isolated decoder protocol remain intact.

Managed Cloudflare processing does NOT establish the former32MiB working-memory ceiling or externally acknowledged termination guarantee. A caller timeout does not prove vendor cancellation. No adapter is advertised as implementing the M3.3 isolated-decoder interface. Metadata removal, baseline JPEG compatibility, output size/dimension limits, retention, caching and logging must be verified before implementing transformation calls. Official binding reference: <https://developers.cloudflare.com/images/optimization/binding/>.

## Failure handling and approval gates

Admission failures return fixed `denied`, `unavailable` or `unconfigured` codes; existing budget failures remain allowlisted. Neither service logs exceptions, credentials, tokens, images or context. The Worker response is fixed and does not inspect hostile arguments. Future platform/proxy logs and existing app-wide error handlers still need an audit before any upload route is enabled.

Local SQLite and deterministic fault doubles verify SQL transactions and application behavior. They do not certify Cloudflare/workerd output gating, RPC compatibility, distributed load, production cryptographic key custody or managed image isolation. An application ledger is not an absolute provider invoice cap.

Further approval is required for infrastructure/account provisioning or deployment; runtime bindings and key custody/rotation; authenticated invite/session/consent endpoints; managed-image contract and privacy acceptance; real-photo transmission; model/license acceptance and evaluation; and any spending. None is authorized by M3.5. Stop after local completion.
