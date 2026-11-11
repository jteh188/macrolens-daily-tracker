# Local scan gateway runtime — M3.6A

This directory is separate from the Lovable/TanStack application. The ordinary development gateway is deployed with default-deny responses. Its isolated temporary synthetic verifier completed M3.6B and is now retired with 410 responses and no current secret binding. Images and inference stay disabled. See [ADR-004](../docs/m3/ADR-004-local-cloudflare-runtime.md) and [the final M3.6B report](../docs/m3/M3.6B-hosted-verification.md).

Use Node22.19 or a compatible supported Node22 release and the project's pinned Bun1.4.4. The isolated tooling manifest/lock does not update the application's dependencies:

```sh
npm ci --prefix gateway/tools
bun run verify --maxWorkers=1
```

Alternatively, set `MACROLENS_CLOUDFLARE_TOOLS` to an already installed tools directory containing matching Wrangler/Miniflare/esbuild/workerd versions. This milestone used `/private/tmp/macrolens-build-tools`. Exact versions are checked before execution. No installation was needed for the recorded verification.

Individual local commands:

```sh
bun run gateway:types
bun run gateway:typecheck
bun run gateway:dry-run
bun run test --maxWorkers=2
```

The dry-run runner hardcodes `--dry-run` and accepts no publish command. Type generation and tests require local loopback sockets for workerd/browser fixtures. Generated runtime declarations and bundles remain ignored; regenerate rather than editing them. Generated declarations are fully type-checked, while ESLint excludes generated declarations/bundles.

`gateway/wrangler.jsonc` is disabled, secret-free configuration with a declarative SQLite class migration. No resource exists merely because it is declared. This base local runner has no publish command. Separate `wrangler.dev.jsonc` and `wrangler.verification.jsonc` manifests identify the account-owned development resources; the latter defaults to its closed entry. Do not publish or reactivate a verifier without separate approval.

The test-only `test-driver.ts` is bundled only by the integration harness, never by Wrangler. It uses fictional keys, signed synthetic consent, injected time and disposable test SQLite directories. Never supply real keys, real photographs or identifying data to this driver. Production exposes neither bootstrap nor signing endpoints. Future authentication/key-management/control-plane initialization is a separate milestone.

The explicit `tools/hosted-verification.mjs` operator is retained as audit/reproduction code for the approved run. It is not part of `verify` and requires an explicit authorization flag. Do not rerun it to renew this experiment: durable state pins its original expired window/key and 100 slots. Any new hosted experiment needs separate approval. See [ADR-005](../docs/m3/ADR-005-temporary-hosted-verifier.md).

## M3.7A local image trial

`wrangler.image-trial.jsonc` bundles only closed410 code, disables public hosting and declares no account, Images binding, namespace or migration. `gateway:dry-run` now packages this closed entry as well as the ordinary disabled Worker; security tests inspect both artifacts. `image-trial-contract.ts` checks the full processor/runner against generated Worker types and the binding interface against `ImagesBinding`.

`image-trial-local-driver.ts` is a privileged **local test driver**, not a hosted adapter. It contains injected clocks, a fictional signing key and explicit state/fault controls; it must never be deployed. The native harness allocates only disposable local SQLite, denies outbound traffic and disables telemetry/request logs. sharp0.35.5, already present in the pinned tools lockfile, performs independent native test encoding/decoding; no dependency installation/update is needed.

To repeat the optional real-browser checks, start this local-only server and open its printed loopback URL in Chrome at1280×800 and390×844, then stop the process:

```sh
MACROLENS_CLOUDFLARE_TOOLS=/path/to/matching/tools node gateway/tools/image-browser-check.mjs
```

Nine checks per viewport cover baseline JPEG acceptance/independent decoding at2×2 and512×256, strict rejection of ICC-bearing canvas output, malformed PNG, arbitrary URL rejection and a disabled binding. This test page is separate from MacroLens, has no diary/database access and blocks network connections with CSP. Viewport checks are not physical-device certification. See [ADR-006](../docs/m3/ADR-006-local-managed-image-trial.md) for the exact future hosted configuration, required authentication/consent adapter and separate approval boundary. Do not use remote development, deploy or add a live Images binding under M3.7A.

## M3.7B prepared hosted adapter — not activated

`image-trial-hosted.ts` now implements the fixed-fixture operator HTTP adapter and isolated DO. `wrangler.image-hosted.jsonc` is disabled, has no account/secret/Images binding, and is only packaged by the additional third local dry-run. Both prior dry-runs remain. No cloud resource exists merely because the SQLite class is declared.

The native `image-hosted-runtime.mjs` harness uses `image-trial-hosted-test-driver.ts` and owned deterministic JPEG controls, never a real Images binding. That privileged driver must never be deployed. A separate `image-trial-retired.ts` contains only410handling and a DO stub without execute/auth/image/storage code, and replacement is tested with old/no/wrong credentials.

See [ADR-007](../docs/m3/ADR-007-hosted-synthetic-image-preparation.md) for routes, strict key/consent handling, pinned window, durable counts/holds, metadata-only output, complete proposed activation manifest and retirement checklist. Hosted trials require a fresh account entitlement/usage/permission review and explicit approval of the exact manifest/window, separate namespace, Cloudflare secrets and fixed synthetic transmission. Do not add an Images binding, deploy, provision or run remote development under local preparation approval.

## M3.7C controlled stop

The one authorized hosted attempt has been retired. Do not rerun `tools/hosted-images-verification.mjs` or renew its closed namespace/window. Its first run stopped before any managed dispatch because it treated aggregate status snapshots as unique slot receipts; the corrected settled-delta check is local only. `image-hosted-operation.mjs` tests unconditional cleanup and the corrected interpretation. See [the complete result, cleanup and usage evidence](../docs/m3/M3.7C-controlled-stop.md). Any further hosted run needs explicit review/approval and fresh isolation, plus resolution of the RGB-only/metadata-only coverage limitations.

## M3.7D corrected single hosted trial — retired

The corrected shared sequence and local SQLite lifecycle rehearsals are in `tools/image-trial-sequence.mjs` and `src/gateway/image-sequence.test.ts`. Repeated concurrent status snapshots are expected; record the settled delta and any excess charges separately. The single approved M3.7D run accepted two actual outputs, then stopped on the wide fixture's strict output rejection. Its separate Worker is retired, Images detached, and current secrets deleted. **Do not rerun the operator or renew its closed ledger/window.** See [the results, coverage limitations, cleanup and accounting discrepancies](../docs/m3/M3.7D-hosted-trial.md). Further activation requires new approval; image validators remain unchanged.

## M3.7E offline investigation

[The local investigation](../docs/m3/M3.7E-local-investigation.md) traces the wide failure, reproduces distinct encoder/transport rejection cases, joins the three recorded operations and localizes the unmatched slot to the first observation. The evidence cannot identify the exact hosted rejection predicate. Keep transforms/validators/uncertain holds unchanged; no hosted call or live account query was made. The proposed diagnostic and independent-decoding interface requires separate review and hosted approval. Offline controls in `tools/image-compatibility-cases.mjs` are test-only and are not additions to the hosted fixture catalogue.

## M3.7F targeted diagnostics — local preparation only

The prepared adapter adds fixed rejection categories and a transaction-enforced five-dispatch cap, with a new configuration fingerprint. `wrangler.image-targeted.jsonc` remains disabled with no live account/Images/secrets and adds a fourth local dry-run. A proposed static RGBA catalogue fixture and targeted sequence are tested locally; they are not approved for hosted transmission. The shared application JPEG gate and all image limits remain unchanged. See [ADR-008](../docs/m3/ADR-008-targeted-image-diagnostics.md) and [completion/verification](../docs/m3/M3.7F-local-preparation.md). The current API is still metadata-only: independent hosted decoding needs the separately reviewed delivery contract. Do not deploy, reuse retired ledgers, or run a previous hosted operator under preparation approval.

## M3.7G.2 one-shot synthetic delivery — verified locally

`/trial/output-permits/<fixture>` and `/trial/outputs/<fixture>` now support direct authenticated, signed, single-use synthetic output delivery in the prepared adapter. No stored-result retrieval exists. The 76-character context preserves the full fixture digest; strict image acceptance and all caps remain. `src/gateway/image-delivery-response.server.ts` isolates standard Web API response/buffer logic from Cloudflare types, copies into an owned ArrayBuffer and clears owned inputs. Local native transfer, independent decoding and retirement pass; all checked-in manifests remain disabled.

See [ADR-009](../docs/m3/ADR-009-local-synthetic-output-delivery.md) and [full M3.7G.2 results](../docs/m3/M3.7G.2-local-verification.md). The complete local gate passed 583 tests. Hosted Images behavior/account readiness remain unverified; no activation is authorized here. Do not rerun previous deployment operators, reopen retired ledgers or retry uncertain transformations.

## M3.7H single trial — retired after transport stop

The one authorized M3.7H operator rehearsed successfully and passed the 583-test gate, but its first hosted control fetch failed with an import-dependent Node transport error. No image request was made. The tested retired artifact is deployed, Images and current secrets are removed, and independent/post-window probes confirm 410 Closed and ordinary 503 Unconfigured. See [the exact result, cleanup and accounting evidence](../docs/m3/M3.7H-controlled-stop.md). **Do not rerun `hosted-images-verification-m37h.mjs`, renew its readiness artifact, reopen its namespace or retry under the consumed approval.** Fixing/rehearsing the Node network path is separate local work; another hosted trial requires fresh authorization.
