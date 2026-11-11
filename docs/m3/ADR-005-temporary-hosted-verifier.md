# ADR-005 — Temporary authenticated hosted synthetic verification

Status: approved and implemented for the bounded M3.6B verification task only. Baseline `5352f83`. This is not an image upload, model activation, user authentication or production budget service. The ordinary gateway and all application/diary code remain unchanged.

## Isolation and credentials

The verifier Worker is `macrolens-synthetic-verifier-dev`; its SQLite class/binding is `SyntheticVerificationLedger` / `VERIFICATION_LEDGER`. It has no binding to the ordinary gateway's namespace or any future production budget state. A fixed object name inside this separate namespace holds the entire authoritative verification quota.

A new 256-bit random authentication secret is generated only in the provisioning client's memory, uploaded over stdin to Cloudflare secret management, and used transiently in Authorization headers. It is never stored in a local file, command argument, configuration, source, evidence JSON or log. A domain-separated HMAC derives the synthetic permit signing key in Worker memory; no ordinary gateway key is reused. Current secret bindings are deleted after verification. Local tests use separate fictional random keys, never the hosted credential.

All comparison uses SHA-256 fixed-size hashes and the runtime's constant-time comparison. Responses contain only fixed codes, booleans, counters, opaque actor IDs and synthetic-state digests. Neither requests nor exception details are logged. Observability, invocation logs, traces and version-preview URLs are disabled. A forced actor reset uses only the fixed diagnostic `M36B_SYNTHETIC_RESTART`; no request or credential is interpolated into it.

## Authoritative limits

Trusted deployment variables specify absolute start/end times, bounded to at most 900,000 ms. The actual hosted run selects 120,000 ms, below the approved 15-minute ceiling. Browser/client input cannot choose or move these times.

The first request atomically creates only the dedicated guard row. Every request routed to the enabled, configured adapter—including missing/wrong credentials, invalid methods, bodies and paths—must acquire one of 100 durable slots **before authentication or scenario execution**. One synchronous SQLite transaction checks the pinned key fingerprint, window, monotonic high-water mark, closed bit and counter, then increments the counter. Lost acknowledgements conservatively consume their slot. Restarts do not reinitialize the table or counter. Missing/corrupt existing state denies without repair/reset. Changed keys/windows do not renew the experiment.

The counter saturates at 100; subsequent attempts receive refusal responses and cannot execute scenarios. Refused network attempts still exist and can be metered by Cloudflare—an admission cap cannot cap incoming HTTP traffic or the whole account's invoice. Concurrent processed slots remain globally bounded, rather than per process/session. Observing expiry durably closes the guard so clock rollback cannot reopen it. The `close` operation is also durable and irreversible through this interface.

The time window bounds admission. Work is a fixed, bounded synthetic scenario list; it is not a general execution sandbox or a paid-operation cancellation guarantee.

## Allowed operations

Only empty-body authenticated POST requests to fixed `/verify/<scenario>` names are supported. Empty POST framing is recognized using HTTP Content-Length 0; request bodies are never consumed, decoded, stored or forwarded. Nonempty bodies/other methods/unknown paths deny after consuming a slot. There is no arbitrary SQL, request-driven quote/model/identity, caller-selected object scope, reset, network proxy or file/image endpoint.

Allowed scenarios explicitly bootstrap only synthetic state; exercise fixed budget reservation/dispatch IDs; issue/consume an internal synthetic signed permit; run bounded consent/session/invite/global-limit, expiration, rollback-clock, reconciliation and failure assertions; return a state digest; or perform a fixed actor restart. The existing M3.3/M3.5 budget/admission code runs against actual Durable Object SQLite storage. Positive cost values and authorization exist exclusively as synthetic ledger fixtures and never connect to a provider.

Clock tests inject bounded server-owned time into synthetic budget/permit engines. They do not change Cloudflare's clock or the real admission clock. Actual wall-clock expiry of the hosted adapter is separately verified. Intentional SQL errors exercise real transaction rollback. Dispatch remains fenced once, and uncertain holds/reconciliation retain their established semantics.

`ctx.abort` resets the actor after the slot's explicit storage durability barrier, with retries disabled. The next request must have a new actor UUID, identical fixture-state digest and the correct incremented durable request counter. This proves an observed reset/reconstruction, not cross-region disaster recovery. [Cloudflare state API](https://developers.cloudflare.com/durable-objects/api/state/), [SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).

## Retirement and independent verification

The committed configuration points to `verification-closed.ts`, not the active adapter. Cleanup replaces the active deployment with this 797-byte bundle: every HTTP request returns 410/closed, and the Durable Object has no scenario, bootstrap or authentication RPC. The closed bundle contains none of the auth/scenario implementation. This is stronger than retaining the active interface behind a mode flag.

The operator script runs cleanup in finally on success or failure. It attempts deletion even after uncertain secret-upload acknowledgement, lists current secrets afterward, tests the retired endpoint with old/missing/wrong credentials, and rechecks the ordinary default-deny gateway. The live absolute deadline remains a fallback if a client process is forcibly terminated before finally can run. The final active configuration is disabled with start/end0.

No automatic deletion of SQLite records occurs: the tiny isolated synthetic records remain for audit. Cloudflare-managed deployment history and platform audit retention are not cryptographically erased by deleting a current secret binding. Historical code's pinned experiment is expired/closed, and current routes expose only the closed entry. Any new experiment requires separate authorization; do not silently renew this one or reset its quota.

## Verification and scope

The native workerd suite covers concurrency, invalid-attempt accounting, key/window pinning, restart persistence, expiry/rollback logic, fixed synthetic scenarios and closed-entry replacement. Build/client scans keep verifier internals out of the ordinary gateway and application bundles. Full local checks run before hosted activation and again after operator hardening where needed. The hosted completion report records actual counters, versions, namespace metadata, outcomes and cleanup checks.

No Images, AI, R2, provider key, real photograph, model download, diary data, guest schema migration, Lovable change, application publication, GitHub push or merge is part of this design. Workers Free is checked before deployment. A verifier is not a provider billing cap and does not authorize inference or future milestones.
