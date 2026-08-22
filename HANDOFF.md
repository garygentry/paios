# Handoff — Milestone 8 (real-deployment foundation) **COMPLETE**; **the M8 gate is MET**; next is the post-M8 retrospective

**Last updated:** 2026-08-22

## Current state

**Milestones M0–M8 are COMPLETE** (all gates MET). **Milestone 8 — real-deployment
foundation (ADR-0006) is DONE:** all four real-I/O slices landed — **M8.1** (two-node
loopback handshake), **M8.2** (live enrollment + bounded turn), **M8.3** (real restart
recovery), and now **M8.4 — Real model provider — the M8 GATE.** M8.4 is the **fourth
real-I/O slice**: the M8.2/M8.3 **stubbed** model (`DeterministicAdapter`) is replaced by
**one real provider** — the pinned dsh-ecosystem **DeepSeek adapter**
(`@deepseek-ai/dsh-llm-deepseek@0.1.1-rc.2`, route `deepseek-official`) — mounted over the
documented `@deepseek-ai/dsh-llm` `LlmAdapter` seam **in place of** the stub (vision
principle 10: providers are pinned adapters; rule 1 — reuse, not a fork). Over the identical
M8.2/M8.3 real-I/O spine (loopback mTLS + live M2.2 enrollment + the full M1.4 dsh runtime +
file-backed persistence + the M2.4 stream), a **bounded turn runs end to end through the real
dsh agent loop** — the model call is a **real HTTPS request that leaves the process to the
provider API and returns**, its streamed reply assembled and durably flushed. The **MODEL
SEAM is the only thing that changed** (transport/enrollment/persistence/stream byte-identical),
so the M2.4 invariants hold exactly as M8.2/M8.3.

M8 introduced **no** new architecture, package abstraction, or protocol surface (rule 9);
loopback/private INBOUND only (rule 6 — a real provider is OUTBOUND egress, allowed); no dsh
fork (rule 1); no dsh pin move (rule 2 — dsh stays `0.1.1-rc.2`); single-user; security on
(rule 5). **The offline-proven `@paios/*` contracts now run as real, mutually-authenticated
loopback processes with a real model — the running pilot ADR-0006 required.**

Baseline: **51 files / 559 tests pass** (+1 key-gated skip); dsh `0.1.1-rc.2`; cordis `4.0.1`;
28 `@paios/*` packages; toolchain unmoved.

## What this session did (M8.4)

The M8.2/M8.3 harness parameterized with a real provider + one 2-axis real-I/O test, plus one
real-I/O-driven product change (evidence task, rules 9, 10):

1. **Real provider behind the pinned adapter.** `tests/m8-harness/turn-node-process.ts` is
   extended **additively**: an optional `realProvider` directive makes `mountRuntime` mount the
   pinned DeepSeek adapter (`deepseek-official`) and set `agentOptions = { provider:
   'deepseek-official', model, maxTokens }` **instead of** registering the deterministic stub;
   **unset ⇒ byte-identical M8.2/M8.3 behavior** (both suites still pass). The adapter reads its
   **API key per request from the environment** (`apiKeyEnv`, default `DEEPSEEK_API_KEY`) inside
   the node process — never an argv value, never printed (rule 4).
2. **A real bounded turn end to end (success axis).** With a real key, `agent.followup` →
   `whenIdle` → `sessions.flush` drives a real HTTPS model call; the turn advances the node-owned
   cursor and the client reads **durable replay + a live tail with no gap/duplicate** (M2.4),
   identical in shape to M8.2/M8.3. Assertions are **invariant-based, not content-based** (robust
   to non-deterministic output). Validated live (against an OpenAI-compatible OpenRouter
   `deepseek/deepseek-chat` route through the adapter's `baseURL` seam): turn 1 → cursor **15** at
   **~1.87 s**, replay `[2,5,13,15]`; turn 2 → **28** at **~1.66 s**, live `[17,20,26,28]`.
3. **A real failure mode (failure axis).** With a deliberately-invalid key, a bounded turn
   produces a **real `401`** from the provider API, surfaced as a **bounded** provider-neutral
   `AUTH` code (~0.13–0.47 s), **never a leaked provider body**. The failed turn is **durably
   recorded as an error turn** (`turn/end.reason.kind === 'error'`; cursor advances to seq 10),
   `whenIdle` resolves, the node **does not crash**, and a subsequent replay chains cleanly — the
   M5.6 recoverable-outcome property at the model boundary.
4. **Portable + CI-safe.** The **success axis skips** without a provider key; the **failure axis
   skips** without egress; both skip on `EPERM`/missing openssl — the deterministic suite stays
   green (the M8.1–M8.3 skip precedent). The committed test defaults to the **canonical DeepSeek**
   endpoint; the `baseURL`/model/key are env-overridable for the operator.
5. **One deliberate dependency (rule 2, recorded).** `@deepseek-ai/dsh-llm-deepseek@0.1.1-rc.2`
   — a dsh-ecosystem package at the **same pin** — as a root devDependency (test-only; no
   `@paios/*` package depends on it). Auto-covered by the M7.5 `tests/dsh-version-guard.test.ts`
   pin guard; **no dsh pin move** (dsh stays `0.1.1-rc.2`).
6. **One real-I/O-driven product change (rule 10).** A real gateway's `vendor/model` ids surfaced
   that `@paios/session-lifecycle`'s shared identifier `TOKEN` rejected `/`. Fix: a **separate
   `MODEL_TOKEN`** (`…[A-Za-z0-9._:/-]…`) applied **only** to `agentOptions.model`, leaving the
   `sessionId`/`workspaceId`/`provider` constraints unchanged so the slash never loosens paios
   identity validation. The class of implementation revision ADR-0006 explicitly permits. **No
   new ADR** (the pinned-adapter boundary is pre-decided; DeepSeek is a slice/config choice).
7. **No leak (rules 4, 12).** The provider key is read from `process.env` inside the child; a
   failure reports only a provider-neutral code (the provider message stays node-local, never
   emitted). Throwaway TLS + ed25519 material + the sqlite DB per run in an OS temp dir, removed
   on teardown — **nothing tracked**.

## Artifacts changed

- **New:** `plans/m8.4-real-model-provider.md`; `tests/m8.4-real-model-provider.test.ts`;
  `reference/findings/M8.4-real-model-provider.md`.
- **Updated:** `tests/m8-harness/turn-node-process.ts` (additive `realProvider` branch +
  bounded `turn-outcome`/`turn-error` — M8.2/M8.3 behavior identical when unset);
  `packages/session-lifecycle/src/index.ts` (the `MODEL_TOKEN` model-id relaxation);
  `package.json` + `pnpm-lock.yaml` (the pinned provider-adapter devDependency); `ROADMAP.md`
  (M8.4 → done; M8 GATE → MET); `plans/README.md`; this handoff.
- **No other `packages/` source change**; no dsh fork/pin/toolchain change. Reuses the
  M8.1–M8.3 harness spine (`register-ts.mjs` + `ts-hooks.mjs` + `throwaway-certs.mjs`) unchanged.

## Repository state to preserve

Do not rewrite completed history. Prior milestone commits (through M8.3) are pushed. This
session's M8.4 commit lands on top of `codex/foundation`.

## Validation

- `pnpm test`: **51 files / 559 tests pass** (+1 key-gated skip; was 50/558). The success axis
  runs where a provider key is present (validated live this session) and skips otherwise; the
  failure axis runs where egress is permitted (validated live against the real provider — a real
  `401` → bounded `AUTH`) and skips otherwise.
- `pnpm typecheck` (root `tsc` over `tests/**` + per-package) / `pnpm build`: green.
- `tests/dsh-version-guard.test.ts`: green — the new provider-adapter dep is at the exact pin.
- `git diff --check` clean; no key/cert/`$DSH_HOME`/runtime/DB added; secrets scan of the active
  change clean. The temporary OpenRouter key file supplied for the live success-axis validation
  was deleted after use (nothing tracked).

## Next task (paste-ready prompt for a FRESH session — the post-M8 retrospective)

Milestone 8 completes the roadmap's real-deployment foundation; **rule 13 applies.** Start a
**new session** with the prompt below (preserved here so it survives context loss).

```
The paios M0–M8 roadmap on branch codex/foundation is COMPLETE — every gate MET. Milestone 8
(real-deployment foundation, ADR-0006) landed all four real-I/O slices: M8.1 (two-node loopback
handshake), M8.2 (live enrollment + bounded turn), M8.3 (real restart recovery), and M8.4 (real
model provider — the M8 gate). The offline-proven @paios/* contracts now run as real,
mutually-authenticated loopback node processes that: complete a paios-node-protocol@1 mTLS
handshake; enroll a service.gateway@1 client and drive a bounded turn end to end through the real
dsh agent loop against a REAL model provider (the pinned dsh-ecosystem DeepSeek adapter over the
@deepseek-ai/dsh-llm LlmAdapter seam — a real HTTPS model call that leaves the process and
returns); durably flush and serve replay + a live tail with no gap/duplicate (M2.4); survive a
real process SIGKILL and rebuild from a file-backed sqlite DB; and surface a real provider failure
(a 401) as a BOUNDED outcome (a provider-neutral AUTH code, no leaked body), the failed turn
durably recorded as an error turn without crashing. Real cost/latency were observed (~1.7–1.9s per
bounded turn; a 401 in ~0.1–0.5s). Baseline: 51 files / 559 tests pass (+1 key-gated skip); dsh
0.1.1-rc.2; cordis 4.0.1; toolchain unmoved. See reference/findings/M8.1..M8.4-*,
docs/decisions/0006-real-deployment-foundation.md, and docs/mvp-complete.md.

This session is the POST-M8 RETROSPECTIVE. It is a DECISION/DOCS task, not a feature build: revisit
the roadmap's "Beyond the MVP" tracks (richer IDE features, semantic/graph knowledge, native
mobile clients, multi-user separation, remote execution providers, additional UI workspaces,
offline/local models, wider integrations) NOW WITH the running-pilot evidence M8 produced — real
transport/reconnect timing, real restart durability, and (new in M8.4) real model cost, latency,
and failure behavior behind the pinned adapter. For EACH track, record the updated finding:
proven-agnostic (needs no new abstraction — implement when a concrete need appears), not-yet-
justified (rule 9 — do not build without a measured need), or ADR-gated (crosses a durable
boundary — protocol event or authority model — needing an ADR + milestone). The load-bearing
question the retrospective must answer: WHICH abstraction, if any, does the M8 running-pilot
evidence now genuinely justify scheduling — and is any track ready for its own ADR + milestone?

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. Especially rule 9 (keep the system small — do NOT introduce a new
   abstraction without a measured milestone requirement and ADR), rule 2 (pins are deliberate),
   rule 10 (evidence completes work — a retrospective is complete only when its finding changes a
   contract, ADR, or implementation plan), rule 11 (keep HANDOFF.md current), rule 13 (start fresh
   after a milestone gate).
2. HANDOFF.md — current state (M0–M8 complete).
3. docs/mvp-complete.md — the PRIOR retrospective this one UPDATES: it recorded each track's
   finding when the only evidence was offline/deterministic. M8 changed the evidence base; this
   session revisits those findings with real-I/O data.
4. reference/findings/M8.1-*, M8.2-*, M8.3-*, M8.4-* — the running-pilot evidence (real handshake,
   enrollment, restart, and real model cost/latency/failure). docs/decisions/0006-* (the M8 track
   boundaries) and ROADMAP.md "Beyond the MVP".
5. docs/vision.md, docs/architecture/overview.md — the durable boundaries any post-M8 track must
   respect.

DELIVERABLE: a retrospective document (e.g. docs/post-m8-retrospective.md, or an update to
docs/mvp-complete.md — decide and record which) that, per "Beyond the MVP" track, states the
updated abstraction finding WITH the specific M8 evidence that informs it, and a single
load-bearing recommendation for what (if anything) to schedule next — each ADR-gated candidate
named with the boundary it crosses. If the evidence justifies a concrete next milestone, draft its
ADR proposal (status: proposed) and the ROADMAP milestone shell; if it does NOT, say so explicitly
and record why (rule 9 — the strongest post-MVP move may be to STOP and run the pilot longer before
building anything). Do NOT build any feature track this session — the retrospective decides IF and
WHAT, not how.

FIRST ACTION: write plans/retrospective-post-m8.md (objective, the per-track evidence-to-finding
method, deliverable shape, non-goals) BEFORE writing the retrospective doc. Then produce the
deliverable and update ROADMAP.md ("Beyond the MVP" findings refreshed) and HANDOFF.md. This is a
docs/decision task: NO new package, protocol event, dsh dependency, pin, or toolchain change.

NON-GOALS this session: building any "Beyond the MVP" feature; any new @paios/* package/abstraction
(rule 9) or protocol surface; a dsh pin move (rule 2); internet/public exposure (rule 6);
rewriting completed history.
```
