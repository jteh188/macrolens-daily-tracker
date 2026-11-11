# ADR-006 — Local managed-image verification foundation

Follow-up: [ADR-007](ADR-007-hosted-synthetic-image-preparation.md) records the subsequently approved local hosted-adapter preparation. The future-adapter placeholder below is the historical M3.7A decision; hosted activation remains unapproved.

Status: accepted for **local-only M3.7A** under the user's explicit approval. Hosted activation remains unapproved. Baseline `cb60fc06d127a3cb91b6c8ef63faa5955f3dd281`, branch `milestone/m3.1-foundation`.

## Decision

Keep the ordinary gateway and retired M3.6B verifier unchanged. Add an explicitly injected Cloudflare Images-compatible fixture processor, separate SQLite trial accounting, and local workerd/browser tests. No Images binding, cloud resource, secret, inference, service activation or deployment is introduced. The checked-in `gateway/wrangler.image-trial.jsonc` points only at a closed410 implementation, disables hosting/previews/observability, and contains no account, resource migration or service binding.

The active hosted HTTP adapter is deliberately **not implemented**. Local storage fault injection, client-selected test clocks, completion acknowledgements, bootstrap, fixed test keys and arbitrary command bodies exist only in `image-trial-local-driver.ts`, which is never referenced by a Wrangler manifest. It must never be deployed. A later hosted implementation needs separate approval, a reviewed authenticated route adapter and new hosted integration tests; changing configuration alone cannot activate this trial.

## Fixed synthetic catalogue and processing

`image-fixtures.server.ts` owns11 named fixtures: clean2×2 RGB PNG; the existing fictional metadata2×2 PNG; generated solid1024×512 RGB PNG; invalid compressed pixels with valid envelope CRC; truncated input; oversized bytes; badCRC; excessive pixel area; excessive dimension; excessive chunks; and animated input. No real camera/photo/model/download/external asset was used. SHA-256 digests for all11 fixtures are committed, verified by tests, and bound into each permit's configuration (`m37-v1-<digest>`). Caller strings are own-property catalogue identifiers, never file paths/URLs/bytes or transform options.

Reuse the unchanged PNG inspector for static RGB/RGBA PNG8, CRCs, metadata removal and bounded envelopes: input1,048,576bytes,1,048,576pixels,4096maximum dimension and128chunks. Its metadata whitelist drops ancillary tags without decompressing them. Envelope inspection is **not** pixel validation; a valid-envelope invalid-deflate fixture exercises that distinction. The existing body reader retains its two-second deadline; explicit timer-defined checks make ingress/preparation cleanup compatible with generated Cloudflare types without changing behavior. The compile-time contract checks the whole processor and runner against the Worker target, not just the binding shape.

The fixed transform is512×512 `scale-down`, output `image/jpeg`, quality80, `anim:false`, backgroundwhite. There is no format-auto negotiation, upscaling, configurable pipeline, URLfetch, original-image fallback, cache or storage. The existing narrow interface is compile-time checked against generated `ImagesBinding`; no instance is created. Generated platform types expose neither a baseline-JPEG output enum nor a metadata-removal parameter for this byte binding: do not invent one from URL-interface documentation. Pre-strip PNG input and gate actual output instead.

Read output incrementally with a1MiB/128chunk cap and a total three-second response deadline. Reject wrong status/MIME, content encoding, dishonest/invalid lengths, excessive bytes/chunks, invalid dimensions, APP1/APP2/APP13/comments/thumbnails, progressive/multiscan output and malformed/trailing bytes through the existing baseline RGB JPEG structural validator. Expected output dimensions preserve aspect ratio with rounding and no enlargement. An incompatible vendor encoder must fail closed; do not silently broaden that validator. Native sharp0.35.5 (already pinned transitively by the isolated Wrangler tools lockfile) independently decodes test output. No dependency or lockfile changed.

Structural JPEG validation is not an independent entropy/pixel decoder and cannot establish arbitrary entropy validity. Independent native/browser decode tests are evidence for the tested fixtures, not a universal guarantee or real model accuracy.

## Durable limits and dispatch lifecycle

`ImageTrialStore` uses synchronous native SQLite transactions in a new `image_trial` table, in an isolated local namespace. Explicit bootstrap rejects initialized state; missing/corrupt state never resets. Reuse the M3.6B guard reducer: absolute window <=900,000ms,100request slots, pinned start/end/key fingerprint, monotonic server time and sticky closure. Signature verification happens before a fresh authoritative clock read inside the dispatch transaction. Each dispatch requires an issued request slot and a signed permit bound to a fixed synthetic session/invite, ingredient-review operation, synthetic consent version, fixture digest/configuration, nonce and <=60second TTL. Permits outliving the trial are rejected.

Dispatch reservation atomically appends an `uncertain` record before managed I/O. At most ten dispatches ever, one unfinished operation, unique nonce and unique slot. Concurrent duplicates cannot dispatch again; completed records remain replay tombstones. Only trusted orchestration can acknowledge validated success; completion checks the pinned window and time too. All failures/timeouts/unknown outcomes retain their dispatch count and uncertain hold. No expiry refund, reset, requeue, alarm, automated reconciliation or automatic request/RPC retry exists. Lost admission acknowledgement means no processing; lost completion acknowledgement means no output is returned. Unknown completion stops additional work for the run.

`runImageTrial` composes injected admission and a test binding; it is not an HTTP route or authentication authority. Its admission dependency must provide durable commit acknowledgement. The native local driver calls `storage.sync()` before returning. Malformed public requests must be charged _before_ authentication/routing by a future HTTP adapter; the lower-level fixture runner cannot account for HTTP attempts that never reach it. The existing M3.6B pre-auth accounting pattern remains the model, not an already installed image endpoint.

## Managed-service privacy and resource boundary

No32MiB working-memory guarantee or acknowledged termination is claimed. PNG dimensions bound declared image area, not all decoder allocations. Output caps bound bytes retained by the adapter, not buffers already allocated by the vendor/platform. A caller deadline or stream cancellation cannot prove that managed computation stopped. Late results are cancelled/discarded and cannot acknowledge/release the uncertain hold. An indefinitely pending service can retain input memory; the durable hold prevents replacement dispatches, rather than claiming erasure.

No raw bytes, filenames, tokens, fixture metadata, credentials or upstream exception strings are logged. Failures use fixed codes. Local runtime egress is blocked and counted; request logging and telemetry are disabled. The browser harness is loopback-only with a restrictive CSP (`connect-src 'none'`); it holds synthetic pixels transiently and has no app/diary/database access. Platform retention/caching/logging behavior still needs review before real-photo approval; no-storage application code is not a vendor erasure guarantee.

## Future hosted configuration and approval gates

This is the exact **proposed** configuration shape, not an executable manifest in this milestone. `image-trial-hosted.ts` and its authenticated `ImageTrialLedger` class do not yet exist. They must be implemented and verified under further approval. Never substitute the local test driver.

```jsonc
{
  "name": "macrolens-image-trial-dev",
  "account_id": "00000000000000000000000000000003",
  "main": "image-trial-hosted.ts",
  "compatibility_date": "2026-11-04",
  "workers_dev": true,
  "preview_urls": false,
  "observability": {
    "enabled": false,
    "logs": { "enabled": false, "invocation_logs": false },
    "traces": { "enabled": false },
  },
  "vars": {
    "IMAGE_TRIAL_MODE": "synthetic",
    "IMAGE_TRIAL_START": "<fixed UTC epoch milliseconds>",
    "IMAGE_TRIAL_END": "<start + at most 900000 milliseconds>",
  },
  "images": { "binding": "IMAGES" },
  "durable_objects": {
    "bindings": [{ "name": "IMAGE_TRIAL_LEDGER", "class_name": "ImageTrialLedger" }],
  },
  "migrations": [{ "tag": "m37-hosted-v1", "new_sqlite_classes": ["ImageTrialLedger"] }],
}
```

Require independent256bit `IMAGE_TRIAL_AUTH_KEY` and `IMAGE_TRIAL_SIGNING_KEY` in Cloudflare secret management only; no values in vars/source/files/arguments/logs/client assets. Pin a combined key/configuration fingerprint in durable state. Use a newly isolated namespace and fixed object name; never share namespaces/keys with ordinary budgets or M3.6B.100requests/ten dispatches/one unfinished dispatch remain hardcoded upper limits. No Images hosted storage, R2, AI, service proxy, custom origin or external fetch binding.

The future HTTP design is empty-body authenticatedPOST to fixed permit/fixture routes plus bounded aggregate status/retirement. Count every attempt before authentication/path/method/body checks; use constant-time fixed-digest authentication. Permits are minted only by trusted synthetic operator consent handling, never by an unauthenticated client assertion. Real-user authentication/consent is not certified. Never expose bootstrap, caller clock, SQL, arbitrary command bodies, test keys, dispatch acknowledgement or completion reconciliation over publicHTTP. One-run initialization must be separately reviewed and cannot reset/reopen state or renew dates/keys after restart. Storage errors fail closed before processing.

Before activation: recheck the actual account's Images Free and Workers Free eligibility, no paid subscription, available allowance and required access. The prior read-only dashboard showed0/5000monthly transformations, Workers Free active, no payment method and no paid Images subscription. This is not proof of an exercised binding. If provisioning/permissions require purchase, billing, upgrade or unsupported capabilities, stop. Only a small synthetic trial is proposed; excess traffic still consumes platform requests, so application counters are not an absolute billing cap.

After the approved hosted trial: close the durable guard, deploy closed code without Images binding, delete current test secrets, independently probe all former routes, verify ordinary gateway default-deny, and reconcile usage. Historical versions/audit data may remain; deleting a current secret is not historical cryptographic erasure. No real photographs or AI work follows automatically.

## Usage reconciliation prerequisite

M3.6B observed117Worker invocations but namespace metrics displayed zero despite native SQL/RPC proof. Preserve that discrepancy. Before any paid inference, use UTC interval/account/Worker version/namespace filters, current GraphQL introspection, invocation/periodic/storage datasets and account billable usage. Compare known operations, refused ingress, dispatches, rows/storage/duration and telemetry lag/sampling. Do not equate dispatch count with unique billable transformations, or a zero chart with no processing. Read-only account reconciliation and an explained control-run delta are prerequisites; unresolved data requires investigation/support, not an assumed zero charge. Keep estimated/reserved/actual provider costs separate and deny paid dispatch until reconciliation and provider-side controls have separate approval.

References: [Images binding](https://developers.cloudflare.com/images/optimization/binding/), [Images pricing](https://developers.cloudflare.com/images/pricing/), [SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), [DO analytics](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/), [M3.6B evidence](M3.6B-hosted-verification.md).
