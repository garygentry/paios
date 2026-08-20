# Mobile-first UI and device handoff

Mobile support is a foundational platform requirement, not a responsive-skin
follow-up. Every MVP workflow must be operable from a phone, even when desktop
offers denser specialist views.

## Experience requirements

- Open, create, search, and resume sessions from mobile.
- Stream active turns and tool progress with bounded bandwidth.
- Send prompts, steer a running session, interrupt work, and answer approvals.
- Move from mobile to desktop or desktop to mobile without transferring the
  session; both devices attach to the same node-owned event stream.
- Recover cleanly after app suspension, network switching, or temporary node
  loss.
- Surface node, session, and authorization context before consequential actions.
- Support installable-web-app behavior where practical, without requiring a
  native app for the MVP.

## Platform implications

### Durable replay plus live tail

The client records the last applied session revision. On reconnect it requests
events after that revision, applies the durable gap, then resumes the live tail.
Correctness cannot depend on an uninterrupted WebSocket or SSE connection.

For the MVP, the browser reconnects to one same-origin gateway. The gateway
resolves the session's authoritative node and relays the node-owned sequence;
it does not translate that sequence into a gateway-owned ordering. A gateway
restart may briefly remove remote access but cannot change event truth.

### Device-independent commands

Prompt, steer, interrupt, approval, and cancellation commands carry stable
request IDs and expected revisions where relevant. Repeated delivery after a
mobile reconnect must be idempotent or visibly rejected.

Each device has its own revocable browser session and device ID. Handoff
authorizes the second device to attach to the same node session; it never copies
a credential or migrates an agent process between devices.

### Presentation separation

The session event model must not encode desktop component state. UI packages
project the same durable events into mobile and desktop layouts. Desktop-only
features such as a full terminal still expose a useful mobile control/status
surface.

### Responsive interaction model

- Conversation is the primary narrow-screen surface.
- Secondary panels become drill-in routes or bottom sheets.
- Touch targets and keyboard avoidance are acceptance criteria.
- Long tool output is summarized progressively and expanded on demand.
- Connection state and pending commands remain visible without consuming the
  whole viewport.

### Notifications

The control plane may route notifications for completion, approval requests,
failures, or policy blocks. Notifications contain no secret or sensitive tool
output. Opening one deep-links to the correct session and revision.

## Network posture

The web application may initially be reached over Tailscale or an equivalent
private network, but application-layer authentication and authorization remain
required. The design must not expose raw unauthenticated dsh web endpoints to
the homelab or assume network membership equals unrestricted agent authority.

## MVP acceptance matrix

Every vertical-slice test runs in these modes:

| Scenario | Required result |
|---|---|
| Start on mobile, continue on desktop | Same session and event order; no duplicate command |
| Start on desktop, approve on mobile | Approval applies to the intended operation and expires correctly |
| Suspend mobile during a turn | Replay catches up and streaming resumes |
| UI/control plane restart | Node work continues; UI reconstructs state |
| Node temporarily offline | UI shows stale/unreachable state and resumes without session loss |
| Narrow viewport | Core session controls remain usable without horizontal scrolling |
