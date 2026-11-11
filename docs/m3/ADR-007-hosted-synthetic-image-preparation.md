# ADR-007 — Prepared hosted synthetic image adapter, activation withheld

Status: **M3.7B local preparation only.** User approved implementation/testing on branch `milestone/m3.1-foundation` from `f336b1e19821322a60f6601788098b260c7de1c8`. No deployment, live Images binding, cloud namespace, secret or subscription has been created or changed. This supersedes ADR-006's future-adapter placeholder; its fixed synthetic scope, strict image policy, managed-service boundary and separate activation approval remain in force.

## Runtime and isolation

`gateway/image-trial-hosted.ts` implements a Worker router and `ImageTrialLedger` SQLite Durable Object class. One fixed object name `m37b-isolated-image-trial-once-v1` coordinates this small experiment's global limits. It belongs to a **new** namespace, not the ordinary budget ledger, M3.6B verifier or future production ledger. That one-object coordination is intentional for a ten-dispatch global experiment, not a recommendation for unrelated application workloads.

The DO owns authentication, admission, image processing and outcome recording. It uses ordinary async execution for managed I/O, never `blockConcurrencyWhile` across processing. Synchronous SQLite transactions protect counters/holds; `storage.sync()` barriers precede processing and responses. Worker-to-DO RPC explicitly disables retries. Only `execute` and closed `fetch` are public methods on the prepared class; configuration/state/result helpers and test hooks are ECMAScript-private. Local constructor injection supports typed deterministic doubles without public fault/clock RPCs. The actual Images service inside a hosted DO remains a platform compatibility item for the separately approved trial; generated types and local doubles do not establish live eligibility.

The Worker accepts no arbitrary upload, URL, SQL, clock, session, output format, transformation, operation ID, acknowledgement or reconciliation command. It does not read request bodies. It forwards bounded header strings, a fixed route, method/body/query flags to the fixed DO. Caller bodies cannot become image sources even if transport framing is hostile.

## Exact HTTP contract

All successful control operations use empty-body `POST`. Every attempt under valid active configuration consumes a durable slot **before** authentication, route/method/body/query validation. Requests after the100slot cap, closed window or unavailable configuration/storage are refused without processing. Traffic refused by the platform or after the cap can still be metered;100slots is not an ingress or invoice cap.

| Route                         | Required authorization and behavior                                                                                                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/trial/permits/<fixture-id>` | `Authorization: Bearer <test key>` plus `X-MacroLens-Synthetic-Consent: m37-synthetic-consent-v1`. Mints a server nonce and signed permit, <=60seconds and bounded by the run end.                                                                                       |
| `/trial/images/<fixture-id>`  | Same authentication plus `X-MacroLens-Scan-Permit: <signed permit>`. Validates the exact fixture digest, strict PNG envelope and signed context; atomically reserves a dispatch before calling the byte binding.                                                         |
| `/trial/status`               | Same authentication. Returns bounded aggregate counters, operation IDs, known/uncertain results and application-only usage evidence. No image, key, token or raw request is stored or echoed.                                                                            |
| `/trial/close`                | Same authentication. Permanently closes the existing guard within its request allowance. Does not reset counters or refund dispatches. If exhausted, expiry and replacement with closed code still prevent processing; do not depend on an extra permitted cleanup slot. |

Other paths/methods, query strings, nonempty bodies, unknown fixtures and untrusted consent assertions are denied. Missing/wrong authentication returns401; unknown/invalid input generally400; consent/permit/window/closure refusals403; exhausted slots429; unavailable configuration/storage/service503. Failure codes are fixed and never include exception/header/payload content. There are no CORS grants or application upload endpoints; this is a temporary operator interface, not a browser integration.

All eleven ADR-006 catalogue names are permitted route identifiers. Seven fail strict input validation before managed calls; clean, metadata and wide are valid controls; bad-deflate has a valid envelope but deliberately invalid compressed pixels. It can reach the managed decoder, then should fail. Run malformed-decode/service-failure cases last because uncertainty quarantines the run.

## Authentication, consent and permits

Require two independent256bit lowercase-hex secrets: `IMAGE_TRIAL_AUTH_KEY` and `IMAGE_TRIAL_SIGNING_KEY`. Reject missing/malformed/repeated-character/equal keys and unknown bindings. Format validation cannot prove entropy: generate each from a cryptographic RNG at authorized activation. Persist actual credentials exclusively in Cloudflare secret management; transport only transiently through a protected stdin/in-memory operator flow. No credentials in manifests, source, filenames, command arguments, browser assets or evidence logs. Local tests use independent random synthetic credentials with no cloud authority; no hosted credential was generated/provisioned.

Authentication compares fixed-size SHA-256 digests using the real runtime's timing-safe primitive. Consent is a fixed acknowledgement from an authenticated operator who already controls the trial secret, then signed by the trusted server. An unauthenticated client assertion alone cannot mint a permit. This is synthetic operator consent, **not real-user consent/identity certification**.

Permits bind a server-generated256bit operation nonce, fictional fixed session/invite, ingredient-review operation, consent version and `m37-v1-<fixture SHA-256>`. The current fixture bytes are independently hashed before dispatch. Actual byte input comes solely from the catalogue. The store rechecks signed context, expiry and authoritative time inside the dispatch transaction, then the adapter rechecks expiry after the durable barrier immediately before the image call. Key/catalogue fingerprints and start/end are pinned in durable state; changing secrets, dates or fixture identity cannot renew the run.

## Hard limits, durability and outcomes

The existing M3.7A store enforces <=900,000ms absolute window,100request slots, ten total dispatch reservations and one unfinished dispatch globally. New `open`/`close` methods reuse the guard without charging a second slot or releasing holds. One-time initialization creates the guard and result table only in a fresh namespace. Missing rows, damaged state or missing/corrupt result storage fail closed; no reset/recreation is exposed. The initial request may initialize a fresh valid run before authentication, but cannot renew an initialized run.

Every dispatch is durably `uncertain` before I/O; nonce and slot are unique. A lost reservation acknowledgement causes no image call. A fresh guard/permit check after the barrier blocks closure/expiry races. The three-second pipeline deadline also bounds admission/completion acknowledgements. The runner supplies a current-deadline predicate so late hashing/completion cannot newly release a hold. A transaction commits successful completion and its validated output metadata together. No automatic request retry, quota refund, expiry release, alarm, requeue or uncertain-work reconciliation exists.

`image_trial_results` retains at most ten strictly validated records: operation ID, fixed fixture ID, allowlisted outcome, output byte count, dimensions and SHA-256 (or zero/null fields for a failure). Corresponding dispatch tombstones remain. Unknown acknowledgement failures can leave only the dispatch's uncertain record; it is still accounted for. If a success transaction commits but its acknowledgement is lost, durable metadata can correctly show validated/complete while the HTTP caller receives unavailable; the dispatch count is never refunded. Status exposes that distinction, not a fabricated retry/success.

No per-request image bytes, filenames, EXIF, raw headers or credentials are retained. Owned fixture bytes are compiled static test assets; validated result images exist transiently, are hashed and cleared, and are not returned by the HTTP adapter. The future trial returns **metadata-only** evidence. Structural acceptance plus local independent decoder tests do not establish pixel correctness for an actual hosted encoder; report that limitation rather than claiming universal decoding validity.

## Image and managed-service boundary

Keep existing PNG8 RGB/RGBA validation/CRC/metadata removal,1MiB input,1,048,576pixels,4096dimension and128chunk limits. Fixed output: fit inside512×512 without enlargement, JPEG quality80, static, white background,1MiB/128chunk output cap and baseline RGB JPEG metadata/structure/dimension validation. Progressive, ICC/EXIF-bearing or otherwise incompatible vendor output fails closed; no silent relaxation or original-image fallback.

Neither dimensions nor a timeout establishes32MiBdecoder working memory. Reader cancellation and local buffer clearing do not establish acknowledged vendor termination, erasure, retention or processing cessation. Unknown/failed operations keep their hold, including across restart. Managed requests may continue after a caller deadline; no replacement work is dispatched. No image cache, R2, hosted Images storage, external fetch or AI binding is installed. Logs/traces/invocation logs stay disabled; application exceptions are caught and never logged. Platform retention/telemetry still requires account review before real-photo approval.

## Checked-in configuration versus proposed activation

`gateway/wrangler.image-hosted.jsonc` packages the prepared entry **disabled**: `workers_dev:false`, previews/observability off, mode disabled, dates0, no account, no secrets, no Images/AI/R2/service binding. A declarative new SQLite class is present for local packaging; no cloud namespace exists merely because it is declared. The original ordinary and closed-image dry-runs remain; verification adds a third disabled-adapter dry-run. Local test-driver/double/credential code is excluded from the prepared bundle and both public client/ordinary Worker bundles.

After a fresh read-only account eligibility/permission/usage review and **separate explicit approval**, the proposed activation manifest is:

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
    "IMAGE_TRIAL_START": "<approved fixed UTC epoch milliseconds>",
    "IMAGE_TRIAL_END": "<approved start + 120000; never more than 900000>",
  },
  "images": { "binding": "IMAGES" },
  "durable_objects": {
    "bindings": [{ "name": "IMAGE_TRIAL_LEDGER", "class_name": "ImageTrialLedger" }],
  },
  "migrations": [{ "tag": "m37-hosted-v1", "new_sqlite_classes": ["ImageTrialLedger"] }],
}
```

Recommended actual run: a fixed two-minute window within the hard15minute ceiling. Final nonzero UTC dates are intentionally not selected during unapproved preparation; review them at the activation gate. Approve the exact account/manifest/dated window, new namespace, two test secrets, public authenticated development endpoint, synthetic-byte transmission and mandatory cleanup together. Never substitute `image-trial-hosted-test-driver.ts` or pass local modes/clocks/keys. No deployment/operator activation command is part of `verify`.

Before approval: confirm current Images Free and Workers Free entitlements, required permission, remaining allowances and no paid subscription/overage exposure from authenticated account evidence. The earlier read-only account findings are historical, not a fresh eligibility check or proof that this binding works. If purchase, billing, additional permissions or incompatible capabilities are needed, stop. No such account action was attempted here.

## Tested cleanup and future hosted evidence

Local tests exercise permanent closure and replace the active local runtime with `image-trial-retired.ts` in the same persisted namespace. That artifact exports only closed HTTP handling and a DO stub with no `execute` method, image binding, authentication, fixture or SQL code. Fresh no-key/wrong-key/old-key probes of all former routes return410/no-store. The independently bundled retired artifact is scanned for removed capabilities.

For the approved hosted trial, close the durable guard before replacing code where quota permits. Deploy `image-trial-retired.ts` with disabled mode/dates0, **remove the Images binding**, retain only the isolated DO binding/class for audit, and delete both current test secrets. Verify final deployment/version/settings, absence of the Images/secret bindings, independent old/no/wrong-key closed probes, and ordinary gateway default-deny. Expired pinned windows and persistent closure prevent renewal even if an old version is retained. Cloudflare may retain historical versions/audit information; current secret deletion is not historical cryptographic erasure. Never delete/recreate a namespace to repeat an unapproved run.

During an approved run, collect safe UTC-window/Worker-version/namespace metadata,100slot counter, ten-reservation cap, known/uncertain operation outcomes and provider-reported usage separately. Status explicitly marks evidence as `application-ledger-only` with actual provider transformations/cost null. Do not equate a reservation, call, returned image or unique billable transformation. M3.6B's117Worker invocations and unexplained zero namespace metrics remain unresolved; reconcile current GraphQL datasets and account billable usage, latency/sampling/window filters and a bounded known-operation delta before any future paid inference. No provider usage was measured by this local preparation.

References: [ADR-006](ADR-006-local-managed-image-trial.md), [Images binding](https://developers.cloudflare.com/images/optimization/binding/), [SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), [M3.6B evidence](M3.6B-hosted-verification.md).
