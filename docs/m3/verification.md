# M3.1 verification report

Date: 2026-11-07. Baseline: `6a21c435299e8d7c9fe3603aeac03b40d47585ee` (GitHub main independently read, then fetched and checked out). Branch: `milestone/m3.1-foundation`. Existing checkout was clean; no prior user edits displaced. Local branch only: no push, PR, merge or deployment performed.

## Changes

- ADR-001: trust boundaries, consent/retention/re-encoding, provider interface, ingredient-level review, distinct quantity/calorie uncertainty, USDA source rules, atomic schema7 logging proposal and durable cost admission design.
- Evaluation protocol: proposed80meal dataset, provenance/consent, labels, grouped splits, exact prompt/reproducibility, metrics/denominators, confidence intervals, targets and manual-flow crossover study.
- Candidate research: Qwen2.5-VL3B, Qwen3-VL4B, current Gemini3.1Flash-Lite, license differences, lifecycle checks, published tariff and provider-cap enforcement gaps; phased plan and copy-ready next decision.
- Ephemeral proposal/provider types appended to domain types; strict pure runtime parser rejects extra fields including nutrition/FDC IDs, duplicate IDs, invalid/oversize ranges and hidden main rows. Unknown ranges remain null. Calorie-span helper uses existing nutrition math on supplied validated Food; it is not an identity or calibration estimator. Canonical mass validation allows deliberate out-of-range corrections.
- Server-named disabled provider with no transport, credentials, config enable path or fallback; not imported by production routes. New modules are inert foundations, not a live scan feature or functioning budget ledger.
- README links the review package. No existing M2 domain/storage/UI behavior changed.

## Checks actually run

- TypeScript `tsc --noEmit`: passed.
- ESLint entire repository, zero warnings allowed: passed.
- Production Vite build: passed; retains framework config and chunk-size notices. No deployment command run.
- New focused tests:17 passed across2 files (parser, independent data copies, malformed envelopes/rows, invented nutrition/IDs, duplicates, hidden main, invalid mass, row/text caps, oil-vs-vegetable calorie sensitivity, unresolved mapping/amount, canonical corrections and disabled provider with fetch spy).
- Full Vitest suite on built output: **351 passed,34 files, zero skipped**, including existing storage migrations/receipts/races, server mapping/secret-boundary tests, SSR and18 isolated responsive browser checks. Final run used two workers and a temporary local browser server. First restricted run passed333 but could not bind that server (EPERM), causing18 skips; the unrestricted final run resolved this environment limitation. No code/test weakened to bypass it.
- `git diff --check`: passed. No dependency install or lockfile changes. Used existing installed Node toolchain/dependencies; pinned Bun orchestration and fresh-install CI were not rerun. Existing cached Bun discovered but not needed for checks.

Logs are local temporary evidence: `/private/tmp/macrolens-m31-build.log`, `/private/tmp/macrolens-m31-tests-unrestricted.log`. Do not treat ephemeral logs as durable CI artifacts.

## Not changed or tested

Schema remains7 and compatibility marker2; no stored records rewritten, no routes/camera/upload/correction UI, atomic batch log, decoder, durable budget ledger, provider secrets or real provider implemented. No real photos, labels, performance measurements, calorie accuracy/calibration claims, local feasibility run, large download, hosted free/paid inference, spending, cloud/storage provisioning, hosted live-app verification, new dependency audit, production merge or publishing. Evaluation metrics are specified, not an implemented benchmark/scorer. The proposed acceptance thresholds are unmeasured. M2 regression checks demonstrate compatibility within their coverage, not a guarantee of every browser/platform.

## Primary-source read evidence

Official Gemini pricing, model and terms pages were fetched as bounded text only, with no API keys and no inference. Temporary SHA256 snapshots (not model assets):

- Pricing: `ad2140dd935ccca0a66bb70f7c1b59b5e4c74d6180b599a8c32e0dcf4a422a2e`
- Terms: `3541ca84c8be4c6de243a33165b495ab73b8de3280ce7c22a3858dca41872875`
- Model: `47da1c404e339a9180117d393d00cc97a0bb8e0803fdafbcbd6b4d16332a04a4`

Source links and scope caveats are in research.md. Tariff verification is not account availability testing or spending approval.

## Decision boundary

M3.1 deliverables are complete as a review package. Before M3.2 implementation, user decisions belong in the original coordinating ChatGPT chat. Use the copy-ready decision in research.md; no messages have been sent to another service. The proposal asks for an architecture exception to AGENTS.md's USDA-only external boundary, but current work adds no such integration. Future paid usage remains default-denied even after architecture approval.
