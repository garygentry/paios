import { UI_RUNTIME_VERSION } from './caller.js'

/**
 * M4.6 — installable web app. Three app-shell-level shared services: the
 * installability **manifest** (+ icon set), the fail-closed **caching policy**, and
 * the **lifecycle** view-model. All pure, deterministic, and free of any node
 * address, credential, or authority — the installed shell caches only its own static
 * surface and always re-derives node-owned read models (rules 3, 6, 8).
 *
 * These are contracts, not a runtime: the real service worker / browser install
 * prompt is a later shell-assembly concern that *consumes* them. No wire, socket,
 * timer, or DOM is added here.
 */

// ── Manifest + icons ────────────────────────────────────────────────────────

/** One manifest icon. `src` is a relative shell path — never an absolute host. */
export interface WebAppIcon {
  readonly src: string
  readonly sizes: string
  readonly type: string
  readonly purpose: 'any' | 'maskable'
}

/**
 * The installability contract for the paios shell. Every field is static shell
 * metadata or a relative path — no session id, node id, endpoint, or credential, so
 * the manifest carries no authority and widens no transport boundary (rules 6, 8).
 * The icon set is the contract; the binaries are a later build asset.
 */
export interface WebAppManifest {
  readonly name: string
  readonly short_name: string
  readonly id: string
  readonly start_url: string
  readonly scope: string
  readonly display: 'standalone'
  readonly orientation: 'any'
  readonly theme_color: string
  readonly background_color: string
  readonly icons: readonly WebAppIcon[]
}

const ICONS: readonly WebAppIcon[] = Object.freeze([
  Object.freeze({ src: 'icons/paios-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' as const }),
  Object.freeze({ src: 'icons/paios-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' as const }),
  Object.freeze({ src: 'icons/paios-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' as const }),
  Object.freeze({ src: 'icons/paios-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' as const }),
]) as readonly WebAppIcon[]

/**
 * The static installability manifest for the paios shell. Pure and deterministic;
 * the returned value is deeply frozen and stable across calls. `start_url`/`scope`/
 * `id` are relative to the shell's own origin — the manifest names no node and holds
 * no authority. Only `name`/`short_name` are overridable, for a re-branded shell.
 */
export function appManifest(options?: { readonly name?: string; readonly shortName?: string }): WebAppManifest {
  return Object.freeze({
    name: options?.name ?? 'Paios',
    short_name: options?.shortName ?? 'Paios',
    id: '/',
    start_url: '.',
    scope: '/',
    display: 'standalone' as const,
    orientation: 'any' as const,
    theme_color: '#0b0b0f',
    background_color: '#0b0b0f',
    icons: ICONS,
  })
}

// ── Safe caching policy ──────────────────────────────────────────────────────

/**
 * The role a resource plays for the installed shell. The static shell/bundle is safe
 * to cache; every node-owned resource is either always re-derived (`projection`) or
 * never stored (`session-log`/`node-authority`/`credential`).
 */
export type ResourceRole =
  | 'app-shell'
  | 'static-asset'
  | 'projection'
  | 'session-log'
  | 'node-authority'
  | 'credential'

/**
 * What the installed shell may do with a resource:
 * - `cache-shell`: the static shell/bundle — cache it for offline app boot (ADR-0005).
 * - `network-only`: a node-owned read model — always fetch fresh and re-derive; never
 *   serve stale from cache, never persist it as truth (rule 8).
 * - `never-store`: node authority, a canonical session log, or a credential — never
 *   cache or persist (rules 3, 6, 8; docs/security.md).
 */
export type CacheDirective = 'cache-shell' | 'network-only' | 'never-store'

/**
 * The fail-closed caching decision for a known resource role. **Only** the explicit
 * `app-shell`/`static-asset` allowlist yields `cache-shell`; every node-owned role
 * maps to `network-only` or `never-store`, so no node-owned resource is ever cached.
 */
export function cachePolicyFor(role: ResourceRole): CacheDirective {
  switch (role) {
    case 'app-shell':
    case 'static-asset':
      return 'cache-shell'
    case 'projection':
      return 'network-only'
    case 'session-log':
    case 'node-authority':
    case 'credential':
      return 'never-store'
  }
}

const KNOWN_ROLES: ReadonlySet<string> = new Set<ResourceRole>([
  'app-shell', 'static-asset', 'projection', 'session-log', 'node-authority', 'credential',
])

/**
 * The caching decision for an untrusted input. Fail-closed: anything that is not a
 * recognized `ResourceRole` string is `never-store` — an unclassifiable resource is
 * never cached and never persisted, so a caching decision can never leak into caching
 * node authority by omission.
 */
export function cachePolicyForResource(input: unknown): CacheDirective {
  if (typeof input === 'string' && KNOWN_ROLES.has(input)) {
    return cachePolicyFor(input as ResourceRole)
  }
  return 'never-store'
}

// ── Lifecycle (install / suspension / reconnect) ─────────────────────────────

/** Whether the shell runs in the browser tab or as an installed app. */
export type InstallState = 'browser' | 'installed'

/** Foreground visibility. `hidden` ⇒ the app is backgrounded/suspended. */
export type AppVisibility = 'visible' | 'hidden'

/** The one derived app-shell lifecycle phase. */
export type AppLifecyclePhase = 'active' | 'suspended' | 'resuming' | 'reconnecting'

export interface AppLifecycleInput {
  readonly install: InstallState
  readonly visibility: AppVisibility
  /** The owning node's connection freshness (reused from the conversation view). */
  readonly connectionFresh: boolean
  /** Whether the resume cursor has caught up to the node's latest event. */
  readonly caughtUp: boolean
  /** The M2.4 reconnect cursor from the conversation view; `null` if none applied. */
  readonly resumeFromSeq: number | null
}

/**
 * The app-shell lifecycle as a bounded view-model. `mustRederive` is the security
 * property a suspended/reconnecting installed shell needs: on any non-`active` phase
 * the shell re-derives node-owned projections from `resumeFromSeq` (rules 3, 8) and
 * never renders a cached projection as truth. Every field is an enum or a cursor —
 * no authority, body, or credential.
 */
export interface AppLifecycle {
  readonly uiRuntimeVersion: 1
  readonly install: InstallState
  readonly phase: AppLifecyclePhase
  readonly resumeFromSeq: number | null
  readonly mustRederive: boolean
}

/**
 * Project the app-shell lifecycle. Pure and total:
 * - `hidden` ⇒ `suspended` (backgrounded);
 * - `visible` + not fresh ⇒ `reconnecting`;
 * - `visible` + fresh + not caught up ⇒ `resuming`;
 * - `visible` + fresh + caught up ⇒ `active`.
 *
 * `mustRederive` is true for every non-`active` phase — a resumed or reconnected
 * shell re-derives from the node cursor rather than trusting cache (rule 7 suspension/
 * reconnect; rules 3, 8 rebuildable). `resumeFromSeq` is carried through unchanged.
 */
export function projectAppLifecycle(input: AppLifecycleInput): AppLifecycle {
  const phase: AppLifecyclePhase = input.visibility === 'hidden'
    ? 'suspended'
    : !input.connectionFresh
      ? 'reconnecting'
      : !input.caughtUp
        ? 'resuming'
        : 'active'
  return Object.freeze({
    uiRuntimeVersion: UI_RUNTIME_VERSION,
    install: input.install,
    phase,
    resumeFromSeq: input.resumeFromSeq,
    mustRederive: phase !== 'active',
  })
}
