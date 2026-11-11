# ADR-004 — Local Cloudflare runtime integration (M3.6A)

Status: accepted for local runtime verification only. Baseline `a01f686`, branch `milestone/m3.1-foundation`. Extends ADR-003 without activating its external-service approval gates. No infrastructure or application guest-data migration was performed.

## Runtime boundary

`gateway/worker.ts` is a separate actual Cloudflare module Worker and exports `GatewayLedger extends DurableObject`. It uses Cloudflare's `cloudflare:workers` module and the existing `GatewaySqliteStore` directly with `DurableObjectStorage`. Generated workerd declarations type-check the adapter/storage assignment without casts or `skipLibCheck`. The application still uses its original Lovable/TanStack configuration and M3.5 disabled entry; the new gateway is not wired into its UI or routes.

Checked-in Wrangler configuration defaults to `GATEWAY_MODE:disabled`, supplies no signing secret, disables workers.dev/preview URLs/observability, and declares only a SQLite Durable Object binding. The migration declaration describes a gateway-only namespace; dry-run does not create that namespace. No provider, Images, R2, account ID or public route is configured. All public HTTP requests return a fixed503/no-store response and never read the request body.

## Validation, identity and durability

Before internal admission, the object validates local-runtime mode, the strict64-character hexadecimal signing secret, the namespace methods and the exact binding allowlist. Missing/malformed keys, trivial repeated keys and unexpected bindings fail closed. Format validation is not proof of key entropy; production key generation/custody remains unimplemented.

All internal clients select `macrolens-scan-project-v1` using `getByName` with `retry.maxRetries:0`. The object checks its own ID against that fixed name. No caller-selected scope can partition quotas. Public HTTP does not invoke the namespace. Methods use JavaScript-private state and no public bootstrap, signing, budget, reconciliation, reset or inspection RPC exists on the production object. The only admission RPCs are `issue` and `consume`; the object's HTTP handler is also disabled.

A separately bootstrapped `gateway_runtime` row pins the SHA-256 signing-key fingerprint. The key itself is not stored. Missing metadata/state fails closed; changing the key without a reviewed transition returns unconfigured. There is no automatic initialization or rotation. The test-only bootstrap writes runtime metadata and both M3.5 state records in one actual SQLite transaction. A future trusted control plane must implement reviewed initialization before any exposure.

The M3.5 synchronous adapter remains the transaction boundary. `storage.sync()` is explicitly awaited before successful admission results leave the production wrapper, in addition to Cloudflare's output gate. No paid operation is retried or implemented. Runtime exceptions become fixed allowlisted failures; neither requests, tokens, context, keys nor exception details are logged. Hosted proxy/platform retention and access logs are not certified by local tests.

References: [Cloudflare SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) and [automatic retry controls](https://developers.cloudflare.com/durable-objects/best-practices/automatic-retries/).

## Authentication review — still closed

A valid signed consent receipt is necessary for issuance; unchecked JSON assertions cannot authorize it. The existing receipt binds session, invite, operation, consent version and synthetic configuration. The namespace is an internal capability, not a public authentication system. A future Worker HTTP adapter must authenticate the session/invite and obtain trusted context before calling RPC. Permit possession alone cannot prove a browser session identity or authorize image transmission, money or inference.

M3.6B must decide invite issuance/revocation, session lifecycle, exact origin/CSRF policy, cookie versus bearer transport, abuse challenge validation and consent capture/authority separation. No such endpoint, cookie, challenge, consent minting authority or public route is introduced here. Test fixtures possess a fictional signing key and intentionally bypass these unimplemented product flows.

## Signing-key rotation review

Current choice: one explicitly injected active key, pinned to initialized durable state. Unreviewed changes deny rather than resetting receipts or quotas. There is no keyring, retired-key fallback or default secret.

Smallest proposed future transition: enter maintenance; stop issuance; allow existing permit/receipt lifetimes to end (at most60seconds/five minutes); rotate through an authenticated control plane; atomically change the pin while preserving all replay rows, day counters and clock high-water marks; require new consent. Define incident revocation separately. This is a design proposal only, not an implemented rotation command.

If overlapping keys become necessary, introduce a bounded keyring with authenticated key IDs, domain/algorithm restrictions, explicit retirement times and tests. That would require a separately reviewed token-format transition; do not silently reinterpret existing claims or trust a browser-selected algorithm.

## Replay-record retention review

Keep ADR-003's4096-row admission bound and deny at capacity. Do not prune on restart, key change, day rollover or failure. Issued but unused/lost-acknowledgement permits still consume that day's allowance. No deletion/alarm/archive/reset path is introduced.

Before long-lived production use, approve a durable archival/watermark protocol. It must reject all receipts/tokens at or before an irreversible cutoff, retain aggregate counters for every still-admissible day, preserve the monotonic clock and remain atomic with pruning. Paid dispatched/uncertain reservations cannot expire merely because time passed. Storage backups/rollback must not resurrect authorization; an operational restoration protocol is also needed. These are design gates, not implemented retention guarantees.

## Local tools and compatibility findings

Pinned tooling is isolated under `gateway/tools`; the application dependency versions and `bun.lock` remain unchanged. Wrangler4.158.0 includes Miniflare5.20261104.0-beta and workerd1.20261104.1; esbuild0.28.2 bundles the local driver. Existing installed tools were reused. An isolated npm lock was generated offline from cache, without installing/updating packages or contacting a registry.

Actual runtime declaration checking required only three small behavior-preserving shared-code changes: check that timer handles exist before clearing them, and explicitly set `TextDecoder.ignoreBOM:false`. Worker module exports must be entrypoints/classes, so configuration helpers live in a separate module.

The installed Miniflare5 requires its Worker-config API; the harness uses the SDK's explicit v4 conversion helper. That helper drops old `durableObjectsPersist`; persistent local state requires the canonical `resourcePersistencePath` (an isolated path alone is overridden when shared storage is off). Tests initially caught missing restart durability, and the harness was corrected. No application dependency downgrade/update or architecture deviation was needed.

The runtime driver is not a production entry: it alone exposes initialization, synthetic clock, SQL inspection/corruption and synthetic budget calls. A dry-run artifact scan verifies its exclusion from the real Worker bundle. The local harness disables request logging, telemetry, CF metadata fetching and registry advertising, and intercepts Worker outbound requests with a deny handler. Tests assert zero attempted Worker egress. Local loopback access is required; no remote development mode is used.

## Remaining approval boundary

Local workerd verifies SQLite operations, RPC dispatch, explicit durability barriers, restart persistence, concurrency and failure paths. It does not certify multi-region availability, distributed load, production secret custody, platform logs or hosted billing controls. Managed image processing and every provider remain disabled; their former memory/cancellation/privacy gates are unchanged. No image decoding or photo transmission occurs.

Stop after M3.6A. M3.6B requires separate authorization. Provisioning, publication, binding activation, real-photo transmission, image processing, model evaluation/license acceptance and spending remain separately gated.
