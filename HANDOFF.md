# Handoff — M2.2 enrollment and identity complete

**Last updated:** 2026-08-20

## Current state

M2.2 is complete on `codex/foundation`. The branch and
`origin/codex/foundation` both began this task clean at `6a30ae7`; the protected
history through M2.1 was preserved without rewriting. M2.2 is committed as
`identity: add enrollment state machine`; resolve its hash from Git.

The new private `@paios/identity` package defines strict version-1 portable
public identity records and a deterministic node-local enrollment lifecycle.
It adds no listener, gateway, certificate authority, TLS carrier, OIDC/browser
session, caller assertion, grant enforcement, remote handler, replay/live tail,
remote execution, UI, or stock dsh HTTP exposure. Dsh remains exact-pinned at
`0.1.0-rc.6` and Zod remains exact-pinned at `4.4.3`.

## Proven contract

- User, device, node, and service records are strict, immutable, bounded,
  location-independent public JSON values. Unknown identity versions fail
  closed without echoing rejected values.
- OIDC issuer/`sub`, email, display names, public-key bytes, certificates, CSRs,
  endpoints, credentials, private keys, pairing material, paths, dsh runtime
  values, provider/model data, grants, and arbitrary errors stay private.
- Pairing generates a local node key plus short-lived single-use proof, retains
  only the proof digest, and requires exact proof, separate fingerprint
  confirmation, and a trusted authenticated-confirmation marker.
- Pairing state is consumed on every completion attempt. Wrong proof,
  fingerprint substitution, replay, timeout, or cancellation destroys the
  pending key and fails closed.
- Node rotation proves possession of the valid current local key, creates a
  distinct next generation, and destroys the old key only after successful
  commit. Service rotation cannot change service profile or identity.
- Credential expiry prevents new identity operations and destroys retained
  node key state. Emergency enrollment after expiry/revocation requires a new
  node identity; no continuity recovery ceremony was invented.
- Revocation epochs must strictly increase. Devices are independently
  expirable/revocable without changing user, node, or service identity.

Full rationale and deferrals are in
[`Finding M2.2`](./reference/findings/M2.2-enrollment-and-identity.md).
Executable evidence is [`tests/identity.test.ts`](./tests/identity.test.ts).

## Immediate next task

Execute M2.3 Authenticated transport from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m2.3-authenticated-transport.md` and,
before adding any listener, specify the smallest encrypted mutually
authenticated carrier around M2.1 values and M2.2 identities: distinct node
and service certificate profiles/lifetimes, local private-key ownership, trust
anchors and staged rollover, signed monotonic revocation freshness/rollback,
peer profile and audience checks, bounded transport identity context, and
offline/expiry behavior. Inspect the exact-pinned dsh `0.1.0-rc.6` public web
seams only as private adapter evidence. Do not expose stock dsh HTTP or add
commands, replay/live tail, grants, remote execution, or UI early.

## Repository state to preserve

The completed pushed history on `origin/codex/foundation` before M2.2 is:

- `6a30ae7` `protocol: specify versioned node values`
- `9631347` `node: prove restart and offline autonomy`
- `6260a92` `docs: require milestone session handoffs`
- `08b6f21` `node: add separated resident lifecycle`
- `fd46edd` `node: add dynamic coding preset`
- `175403e` `node: add session lifecycle adapter`
- `02d622f` `node: add explicit workspace catalog`
- `c5f79d2` `node: add minimal node core service`

Do not rewrite this history. M2.2 is the next commit above `6a30ae7` and has not
been pushed by this session.

## Validation

- `pnpm typecheck`: passes for root contracts and all seven private packages
- `pnpm build`: passes for all seven private packages
- `pnpm test`: 9 files, 67 tests pass
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/runtime/path/sensitive-data scan: passes; sensitive
  terms occur only in documentary exclusions and synthetic rejection sentinels
