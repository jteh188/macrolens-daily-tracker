# ADR-008 — Targeted image diagnostics and local trial preparation

Status: accepted **local preparation only, M3.7F**. Baseline `6075948`, branch `milestone/m3.1-foundation`. No hosted activation is authorized. This supplements ADR-006/007; it does not reopen M3.7C/D or authorize synthetic transmission, byte delivery, paid usage or real images.

## Decisions

1. Keep the existing `preparedJpegIsClean` acceptance predicate unchanged in `src/lib/image-preparation.server.ts`. No main application, diary or database change. Output format, privacy restrictions and all byte/dimension/chunk/deadline limits remain unchanged.
2. Add fixed rejection categories only, with no dynamic interpolation, raw headers, image bytes, image-derived content, marker values, dimensions, EXIF/text, upstream status number or exception messages. Existing authenticated synthetic result metadata remains unchanged apart from the optional allowlisted category. No diagnostic log sink is installed.
3. The processor reports the first failed transport/resource check. On structural rejection, a bounded diagnostic-only rescan classifies the failure. That observer cannot grant acceptance; it calls the existing predicate and falls back to `jpeg-structural-rejection` if a future validator change cannot be explained. The duplication is intentional to avoid modifying the application's shared validator, and requires review when that validator changes. A category is a rejection family, not proof of a service's internal failure or pixel correctness.
4. An optional internal observer preserves the existing `TrialImageResult` shape. Observer exceptions are swallowed; callbacks cannot change admission or refund holds. Runner/processor emit at most one category per invocation and ignore late diagnostic completion. Outer pipeline versus inner output deadlines retain distinct categories; whichever deadline actually wins is authoritative. No promise cancellation/managed termination guarantee is inferred.
5. The prepared hosted adapter includes the category in authenticated failure responses and bounded failure records. It validates category values before status reads; unknown diagnostic values fail closed. Historical records without a category remain readable. Validated result records cannot carry a failure category. No raw byte delivery, new HTTP route, completion authority or SQL/fault endpoint is added.
6. Lower **prepared hosted** dispatch admission to five via `ImageTrialStore(storage, 5)`, checked inside the same synchronous transaction as reservation and replay/unfinished-operation checks. Legacy low-level/local ten-dispatch behavior remains the constructor default for historical regressions; the prepared hosted adapter always supplies five. The configuration fingerprint moves to `macrolens-m37f-diagnostics-five-v1`, binding the keys and revised catalogue. Never reuse prior namespaces/windows/keys.
7. Add one **local review candidate**, `transparency`, to the fixed catalogue, preserving all eleven original fixture bytes/digests. It is a deterministic 48×16 PNG8 RGBA image with three 16-pixel-wide bands: transparent black, alpha-128 black, opaque red. SHA-256: `9c61593c3d82ffaa62faf4c6e0127e16ee8c1a2ad521ea529c38316818375159`. No user/external image or metadata. Hosted use needs explicit fixture review/approval. Native test controls use locally generated JPEG bytes, not captured Cloudflare output.
8. Keep checked-in manifests default-disabled. New `gateway/wrangler.image-targeted.jsonc` has no account, Images/AI/storage-service binding, credentials or nonzero dates; hosting/previews/logs/traces disabled. A fourth local dry-run packages it. Existing retired artifacts and ordinary default-deny gateway are unchanged.

## Diagnostics

The allowlist is `IMAGE_DIAGNOSTICS` in `src/gateway/image-diagnostics.server.ts`:

| Stage | Categories |
| --- | --- |
| Response envelope | `response-status`, `response-mime`, `response-encoding`, `response-body`, `declared-length-syntax`, `declared-length-cap` |
| Bounded stream | `stream-type`, `stream-byte-cap`, `stream-chunk-cap`, `stream-length-mismatch` |
| JPEG policy | `jpeg-envelope`, `jpeg-marker-boundary`, `jpeg-segment-length`, `jpeg-jfif`, `jpeg-frame-layout`, `jpeg-dimensions`, `jpeg-components`, `jpeg-scan-layout`, `jpeg-metadata`, `jpeg-unsupported-marker`, `jpeg-nonbaseline-frame`, `jpeg-end-or-trailing`, `jpeg-structural-rejection` |
| Orchestration | `output-deadline`, `service-exception`, `admission-unavailable`, `completion-unavailable`, `pipeline-deadline` |

Categories carry no observed payload values. Frame/layout and termination categories deliberately group related structural failures. If multiple constraints fail, the first observed gate wins; a chunk-cap failure cannot establish the final stream byte count. Parsing/codec exceptions remain fixed categories and never echo error text. Successful structural acceptance remains distinct from independent entropy/pixel decoding.

## Proposed hosted configuration — not enabled

After fresh account eligibility, permissions, Images allowance and billing review, separately approve one new Worker (proposed `macrolens-image-targeted-dev`) and new SQLite namespace/class. Do not connect it to MacroLens or ordinary budgets. Two fresh independent 256-bit secrets belong exclusively in Cloudflare secret management; no values in manifests/arguments/logs/repository. Use the production prepared entry, never the local test driver.

Copy the disabled targeted manifest into an ephemeral reviewed activation artifact and change only:

| Field | Proposed value |
| --- | --- |
| name | `macrolens-image-targeted-dev` (confirm unused at preflight) |
| account_id | Intended account, independently reverified at preflight; historical account `00000000000000000000000000000003` is not a fresh entitlement check |
| main | Absolute path to `gateway/image-trial-hosted.ts` |
| compatibility_date | Existing tested `2026-11-04`; review compatibility before changing it |
| workers_dev | true only after explicit activation approval |
| previews/observability/logs/traces | false |
| vars | `IMAGE_TRIAL_MODE:synthetic`, explicit UTC epoch `START`, `END=START+180000` |
| images | `{binding:"IMAGES"}` only after approval/Free entitlement check |
| durable_objects | `IMAGE_TRIAL_LEDGER` / `ImageTrialLedger`, fresh Worker-owned SQLite namespace |
| migration | `m37f-targeted-v1`, `new_sqlite_classes:["ImageTrialLedger"]` |

Record actual start/end UTC **before** activation. Three minutes is proposed, never more than 15 minutes. Existing authoritative guard enforces <=900000 ms and 100 request slots before authentication/routing; the prepared dispatch transaction enforces <=5 reservations and one unfinished transformation. Rejected/closed/excess requests may still consume platform usage: this is not an absolute billing cap. The run must not extend its window, replenish slots, reset state or retry an unknown operation.

The account was **not queried during M3.7F**. M3.7D's Free subscription/no-payment/3-of-5000 observation is historical only. Stop if fresh review reveals payment, subscription, permission or unsupported-capability changes. Do not infer missing usage as zero.

## Local sequence and proposed hosted coverage

`targetedImageSequence` is a shared, injected request sequence **without deployment or network/account code**. Native tests run the exact sequence with synthetic image doubles:

1. Missing/wrong authentication and missing consent denied.
2. Mint an expiry-only clean permit; wait beyond TTL before processing and verify 403 and zero reservations.
3. Mint a fresh clean permit, send five intentional concurrent duplicates; at most one can process. Verify one success/reservation and replay denial; unknown transport/processing stops the run without retry.
4. Process metadata, transparency, then wide controls sequentially. Rejections stop immediately and retain uncertainty. Fixed accepted output metadata is bounded and no-store. Local codec tests independently decode and sample the alpha compositing control; they do not establish hosted pixel fidelity.
5. If all four controls succeed, a fifth, intentional bad-deflate dispatch exercises sanitized service failure last. It keeps the final uncertain hold. It is not a retry. If any earlier output fails, this dispatch is skipped.
6. Always close, replace with independent retired code without Images, remove current secrets, and check old/no/wrong-key closed routes plus ordinary default-deny in the authorized hosted operator. Native rehearsals verify retired replacement/old-key handling; full existing tests preserve the ordinary 503 behavior.

Sample baseline/status snapshots remain aggregate values, never unique request tickets. Application reservations, binding attempts, accepted outputs, uncertain holds, account unique transformations and costs remain separate. Capture exact namespace/Worker/version/UTC intervals and sanitized synthetic request/operation IDs. Record before/after Images allowance, asynchronous Worker/DO metrics, query variables/freshness/sampling and unresolved differences. Keep actual costs null absent authoritative reconciliation. Retain the M3.7D extra slot/missing namespace evidence; neither this code nor three historical Images units releases its wide hold.

## Independent hosted decoding: explicit unresolved interface decision

ADR-007's current HTTP adapter returns **metadata only** and clears successful JPEG bytes. Therefore the prepared diagnostic run can precisely characterize wide/metadata/output failures and expiry, but cannot independently decode actual hosted JPEGs or verify composited pixel values. Local native decoding is not a substitute. No raw output endpoint was silently introduced under the diagnostics change.

If the intended hosted run must close **all** decoding/transparency gaps, separately approve and locally implement/rehearse this narrow delivery contract **before activation**:

- A fixed authenticated synthetic-output execution route bound to the same single-use permit/fixture/operation; no arbitrary bytes, upload, URL, transformation or real photo.
- Direct one-time streaming of **already validated** JPEG output, <=1 MiB per output and <=5 outputs/run. Preserve the five reservations/one unfinished dispatch/100 slots/window. No rejected/profile-bearing output delivery or persistent byte cache/storage.
- Fixed no-store/nosniff MIME and operation/digest binding; no image-bearing logs. Deliver only to the approved local operator, decode in bounded transient local memory with the pinned independent codec, and discard bytes after fixed assertions. Persist only allowlisted pass/fail attestations, not pixels/samples/content in diagnostics.
- Verify expected dimensions, decoded channels, SHA-256 binding, and white/half-alpha/opaque-red centre samples with declared JPEG tolerance (local candidate uses maximum channel error 12). Decode failure or lost delivery stops the run; no redelivery/retransformation/retry, uncertainty about verification retained separately from already committed managed success.
- Fresh local tests for authentication, permit/route binding, duplicate delivery, partial response, size/time limits, corruption, no-store and retirement before approval of the final activation artifact. Review the delivery change against ADR-007 privacy and operation semantics.

This interface is a **proposal only**; neither implemented nor approved for transmission. Approval options are (A) a clearly limited metadata-only diagnostic trial with independent decoding deferred, or (B) approve local delivery preparation/review first, then authorize a complete targeted hosted trial. Do not report full independent hosted decoding readiness for option A.

Neither path authorizes real photos, provider/model calls, inference spending, paid plans, model downloads, Lovable changes, push/merge or application launch. Managed processing still does not guarantee 32 MiB decoder memory, acknowledged termination or vendor erasure.
