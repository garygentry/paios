// M8.2 real node process (see plans/m8.2-live-enrollment-bounded-turn.md).
//
// One spawned process that stands up the FULL M1.4 dsh runtime (a live Cordis
// Context with the real dsh session store + sqlite persistence + agent loop, the
// model STUBBED by a deterministic adapter) plus @paios/node-core,
// workspace-catalog, and session-lifecycle. At startup it runs a REAL M2.2
// NodeEnrollment ceremony against real generated ed25519 key material, then
// listens on one loopback TLS 1.3 socket and admits a `service.gateway@1` client
// (ADR-0003 relay peer) with the shipped @paios/transport `validateGatewayPeer`
// + `validateHandshake`. Over that authenticated channel it serves app frames:
// create a durable session, drive ONE bounded turn (stubbed model), and serve
// durable replay + live tail via the shipped @paios/session-stream seams. A turn
// may be driven DETACHED so the node advances and durably records the result
// with the client disconnected (rule 3).
//
// It reports bounded JSON NDJSON outcomes on stdout (never a key, cert byte,
// path, prompt/output, or address). It is deliberately NOT a product package:
// M8.2 runs the already-shipped contracts as a real process; it introduces no
// new @paios surface (rule 9).
import { createHash, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  createServer as tlsCreateServer,
  type TLSSocket,
} from 'node:tls'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, {
  LlmAdapter,
  type GenerateOptions,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
// The pinned dsh-ecosystem DeepSeek provider adapter (M8.4). Reused over the
// documented `LlmAdapter` seam (rule 1: not a fork); pinned at the same
// `0.1.1-rc.2` as every dsh seam (rule 2). It resolves its API key per request
// from the environment (`DEEPSEEK_API_KEY` by default), never from argv/stdout.
import * as deepseekAdapter from '@deepseek-ai/dsh-llm-deepseek'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SqliteSessionPersistence from '@deepseek-ai/dsh-session-persistence-sqlite'
import SettingsProvider, { type SettingsNamespace } from '@deepseek-ai/dsh-settings'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import {
  NodeEnrollment,
  parseServiceIdentity,
  type EnrollmentDependencies,
  type LocalKey,
  type LocalKeyOwner,
} from '../../packages/identity/src/index.js'
import {
  CapabilityAuthorizer,
  canonicalGrant,
  type AuditEntry,
  type CapabilityDenyCode,
  type LocalPolicy,
  type NodeGrant,
} from '../../packages/capability/src/index.js'
import { NodeCore } from '../../packages/node-core/src/index.js'
import { PROTOCOL_VERSION, type ProtocolCommand } from '../../packages/protocol/src/index.js'
import {
  DshSessionStreamSource,
  SessionEventStream,
  SessionStreamService,
} from '../../packages/session-stream/src/index.js'
import sessionLifecycle from '../../packages/session-lifecycle/src/index.js'
import {
  TransportError,
  TransportTrustState,
  decodeFrame,
  encodeFrame,
  peerCertificateFingerprint,
  validateGatewayPeer,
  validateHandshake,
  type StatusSignatureVerifier,
  type TransportIdentityContext,
} from '../../packages/transport/src/index.js'
import workspaceCatalog from '../../packages/workspace-catalog/src/index.js'
import { makeSigner, verifierFor, type Signer } from '../m9-harness/ed25519.js'

interface GatewayClaim {
  readonly certificate: {
    readonly transportVersion: 1
    readonly profile: 'service.gateway@1'
    readonly principalId: string
    readonly keyGeneration: number
    readonly issuerKeyId: string
    readonly audience: string
    readonly notBefore: string
    readonly notAfter: string
  }
  readonly handshake: {
    readonly transportVersion: 1
    readonly destinationNodeId: string
    readonly peerServiceId: string
    readonly supportedProtocolVersions: readonly number[]
    readonly nonce: string
  }
}

interface Config {
  readonly nodeId: string
  readonly label: string
  readonly workspaceId: string
  readonly workspacePath: string
  readonly sqlitePath: string
  readonly tls: { readonly keyPath: string; readonly certPath: string; readonly caPath: string }
  readonly now: string
  readonly connectionId: string
  readonly handshakeTimeoutMs: number
  // The enrolled service identity the node holds to validate the gateway peer
  // (its fingerprint is bound to the gateway's live TLS leaf).
  readonly gatewayIdentity: unknown
  readonly trust: {
    readonly signerKeyId: string
    readonly signature: string
    readonly bundle: unknown
    readonly status: unknown
  }
  // Parameters for the live M2.2 node-enrollment identity record.
  readonly enrollment: {
    readonly enrolledAt: string
    readonly credentialExpiresAt: string
    readonly revocationEpoch: number
  }
  // M8.3 (optional): when set, this is a FRESH process re-opening a file-backed DB;
  // on startup it rebuilds node-owned session state from persistence (cold list +
  // inspect + resume) BEFORE any client connects (rule 3). Unset ⇒ M8.2 behavior.
  readonly resumeOnStart?: string
  // M8.4 (optional): when set, the node mounts the pinned dsh-ecosystem DeepSeek
  // provider adapter instead of the deterministic stub, so a bounded turn drives the
  // REAL model over the provider API (real cost/latency/failure). The API key is read
  // from the environment (`apiKeyEnv`, default `DEEPSEEK_API_KEY`) INSIDE this process —
  // never an argv value, never printed. Unset ⇒ the M8.2/M8.3 stubbed-model behavior.
  readonly realProvider?: {
    readonly model: string
    readonly maxTokens: number
    readonly apiKeyEnv?: string
    readonly baseURL?: string
  }
  // M9.3 (optional): when set, the node ENFORCES a signed @paios/capability
  // CallerAssertion on every session command via the shipped CapabilityAuthorizer —
  // the ADR-0004 caller-context validation the node does not perform for M8.1–M9.2.
  // It pins the gateway's assertion-signing public key (base64 SPKI DER) by key id and
  // self-issues a node-signed session grant on create-session (the enabling vehicle).
  // Unset ⇒ the M8/M9.2 peer-only admission (no behavior change).
  readonly callerAuth?: {
    readonly gatewaySignerKeyId: string
    readonly gatewayAssertionPublicKeyB64: string
    // Fixed assertion/grant validity window (anchored to `now`, the M8.4/M9.1 shape).
    readonly grantTtlMs: number
  }
}

// The agent options the session lifecycle drives turns with — the provider route +
// model that select which adapter `ctx.llm.stream` dispatches to.
interface TurnAgentOptions {
  readonly provider: string
  readonly model: string
  readonly maxTokens: number
}

function emit(value: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

// M9.1 (additive, harness-only): a per-process nonce + monotonic counter so the
// node emits bounded, redaction-safe `log-segment` refs (M7.1 `LogSegmentRef`
// shape) as turns accrue — the supervisor folds these into a `planRetention`
// decision over a REAL accrual. The nonce keeps segment ids unique across process
// restarts (a fresh process restarts the counter at 1). Existing M8.1–M8.4
// consumers ignore any `event` they do not match on, so these extra lines are
// inert for them.
const PROCESS_NONCE = randomBytes(4).toString('hex')
let segmentSeq = 0

function emitSegment(nodeId: string, lastSeq: number | null): void {
  segmentSeq += 1
  emit({
    event: 'log-segment',
    segment: {
      schemaVersion: 1,
      segmentId: `seg_${nodeId}_${PROCESS_NONCE}_${segmentSeq}`,
      kind: 'session',
      seq: segmentSeq,
      createdAt: new Date().toISOString(),
      // A coarse size bucket derived from the durable cursor — never a byte size,
      // path, or body (rule 4).
      sizeUnits: Math.max(1, Math.ceil((lastSeq ?? 1) / 8)),
    },
  })
}

// M9.3 (additive): the node's caller-assertion enforcement over the SHIPPED
// @paios/capability CapabilityAuthorizer. The node self-issues a node-signed session
// grant (the enabling vehicle the authorizer requires) and validates the
// gateway-minted CallerAssertion + device revocation on every session command. Unset
// callerAuth ⇒ this is never constructed and M8.1–M9.2 admission is unchanged.
interface CallerAuth {
  readonly grantSigner: Signer
  readonly revoked: Set<string>
  issueGrant(principal: { userId: string; deviceId: string }, sessionId: string): NodeGrant
  authorize(context: TransportIdentityContext, requestId: string, sessionId: string, text: string, envelope: unknown): { ok: true } | { ok: false; code: CapabilityDenyCode }
}

function buildCallerAuth(cfg: Config): CallerAuth | undefined {
  const auth = cfg.callerAuth
  if (!auth) return undefined
  const grantSigner = makeSigner('node_grant_key')
  const revoked = new Set<string>()
  let lastDeny: CapabilityDenyCode | undefined
  const policy: LocalPolicy = {
    statusStaleAt: () => false,
    isPrincipalRevoked: principal => revoked.has(principal.deviceId),
    isGrantRevoked: () => false,
    isOperationEnabled: () => true,
  }
  const authorizer = new CapabilityAuthorizer({
    nodeId: cfg.nodeId,
    now: () => cfg.now,
    verifyAssertion: verifierFor({ [auth.gatewaySignerKeyId]: auth.gatewayAssertionPublicKeyB64 }),
    verifyGrant: verifierFor({ [grantSigner.keyId]: grantSigner.publicKeyB64 }),
    policy,
    approvals: { operationFor: () => undefined },
    // Non-consequential session commands never consult approval freshness; a value is
    // required by the interface (the prompt path in requiredAuthority is `workspace`).
    freshness: { status: () => 'absent' },
    audit: { record: (entry: Readonly<AuditEntry>) => { if (entry.decision === 'deny') lastDeny = entry.code as CapabilityDenyCode } },
  })
  const admit = authorizer.admission()
  return {
    grantSigner,
    revoked,
    issueGrant(principal, sessionId) {
      const issuedAt = cfg.now
      const expiresAt = new Date(Date.parse(cfg.now) + auth.grantTtlMs).toISOString()
      const unsigned = {
        grantVersion: 1 as const,
        grantId: `grant_${sessionId}`,
        nodeId: cfg.nodeId,
        principal,
        scope: { sessionId },
        operations: ['session.prompt', 'session.steer', 'session.interrupt', 'approval.respond'],
        resourceSelectors: ['*'],
        tier: 'workspace' as const,
        requiredApprovalLevel: 'workspace' as const,
        issuedAt,
        expiresAt,
        maxUses: 1024,
        signerKeyId: grantSigner.keyId,
        signature: 'placeholder_grant_signature',
      } satisfies NodeGrant
      return { ...unsigned, signature: grantSigner.sign(canonicalGrant(unsigned)) }
    },
    authorize(context, requestId, sessionId, text, envelope) {
      lastDeny = undefined
      const command: ProtocolCommand = {
        protocolVersion: PROTOCOL_VERSION, requestId, nodeId: cfg.nodeId, sessionId,
        type: 'session.prompt', payload: { text },
      }
      const ok = admit(context, command, envelope)
      return ok ? { ok: true } : { ok: false, code: lastDeny ?? 'policy-denied' }
    },
  }
}

function buildTrust(cfg: Config): TransportTrustState {
  const verifier: StatusSignatureVerifier = {
    verify: (keyId, _value, signature) =>
      keyId === cfg.trust.signerKeyId && signature === cfg.trust.signature,
  }
  const trust = new TransportTrustState(verifier)
  trust.acceptTrustBundle(cfg.trust.bundle)
  trust.acceptRevocationStatus(cfg.trust.status, cfg.now)
  return trust
}

// ---- Live M2.2 enrollment over real ed25519 key material (rule 4: the private
// key never leaves this process; only the public fingerprint is reported). ----

function realKeyOwner(): LocalKeyOwner<KeyObject> {
  const live = new Set<KeyObject>()
  return {
    generate: () => {
      const { privateKey, publicKey } = generateKeyPairSync('ed25519')
      live.add(privateKey)
      const der = publicKey.export({ type: 'spki', format: 'der' })
      return { handle: privateKey, publicKey: new Uint8Array(der) } as LocalKey<KeyObject>
    },
    provePossession: handle => live.has(handle),
    destroy: handle => { live.delete(handle) },
  }
}

function runLiveEnrollment(cfg: Config): { nodeId: string; fingerprint: string; keyGeneration: number } {
  const dependencies: EnrollmentDependencies<KeyObject> = {
    now: () => cfg.now,
    generatePairingProof: () => randomBytes(24).toString('base64url'),
    digestPairingProof: proof => createHash('sha256').update(proof).digest('hex'),
    verifyPairingProof: (proof, digest) =>
      createHash('sha256').update(proof).digest('hex') === digest,
    fingerprintPublicKey: publicKey =>
      `sha256:${createHash('sha256').update(publicKey).digest('hex')}`,
    keys: realKeyOwner(),
  }
  const enrollment = new NodeEnrollment(dependencies)
  const offer = enrollment.startEnrollment(5 * 60 * 1000)
  const identity = enrollment.completeEnrollment({
    pairingProof: offer.pairingProof,
    confirmedFingerprint: offer.fingerprint,
    authenticatedConfirmation: true,
    identity: {
      identityVersion: 1,
      kind: 'node',
      nodeId: cfg.nodeId,
      fingerprint: offer.fingerprint,
      keyGeneration: 1,
      enrolledAt: cfg.enrollment.enrolledAt,
      credentialExpiresAt: cfg.enrollment.credentialExpiresAt,
      lifecycle: 'active',
      revocationEpoch: cfg.enrollment.revocationEpoch,
    },
  })
  return {
    nodeId: identity.nodeId,
    fingerprint: identity.fingerprint,
    keyGeneration: identity.keyGeneration,
  }
}

// ---- Stubbed model + read-only settings (the M1.4 concrete-loop composition) ----

class DeterministicAdapter extends LlmAdapter {
  override async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'stubbed reply' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'stubbed reply' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

class MemorySettings extends SettingsProvider {
  readonly writable = false
  protected override async load(): Promise<Record<string, unknown>> { return {} }
  protected override async persist(
    _ns: SettingsNamespace,
    _section: Record<string, unknown>,
  ): Promise<void> {
    throw new Error('test settings are read-only')
  }
}

function liveNodeValue(core: NodeCore): Record<string, unknown> {
  const metadata = core.metadata
  const health = core.health
  return {
    protocolVersion: PROTOCOL_VERSION,
    nodeId: metadata.nodeId,
    label: metadata.label,
    lifecycle: metadata.lifecycle,
    health: health.state,
    observedAt: health.observedAt,
    supportedProtocolVersions: [PROTOCOL_VERSION],
    capabilities: [],
    healthIssues: [],
  }
}

// Minimal length-prefixed frame channel over one authenticated TLS socket.
class FrameChannel {
  private buffer = Buffer.alloc(0)
  private readonly queue: unknown[] = []
  private waiter?: (value: unknown) => void
  private rejecter?: (error: Error) => void
  private closed?: Error

  constructor(private readonly socket: TLSSocket) {
    socket.on('data', chunk => this.absorb(chunk as Buffer))
    socket.on('error', () => this.fail(new TransportError('connection-closed')))
    socket.on('close', () => this.fail(new TransportError('connection-closed')))
  }

  private fail(error: Error): void {
    this.closed ??= error
    if (this.rejecter) {
      const reject = this.rejecter
      this.rejecter = undefined
      this.waiter = undefined
      reject(error)
    }
  }

  private absorb(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk])
    while (this.buffer.byteLength >= 4) {
      const length = this.buffer.readUInt32BE(0)
      if (this.buffer.byteLength < 4 + length) break
      const frame = this.buffer.subarray(0, 4 + length)
      this.buffer = this.buffer.subarray(4 + length)
      const value = decodeFrame(new Uint8Array(frame))
      if (this.waiter) {
        const resolve = this.waiter
        this.waiter = undefined
        this.rejecter = undefined
        resolve(value)
      } else {
        this.queue.push(value)
      }
    }
  }

  send(value: unknown): void {
    this.socket.write(encodeFrame(value))
  }

  receive(): Promise<unknown> {
    const pending = this.queue.shift()
    if (pending !== undefined) return Promise.resolve(pending)
    if (this.closed) return Promise.reject(this.closed)
    return new Promise((resolve, reject) => {
      this.waiter = resolve
      this.rejecter = reject
    })
  }
}

interface Runtime {
  readonly ctx: Context
  readonly core: NodeCore
  readonly streamService: SessionStreamService
}

// M8.2/M8.3: the deterministic stub — one text block + a `stop` finish, no external
// call. Registered on the `paios-fake` route.
function mountStubProvider(ctx: Context): TurnAgentOptions {
  ctx.llm.registerAdapter(['paios-fake'], new DeterministicAdapter())
  return { provider: 'paios-fake', model: 'deterministic', maxTokens: 64 }
}

// M8.4: mount the pinned dsh-ecosystem DeepSeek adapter over the `deepseek-official`
// route. Passed as a bare `{ name, inject, apply }` plugin object; the adapter reads
// its key per request from the environment (rule 4). `maxRetries: 0` + not mounting
// `dsh-llm-retry` keeps a provider failure fast and bounded (no backoff storm).
async function mountRealProvider(ctx: Context, rp: NonNullable<Config['realProvider']>): Promise<TurnAgentOptions> {
  await ctx.plugin(
    { name: deepseekAdapter.name, inject: deepseekAdapter.inject, apply: deepseekAdapter.apply },
    {
      ...(rp.apiKeyEnv ? { apiKeyEnv: rp.apiKeyEnv } : {}),
      ...(rp.baseURL ? { baseURL: rp.baseURL } : {}),
      maxTokens: rp.maxTokens,
      retryPolicy: { mode: 'normal', maxRetries: 0 },
    },
  )
  return { provider: 'deepseek-official', model: rp.model, maxTokens: rp.maxTokens }
}

async function mountRuntime(cfg: Config): Promise<Runtime> {
  const ctx = new Context()
  await ctx.plugin(NodeCore, { nodeId: cfg.nodeId, label: cfg.label })
  await ctx.plugin(workspaceCatalog, {
    workspaces: [{
      id: cfg.workspaceId,
      label: 'M8.2 workspace',
      path: cfg.workspacePath,
      profile: { id: 'coding', version: 1 },
    }],
  })
  await ctx.plugin(SessionStore)
  await ctx.plugin(SqliteSessionPersistence, { path: cfg.sqlitePath })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(MemorySettings)
  // M8.4: the MODEL SEAM is the only thing that changes between the stubbed and real
  // runs — everything above and below is byte-identical, so a green real-provider turn
  // proves the offline/stubbed contracts run unchanged against a real model.
  const agentOptions = cfg.realProvider
    ? await mountRealProvider(ctx, cfg.realProvider)
    : mountStubProvider(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(sessionLifecycle, { agentOptions })
  const core = ctx.nodeCore
  const source = new DshSessionStreamSource(ctx, cfg.nodeId)
  // Deny-by-default admission (rule 5): only a `service.gateway@1` context for
  // exactly this node is admitted; the transport check inside `open` enforces the
  // peer kind/profile/destination independently.
  const streamService = new SessionStreamService(cfg.nodeId, source, context =>
    context.peerProfile === 'service.gateway@1' && context.destinationNodeId === cfg.nodeId)
  return { ctx, core, streamService }
}

// The durable cursor read straight from persistence (the DB file for M8.3), so a
// FRESH process reports the seq rebuilt from node-owned data, not in-memory state.
async function persistedLastSeq(ctx: Context, sessionId: string): Promise<number | null> {
  const read = await ctx.sessionPersistence.readFrom(SessionId(sessionId), 0)
  const last = read.events.at(-1) as { seq?: unknown } | undefined
  return typeof last?.seq === 'number' ? last.seq : null
}

// M8.3: rebuild node-owned session state from persistence on a fresh process, with
// no client/control plane attached (rule 3, rule 8). Cold-list (discoverable from
// the DB file) → inspect (activation `cold`) → resume (activation `live`), emitting
// bounded outcomes (ids, activation, seqs only).
async function rebuildFromPersistence(ctx: Context, sessionId: string): Promise<void> {
  const listed = await ctx.sessionLifecycle.list()
  emit({
    event: 'cold-list',
    sessions: listed.map(s => ({
      sessionId: s.sessionId,
      activation: s.activation,
      workspaceId: s.workspaceId,
      workspace: s.workspace,
    })),
  })
  // `inspect` fails closed (`unknown-session`) on a fresh/empty DB — proving the
  // discoverability above is genuinely from persisted state, not ambient.
  const inspected = await ctx.sessionLifecycle.inspect(sessionId)
  emit({
    event: 'cold-inspect',
    sessionId: inspected.sessionId,
    activation: inspected.activation,
    workspace: inspected.workspace,
  })
  // The crash-durable cursor: the last seq the PRIOR (now-dead) process committed
  // to the DB file, read back before any resume touches it (the survived-the-crash
  // proof).
  emit({ event: 'cold-cursor', sessionId, lastSeq: await persistedLastSeq(ctx, sessionId) })
  const resumed = await ctx.sessionLifecycle.resume(sessionId)
  // Post-resume the durable end may advance by one unprojected `session/end-seed`
  // record dsh appends to make the rehydrated session live+appendable (the M1.4
  // analogue of the `todo/write` create-seed at seq 0); it advances coverage but is
  // not an M2.4 wire event.
  emit({
    event: 'resumed',
    sessionId: resumed.sessionId,
    activation: resumed.activation,
    lastSeq: await persistedLastSeq(ctx, sessionId),
  })
}

interface TurnOutcome {
  readonly lastSeq: number | null
  readonly status: 'ok' | 'error'
  // A provider-neutral CLOSED code only (e.g. `AUTH`, `MISSING_CREDENTIAL`), NEVER the
  // provider's error message/body/headers/request-id (rules 4, 12).
  readonly code?: string
  readonly latencyMs: number
}

// Drive ONE bounded turn through the real agent loop. With the stub the model is
// deterministic; with the real provider (M8.4) the model call leaves the process to the
// provider API and returns. A failed model call is durably recorded as an ERROR turn
// (whenIdle resolves; `turn/end.reason.kind === 'error'`) — observed against real I/O —
// so this reports a bounded outcome, extracting ONLY the provider-neutral code.
async function driveTurn(ctx: Context, sessionId: string, text: string): Promise<TurnOutcome> {
  const agent = ctx.agents.get(SessionId(sessionId))
  if (!agent) throw new Error('session not live')
  const started = Date.now()
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await agent.whenIdle()
  await ctx.sessions.flush(agent.session)
  const latencyMs = Date.now() - started
  const events = agent.session.events as ReadonlyArray<{ seq: number; type?: string; data?: unknown }>
  const lastSeq = events.length > 0 ? events[events.length - 1]!.seq : null
  const turnEnd = [...events].reverse().find(event => event.type === 'turn/end')
  const reason = (turnEnd?.data as { reason?: { kind?: string; error?: { code?: unknown } } } | undefined)?.reason
  if (reason?.kind === 'error') {
    return { lastSeq, status: 'error', code: typeof reason.error?.code === 'string' ? reason.error.code : 'unknown', latencyMs }
  }
  return { lastSeq, status: 'ok', latencyMs }
}

const IDLE = Symbol('idle')

// One authenticated gateway connection. Each connection re-authenticates; the
// node runtime persists across connections (so a reconnect resumes node-owned
// state, rule 3).
async function handleConnection(
  socket: TLSSocket,
  cfg: Config,
  runtime: Runtime,
  trust: TransportTrustState,
  auth: CallerAuth | undefined,
): Promise<void> {
  socket.setTimeout(cfg.handshakeTimeoutMs, () => socket.destroy())
  const channel = new FrameChannel(socket)
  let stream: SessionEventStream | undefined
  let pendingNext: Promise<Uint8Array | undefined> | null = null
  const closeStream = async () => {
    const current = stream
    stream = undefined
    pendingNext = null
    if (current) await current.dispose()
  }
  try {
    if (!socket.authorized) throw new TransportError('unauthenticated')
    const hello = (await channel.receive()) as { kind: string; claim: GatewayClaim }
    if (hello.kind !== 'hello') throw new TransportError('invalid-value')
    const fingerprint = peerCertificateFingerprint(socket)
    const context: TransportIdentityContext = validateGatewayPeer({
      certificate: { ...hello.claim.certificate, fingerprint },
      identity: parseServiceIdentity(cfg.gatewayIdentity),
      destinationNodeId: cfg.nodeId,
      connectionId: cfg.connectionId,
      now: cfg.now,
      trust,
    })
    validateHandshake(hello.claim.handshake, context)
    socket.setTimeout(0)
    channel.send({ kind: 'welcome', node: liveNodeValue(runtime.core) })
    emit({ event: 'gateway-authenticated', peerId: context.peerId, protocolVersion: PROTOCOL_VERSION })

    for (;;) {
      const request = (await channel.receive()) as Record<string, unknown>
      const kind = request.kind
      if (kind === 'create-session') {
        try {
          const summary = await runtime.ctx.sessionLifecycle.create({
            sessionId: request.sessionId as string,
            workspaceId: request.workspaceId as string,
          })
          // M9.3: the NODE issues the session grant (ADR-0004 — the gateway relays it
          // but cannot forge it). It is node-signed for exactly this principal+session.
          const grant = auth && request.principal
            ? auth.issueGrant(request.principal as { userId: string; deviceId: string }, request.sessionId as string)
            : undefined
          channel.send({ kind: 'session', summary, ...(grant ? { grant } : {}) })
        } catch (error) {
          channel.send({ kind: 'error', code: failureCode(error) })
        }
      } else if (kind === 'issue-grant') {
        // M9.3: the node issues a session grant on demand for the authenticated principal
        // (the gateway relays it across reconnects; it cannot forge it — ADR-0004).
        if (auth && request.principal) {
          channel.send({ kind: 'grant', grant: auth.issueGrant(request.principal as { userId: string; deviceId: string }, request.sessionId as string) })
        } else channel.send({ kind: 'error', code: 'invalid-value' })
      } else if (kind === 'revoke-principal') {
        // M9.3: the control plane distributes a device revocation to the node (rule 4 —
        // the node enforces revocation LOCALLY, independent of the gateway's own guard).
        if (auth && typeof request.deviceId === 'string') { auth.revoked.add(request.deviceId); channel.send({ kind: 'revoked' }) }
        else channel.send({ kind: 'error', code: 'invalid-value' })
      } else if (kind === 'prompt') {
        const sessionId = request.sessionId as string
        const text = request.text as string
        // M9.3: enforce the signed CallerAssertion + device revocation before any work.
        if (auth) {
          const decision = auth.authorize(context, request.requestId as string, sessionId, text, request.auth)
          if (!decision.ok) { channel.send({ kind: 'error', code: decision.code }); continue }
        }
        if (request.detach === true) {
          // Accept, then drive to completion in the background so the node keeps
          // working after the client disconnects (rule 3).
          channel.send({ kind: 'accepted' })
          void driveTurn(runtime.ctx, sessionId, text)
            .then(outcome => {
              emitSegment(cfg.nodeId, outcome.lastSeq)
              emit({ event: 'turn-complete', sessionId, lastSeq: outcome.lastSeq, status: outcome.status, code: outcome.code, detached: true })
            })
            .catch(error => emit({ event: 'turn-failed', code: failureCode(error) }))
        } else {
          try {
            const outcome = await driveTurn(runtime.ctx, sessionId, text)
            emitSegment(cfg.nodeId, outcome.lastSeq)
            channel.send({ kind: 'turn-done', lastSeq: outcome.lastSeq, status: outcome.status, code: outcome.code, latencyMs: outcome.latencyMs })
          } catch (error) {
            channel.send({ kind: 'error', code: failureCode(error) })
          }
        }
      } else if (kind === 'stream-open') {
        try {
          await closeStream()
          stream = await runtime.streamService.open(
            {
              protocolVersion: PROTOCOL_VERSION,
              streamVersion: 1,
              nodeId: cfg.nodeId,
              sessionId: request.sessionId as string,
              afterSeq: (request.afterSeq ?? null) as number | null,
            },
            context,
          )
          channel.send({ kind: 'stream-opened' })
        } catch (error) {
          channel.send({ kind: 'stream-error', code: streamFailureCode(error) })
        }
      } else if (kind === 'stream-next') {
        if (!stream) { channel.send({ kind: 'stream-error', code: 'invalid-request' }); continue }
        if (!pendingNext) pendingNext = stream.next()
        // Bound the wait so a caught-up live stream (no pending record) reports
        // idle instead of blocking the connection; the same pull is retried.
        const raced = await Promise.race([
          pendingNext.then(value => ({ value })),
          new Promise<typeof IDLE>(resolve => setTimeout(() => resolve(IDLE), 750)),
        ])
        if (raced === IDLE) { channel.send({ kind: 'stream-idle' }); continue }
        pendingNext = null
        const frame = raced.value
        if (frame === undefined) channel.send({ kind: 'stream-end' })
        else channel.send({ kind: 'stream-frame', b64: Buffer.from(frame).toString('base64') })
      } else if (kind === 'stream-dispose') {
        await closeStream()
        channel.send({ kind: 'stream-disposed' })
      } else if (kind === 'goodbye') {
        break
      } else {
        channel.send({ kind: 'error', code: 'invalid-value' })
      }
    }
  } catch (error) {
    // A dropped socket during a detached turn is expected (rule 3); report only a
    // bounded code and let the runtime continue.
    emit({ event: 'connection-closed', code: failureCode(error) })
  } finally {
    await closeStream()
    if (!socket.destroyed) socket.destroy()
  }
}

function failureCode(error: unknown): string {
  if (error instanceof TransportError) return error.code
  const code = (error as { code?: unknown })?.code
  return typeof code === 'string' ? code : 'invalid-value'
}

function streamFailureCode(error: unknown): string {
  const code = (error as { code?: unknown })?.code
  return typeof code === 'string' ? code : 'invalid-request'
}

async function main(): Promise<void> {
  const cfg = JSON.parse(process.argv[2] ?? '{}') as Config
  const runtime = await mountRuntime(cfg)
  emit({ event: 'runtime-ready', nodeId: runtime.core.metadata.nodeId, dshVersion: runtime.core.metadata.runtime.dshVersion })
  const enrolled = runLiveEnrollment(cfg)
  emit({ event: 'enrolled', ...enrolled })

  // M8.3: a fresh process re-opening a file-backed DB rebuilds its node-owned
  // session state from persistence autonomously, before listening (rule 3).
  if (cfg.resumeOnStart) {
    try {
      await rebuildFromPersistence(runtime.ctx, cfg.resumeOnStart)
    } catch (error) {
      emit({ event: 'resume-failed', code: failureCode(error) })
    }
  }

  const trust = buildTrust(cfg)
  const auth = buildCallerAuth(cfg)

  const server = tlsCreateServer(
    {
      key: readFileSync(cfg.tls.keyPath),
      cert: readFileSync(cfg.tls.certPath),
      ca: readFileSync(cfg.tls.caPath),
      minVersion: 'TLSv1.3',
      maxVersion: 'TLSv1.3',
      requestCert: true,
      rejectUnauthorized: true,
      handshakeTimeout: cfg.handshakeTimeoutMs,
    },
    socket => { void handleConnection(socket, cfg, runtime, trust, auth) },
  )
  server.on('tlsClientError', () => emit({ event: 'tls-refused', code: 'unauthenticated' }))

  const bound = await new Promise<boolean>(resolve => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      emit({ event: error.code === 'EPERM' || error.code === 'EACCES' ? 'listen-denied' : 'fatal', code: error.code ?? 'unknown' })
      resolve(false)
    })
    server.listen(0, '127.0.0.1', () => resolve(true))
  })
  if (!bound) { await runtime.ctx.fiber.dispose(); return }
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('listener unavailable')
  emit({ event: 'listening', port: address.port })
  // M9.1 (additive): the node's own live node-core health snapshot (the M1.2
  // `NodeHealthSnapshot` shape) so a supervisor can `projectServiceHealth` over
  // the running process — a read model, never a wire endpoint (rule 6).
  emit({ event: 'health', node: runtime.core.health })

  // M9.1 (additive): a GRACEFUL SIGTERM shutdown — the drain/stop edge distinct
  // from a SIGKILL crash. Signal `draining` before quiescing, then close the
  // listener + dispose the runtime and signal `stopped` so the supervisor can
  // drive the M7.1 `drain → stop` transitions and confirm a clean exit(0).
  await new Promise<void>(resolve => {
    process.once('SIGTERM', () => {
      emit({ event: 'draining' })
      server.close(() => {
        void runtime.ctx.fiber.dispose().finally(() => {
          emit({ event: 'stopped' })
          resolve()
        })
      })
    })
  })
}

void main().catch(error => {
  emit({ event: 'fatal', message: error instanceof Error ? error.message : 'unknown' })
  process.exit(1)
})
