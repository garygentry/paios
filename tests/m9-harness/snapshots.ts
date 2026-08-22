// M9.2 — node-owned M3 source snapshots the relay and each client fold into their
// own rebuildable projections (a NodeRegistry + SessionDirectory). These carry only
// routing data (node identity/endpoint; session -> owning node + lifecycle) — never a
// log, key, or body (rule 8). Shared so the relay and every client fold identical
// shapes (the M4.4 byte-identity property rides node-owned events, not these).
export const M92_OBSERVED_AT = '2026-08-21T12:00:00.000Z'
export const M92_ROUTING_OPTIONS = { now: M92_OBSERVED_AT, maxAgeMs: 3_600_000 } as const

/** A node-owned registry snapshot for one authoritative node (the M3.1 shape). */
export function nodeSnapshot(nodeId: string): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1, kind: 'node', nodeId,
      fingerprint: `sha256:${'1'.repeat(64)}`, keyGeneration: 1,
      enrolledAt: '2026-08-21T10:00:00.000Z', credentialExpiresAt: '2026-08-22T09:00:00.000Z',
      lifecycle: 'active', revocationEpoch: 0,
    },
    descriptor: {
      protocolVersion: 1, nodeId, label: `Node ${nodeId}`, lifecycle: 'alive', health: 'alive',
      observedAt: M92_OBSERVED_AT, supportedProtocolVersions: [1], capabilities: [{ id: 'coding', version: 1 }], healthIssues: [],
    },
    endpoints: [{ endpointId: 'primary', transport: 'paios-node-protocol@1', address: 'node.internal:8443' }],
    revision: 1, observedAt: M92_OBSERVED_AT,
  }
}

/** A node-owned session-directory snapshot mapping a session to its node (M3.2). */
export function sessionSnapshot(nodeId: string, sessionId: string, workspaceId: string, lastEventSeq: number): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1, sessionId, nodeId, workspaceId, kind: 'coding',
      createdAt: '2026-08-21T11:00:00.000Z', lastActivityAt: '2026-08-21T11:30:00.000Z',
      lifecycle: 'open', activation: 'live', activity: 'idle', lastEventSeq,
    },
    revision: lastEventSeq + 1, observedAt: M92_OBSERVED_AT,
  }
}
