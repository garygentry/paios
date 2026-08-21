# ADR-0005 — Dsh client composition boundary for the paios shell

- **Status:** accepted
- **Date:** 2026-08-21

## Context

Milestone 4 builds one responsive web shell that operates remote sessions on
multiple autonomous nodes across mobile and desktop. Dsh rc.6 ships the browser
client as ~40 `@deepseek-ai/dsh-client-*` packages. Before writing any UI, paios
must decide precisely which of those surfaces it reuses and which it replaces,
and where its own multi-node connection/session abstraction sits relative to the
stock single-host browser `Connection` (AGENTS.md rule 1: reuse dsh client
modules and UI slots over documented seams; never fork, patch, or vendor dsh
internals).

Finding M4.1 inventoried the installed rc.6 surfaces (READMEs and emitted `.d.ts`
as version-qualified truth). They separate into four layers:

1. **Boot & composition kernel** — `dsh-client-web` (a composition-free shell
   kernel driven entirely by the host-pushed `window.__DSH_BOOT__` graph, with a
   `BootSeams.loadBundle` transport override), `dsh-client-modules` (the browser
   module table behind the vendored cordis Loader's `internal` seam),
   `dsh-client-ui-slots` (a React-free, cordis-free slot registry — the
   composition contract), `dsh-client-web-react` (the slot renderer), and
   `dsh-client-ui-primitives` (pure React atoms).
2. **Wire** — `dsh-client-connection` mounts `ctx.connection`: a
   generation-scoped single-host carrier (HTTP-up, two downlink WebSockets) whose
   `/api` browser-trust fence is, by its own README, **a reachability policy, not
   authentication**, with `dsh web --host 0.0.0.0` unsupported and the privileged
   plane pinned to loopback.
3. **Client runtime** — `dsh-client-runtime` (`SessionRuntime`/`WorkspaceRuntime`/
   `SlotRegistry`/`ProjectionValueStore`) fans one Host stream into Host-born
   sessions over api-contracts v3.
4. **Feature plugins** — `dsh-client-ui-layout`/`-conversation`/`-sidebar`/
   `-workspace`/`-commands`/`-user-questions`/`-theme`/`-locale` register into
   slots and consume the runtime's standard kit (`useSession`/`useProjection`),
   several with single-host or loopback-privileged assumptions.

ADR-0003 already established the gateway relay and that "no purpose-built UI
speaks the stock node wire remotely." This ADR fixes the composition boundary
that ADR-0003 implied but did not enumerate.

## Decision

The paios shell **reuses the stock composition kernel, replaces the stock wire
and single-host session ownership, and treats the feature plugins as the
presentation target it reaches — adopting each only where the paios runtime
satisfies its standard-kit contract.**

- **Reuse — composition and presentation seams.** `dsh-client-web` +
  `dsh-client-modules` (paios owns the `__DSH_BOOT__` roster and the
  `BootSeams.loadBundle` transport), `dsh-client-ui-slots` +
  `dsh-client-web-react` (the slot system), and `dsh-client-ui-primitives`. These
  carry no host address, session authority, or wire, and are reused over their
  documented seams.
- **Replace — the wire.** `dsh-client-connection` (`ctx.connection`) is
  single-host, loopback-only, and self-described non-authentication. Paios owns a
  multi-node connection/session service in its place and never speaks the stock
  wire remotely. The stock `Connection` remains a single-host detail behind each
  node's own loopback.
- **Replace — session/workspace ownership.** `dsh-client-runtime`'s Host-stream
  fan-out and Host-born `session.create` assume one host and api-contracts v3.
  Paios owns a multi-node runtime with the same *shape* (slot registry wrapper,
  object layer, higher-seq-wins projection store, standard-kit hooks), built as a
  projection consumer of the M3 read models. The stock runtime is the reference
  contract, re-implemented — not imported as the fleet layer.
- **Rebuild for mobile — layout.** `dsh-client-ui-layout` owns the slot topology
  but carries no narrow-viewport acceptance case; the responsive frame is
  paios-owned (M4.3/M4.8).
- **Reference / selective adopt — feature plugins.** The conversation, approval,
  sidebar, workspace, question, theme, and locale plugins depend on the runtime
  standard kit, not the wire. Each is adopted only where the paios runtime
  satisfies its contract and no single-host or loopback-privileged assumption
  (native OS directory chooser, Host settings persistence, Host-born sessions)
  blocks it; otherwise its behavior is the specification for a paios equivalent.

The paios multi-node connection/session runtime sits **exactly where
`ctx.connection` + `SessionRuntime` sit today** — beneath the slot system, above
the transport — but speaks the versioned paios node protocol through the
ADR-0003 gateway relay, resolves the authoritative node per session through
`@paios/routing` (over `@paios/session-directory` + `@paios/node-registry`),
reconnects through `@paios/connection-manager`, and projects activity through
`@paios/projection-store`. It exposes a runtime-shaped standard kit so reused
presentation composes above it.

## Consequences

- Paios reuses stock composition/presentation rather than forking a shell; rule 1
  and rule 9 hold, and every reuse is over a documented seam.
- Paios owns one multi-node runtime and its standard kit — the substance of M4.2.
- The stock wire is never exposed remotely; the browser reaches nodes only through
  the authenticated gateway (rule 6, ADR-0003), and the UI stays a projection
  consumer whose loss does not stop node work (rules 3, 8).
- Mobile acceptance for layout and conversation is explicit paios work, not an
  inherited unproven claim (rule 7).
- Each reused package needs a compatibility check at every pinned dsh upgrade
  (rules 1, 2), because it rides contracts paios now implements or composes.

## Alternatives

### Reuse the stock shell whole (dsh-client-connection + runtime + layout)

Rejected. `ctx.connection` is single-host and unauthenticated by its own README;
reusing it as the fleet transport violates rules 6 and 3 and ADR-0003, and the
runtime's Host-born single-stream sessions cannot represent a multi-node fleet.

### Replace everything, including the slot system and boot kernel

Rejected. The slot core is React-free and cordis-free and the boot kernel makes
zero composition decisions; re-inventing them adds a large surface with no
federation benefit and breaks rule 9 and rule 1's "reuse where they fit."

### Adopt every feature plugin unmodified over a paios `ctx.connection` shim

Deferred/partial. A shim satisfying api-contracts v3 for one host does not make
the plugins multi-node, and several assume loopback-only privileged host calls.
M4.2 decides plugin-by-plugin adoption over the real paios runtime instead of a
single-host emulation.

## Validation

M4.2 must build the paios multi-node runtime and standard kit and demonstrate the
stock slot system, renderer, and atoms composing above it. M4.3 must demonstrate
the responsive conversation (stream/prompt/steer/interrupt/approval) at phone
widths that `dsh-client-ui-layout` never proved. M4.8 must demonstrate the
mobile/accessibility/suspension matrix. Failure of those tests may revise which
feature plugins are adopted, but not the reuse-kernel / replace-wire boundary this
ADR fixes.
