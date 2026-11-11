# ADR-009 — One-shot synthetic delivery and isolated response types

Status: **verified local-only, M3.7G.2**. Baseline `8c03caa`, branch `milestone/m3.1-foundation`. Completes the local delivery work previously stopped in M3.7G/G.1. Does not authorize a hosted trial. ADR-006/007/008 image/privacy/budget boundaries remain; the metadata-only limitation is superseded only by this locally verified synthetic delivery contract.

## Authorization and admission

The prepared gateway now supports two fixed routes in addition to its existing metadata routes:

- Empty authenticated `POST /trial/output-permits/<fixture>` with the existing explicit synthetic-consent acknowledgement.
- Empty authenticated `POST /trial/outputs/<fixture>` with that short-lived signed permit.

Only fixed reviewed catalogue IDs are sources. Caller bodies, URLs, transformation settings and arbitrary images are not accepted. No retrieval, download-cache or result-listing byte endpoint exists. The output is delivered directly on its processing request, at most once. Losing a response does not authorize redelivery or retransformation.

Delivery claims use `m37g-out-v1-<full 64-character fixture SHA-256>`: 76 characters, distinct from metadata-only claims. The actual signer/context validators retain their 80-character rule; HMAC verification, fixture/configuration binding and <=60-second permit lifetime remain. The durable dispatch transaction consumes the nonce before processing. Cross-fixture, cross-route/context, expired and replayed permits fail closed. The prepared configuration fingerprint is `macrolens-m37g-delivery-five-v1` over the keys/catalogue; old ledgers/windows/keys must not be reused.

Keep the prepared hosted adapter's five-reservation cap, one unfinished operation, 100 pre-auth request slots and <=900000-ms guard. No refund/retry/reset is added. Metadata-only legacy behavior and low-level historical ten-dispatch tests remain; the prepared adapter explicitly uses five.

## Transient response path and compiler boundary

`ImageTrialLedger` runs the existing processor and completes the validated operation/result record atomically with the existing durability barrier. For delivery it checks permit/window freshness, digest/operation binding and the unchanged JPEG policy, copies the accepted JPEG into a transient RPC result, and clears the processor's owned bytes. SQL retains only bounded metadata/diagnostic records, never image bytes.

The Worker delegates byte-response construction to `src/gateway/image-delivery-response.server.ts`. That module imports only the existing JPEG validator and digest predicate. It has no Cloudflare platform import, binding configuration, namespace type or `timingSafeEqual` dependency. Node/app tests import this independent helper; Cloudflare-specific configuration remains confined to gateway compilation. Neither app nor gateway compiler settings/globals change.

The helper:

1. Rejects invalid status/binding/expiry/dimensions or more than 1 MiB **before** allocating an additional payload buffer.
2. Allocates `new ArrayBuffer(output.byteLength)` and copies only the supplied `Uint8Array` view into an owned `Uint8Array<ArrayBuffer>`.
3. Applies the unchanged baseline RGB JPEG/metadata/dimension validator to that exact snapshot and rechecks expiry.
4. Constructs the Web `Response` from the owned **ArrayBuffer**, not an `ArrayBufferLike` view or unsafe cast.
5. Clears both the owned scratch copy and supplied transfer view in `finally`, on success and rejection. Response construction copies the payload; Node and native Worker transfer tests verify it remains independently readable afterward.

A sliced view does not expose padding or clear unrelated backing bytes. A Node-only shared-backing regression verifies the copy boundary without assuming SharedArrayBuffer support on Cloudflare. The source processor/DO/Worker buffers and response's platform-owned copy are distinct; clearing owned inputs does not claim complete native/platform/vendor erasure.

Successful responses are fixed `image/jpeg`, exact bounded content length, `Cache-Control: no-store`, `Pragma: no-cache`, `nosniff`, same-origin resource policy, and operation/digest headers. No CORS grant, image storage, image-bearing logs or fallback original image is added. Failures expose fixed codes/categories and no bytes. Strict JPEG acceptance, PNG stripping, output 1 MiB/128-chunk limits, dimensions <=512, deadlines and all existing restrictions remain unchanged.

## Independent verification client and local sequence

`gateway/tools/image-delivery.mjs` reads an authorized synthetic response into bounded transient memory: 1 MiB, 128 chunks and five-second caller deadline. It verifies no-store/MIME/length, expected operation/digest, strict JPEG metadata/structure/dimensions, then independently decodes with the already installed pinned native codec and a 262144-pixel output bound. The transparency control uses fixed white/half-alpha/opaque-red centre assertions. Only bounded attestations/booleans, dimensions/counts and digests leave the verifier; pixel samples/bytes are not saved or logged. Cancellation and buffer cleanup do not establish acknowledged managed/native termination.

`image-delivered-sequence.mjs` adapts the reviewed targeted sequence to delivery routes, bounds JSON controls, keeps permits only in a per-run map, and clears it in `finally`. It has no deployment/account code. Native workerd tests use deterministic JPEG doubles and isolated local SQLite with egress blocked. They exercise expiry before dispatch, concurrent duplicates/replay, four delivered controls, terminal malformed-decode uncertainty, and independent retired artifact replacement.

A managed transform can be durably complete while its HTTP delivery fails or expires. That is delivery uncertainty, not permission to refund a known dispatch, return bytes again, or retry. Status/usage attestations remain distinct from provider-metered transformations and actual cost. Failed/unknown managed work retains its uncertain hold and blocks replacement dispatches.

## Hosted approval still required

The local gate is passed. This is not evidence about actual Cloudflare Images output, entitlement, retention or metering. Before any separately approved hosted run, recheck the actual account's Free eligibility, Images allowance, permissions and billing. Finalize/rehearse the fixed one-run operator around this sequence with a fresh Worker/SQLite namespace, fresh Cloudflare-managed secrets, recorded UTC window, <=5 dispatches/one unfinished operation/100 slots/<=15 minutes and mandatory retirement.

Remove Images and current secrets after the run, independently probe both delivery/control routes for 410 and ordinary gateway 503, and reconcile observed usage separately from reservations/successes. Do not run old deployment operators or reopen retired ledgers. Historical wide-output failure, extra charged slot and absent namespace telemetry remain unproven until new authorized evidence exists. Missing metrics are not zero usage. No paid inference, real photograph, deployment or service activation follows automatically.
