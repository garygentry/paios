// The implementation-under-test (IUT) seam.
//
// This file intentionally imports nothing. Every type here is plain wire JSON
// (`unknown`) or a small kit-owned interface, so the conformance kit is runnable
// against *any* implementation of the paios node protocol — not only the
// `@paios/*` packages. An external node is certified by implementing
// `NodeProtocolAdapter`; it never has to adopt our transport context type, our
// capability signing scheme, or our zod schemas.

/**
 * A structural view of the M2.3 authenticated-transport identity that the node
 * has already established for a peer. Re-declared here (rather than imported
 * from `@paios/transport`) so this seam file is self-describing.
 */
export interface KitTransportContext {
  readonly transportVersion: number
  readonly peerKind: 'node' | 'service'
  readonly peerProfile: string
  readonly peerId: string
  readonly peerKeyGeneration: number
  readonly destinationNodeId: string
  readonly trustBundleGeneration: number
  readonly revocationEpoch: number
  readonly certificateExpiresAt: string
  readonly connectionId: string
}

/**
 * Transport-context variants the kit drives. `'valid'` must be accepted by the
 * node; every other variant must be one the node rejects as `unauthenticated`.
 */
export const TRANSPORT_VARIANTS = [
  'valid',
  'wrong-audience',
  'wrong-profile',
  'wrong-peer-kind',
  'unsupported-version',
] as const
export type TransportVariant = typeof TRANSPORT_VARIANTS[number]

/**
 * The ways the kit asks an adapter to break an authorization envelope. `'none'`
 * must be accepted by the node; every defect must be denied (collapsing to a
 * single `forbidden` wire value, with no per-reason oracle). The kit does not
 * know or care how the implementation signs — only that a valid credential is
 * honored and every broken one is refused.
 */
export const AUTHORIZATION_DEFECTS = [
  'none',
  'missing',
  'assertion-forged',
  'assertion-expired',
  'assertion-wrong-audience',
  'assertion-wrong-request',
  'grant-forged',
  'grant-wrong-scope',
  'grant-insufficient-operation',
  'grant-resource-mismatch',
  'grant-revoked',
  'principal-revoked',
] as const
export type AuthorizationDefect = typeof AUTHORIZATION_DEFECTS[number]

/** A single already-authenticated command interaction. */
export interface KitCommandInvocation {
  readonly context: KitTransportContext
  /** Wire JSON command; may be intentionally malformed for schema checks. */
  readonly command: unknown
  /** Wire JSON authorization envelope, when the kit supplies one. */
  readonly authorization?: unknown
}

/** The node's wire outcome value (a receipt or a closed value), as opaque JSON. */
export type KitOutcome = unknown

/** A declared replay range the adapter should reproduce as durable history. */
export interface KitReplayRange {
  /** First retained source seq, or `null` for empty history. */
  readonly firstSeq: number | null
  /** Last retained source seq, or `null` for empty history. */
  readonly lastSeq: number | null
}

/** One durable event-stream interaction. */
export interface KitStreamInvocation {
  readonly context: KitTransportContext
  /** Wire JSON stream request (carries the resume cursor `afterSeq`). */
  readonly request: unknown
  /** History the adapter must reproduce as replay, when the scenario declares it. */
  readonly replayRange?: KitReplayRange
  /** Protocol events (wire JSON) the adapter must deliver as live frames. */
  readonly liveScript?: readonly unknown[]
}

/** A pull-based reader over the node's wire stream frames. */
export interface KitStreamReader {
  /** The next wire frame (a batch or a closed value), or `undefined` at end. */
  next(): Promise<unknown | undefined>
  dispose(): void | Promise<void>
}

/** Outcome of an optional freshness mint. */
export type KitMintResult =
  | { readonly context: KitTransportContext }
  | { readonly rejected: true }

/** The kinds `validate` may be asked about (mirrors `@paios/protocol` parsers). */
export type KitDescriptorKind =
  | 'node' | 'workspace' | 'session' | 'command' | 'event' | 'error'

export type KitValidationVerdict = 'valid' | 'invalid-value' | 'unsupported-version'

/**
 * The single interface an implementation-under-test exposes to the kit.
 * Only `nodeId`, `transportContext`, `authorize`, `submit`, and `openStream`
 * are mandatory; the rest are optional and reported `skipped` when absent.
 */
export interface NodeProtocolAdapter {
  readonly nodeId: string

  /** A transport context of the given variant (see `TransportVariant`). */
  transportContext(variant: TransportVariant): KitTransportContext

  /**
   * A wire authorization envelope for `command` with the given defect, in the
   * implementation's own credential scheme. Returns `undefined` for `'missing'`.
   */
  authorize(
    command: unknown,
    defect: AuthorizationDefect,
  ): unknown | undefined | Promise<unknown | undefined>

  /** Submit one command; resolve with the node's wire outcome value. */
  submit(invocation: KitCommandInvocation): Promise<KitOutcome>

  /** Open a durable event stream; resolve with a reader over wire frames. */
  openStream(invocation: KitStreamInvocation): Promise<KitStreamReader>

  /**
   * Optional. Exercise credential *freshness*: a conforming implementation
   * returns `{ rejected: true }` for `'expired'`/`'stale'`. Absent ⇒ the kit
   * reports the freshness sub-check `skipped`.
   */
  mintTransportContext?(input: {
    readonly variant: 'valid' | 'expired' | 'stale'
    readonly now: string
  }): KitMintResult | Promise<KitMintResult>

  /**
   * Optional. Pure M2.1 schema check for standalone descriptors not reachable
   * through submit/openStream. Absent ⇒ reported `skipped`.
   */
  validate?(kind: KitDescriptorKind, value: unknown): KitValidationVerdict

  dispose?(): void | Promise<void>
}
