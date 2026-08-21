import {
  projectRepoSelection,
  projectSessionContext,
  projectSessionDiff,
  projectSessionTests,
  projectSessionToolActivity,
  type CallerContext,
  type DiffSummary,
  type RepoSelection,
  type TestStatus,
  type ToolActivityView,
  type UiRuntimeViews,
  type WorkspaceContext,
} from '@paios/ui-runtime'
import { CONVERSATION_VERSION } from './errors.js'
import { requireClock } from './gate.js'
import { layoutFor, type DetailsMode, type LayoutPlan, type Viewport } from './layout.js'
import { projectConversationView, type ConversationOptions, type ConversationView } from './view.js'

/** What the coding workspace surface could not resolve. Absent ⇒ a session is selected and known. */
export type CodingNotice = 'no-caller' | 'unknown-session' | 'no-selection'

/**
 * Where the files/diff/test panels sit at this width. They occupy the M4.3
 * `details` region: an off-primary-axis `sheet` at phone/tablet, an inline
 * `panel` at desktop. The conversation stays primary at every width, so a phone
 * reads the working set, diff, and tests without a desktop-only step (rule 7).
 */
export type CodingPanelPlacement = DetailsMode

/**
 * One session's coding workspace as a bounded, presentation-neutral view-model —
 * the repo/session selection, the responsive `ConversationView`, and the
 * redaction-safe files/diff/test panels, composed at a viewport. Every field is
 * an id, enum, count, opaque `pathId`, timestamp, or a nested projection — no
 * file content, diff hunk, test output, message/error body, credential, or
 * address (rule 8). The surface holds no authority: it reads node-owned state and
 * reuses the M4.2 `planCommand` seam (through `conversation.controls`) for any
 * dispatch; it inspects/edits/tests/commits nothing.
 */
export interface CodingWorkspaceView {
  readonly conversationVersion: 1
  readonly layout: LayoutPlan
  /** Where the coding panels render at this width (mirrors `layout.details`). */
  readonly panelPlacement: CodingPanelPlacement
  readonly selection: RepoSelection
  readonly selectedWorkspaceId?: string
  readonly selectedSessionId?: string
  /** The conversation for the selected session; absent when no known session is selected. */
  readonly conversation?: ConversationView
  /** The selected session's working set; absent when not projected or no session selected. */
  readonly files?: WorkspaceContext
  /** The selected session's diff summary; absent when not projected or no session selected. */
  readonly diff?: DiffSummary
  /** The selected session's test status; absent when not projected or no session selected. */
  readonly tests?: TestStatus
  /** The selected session's structured tool-activity feed (M5.4); absent when not projected or no session selected. */
  readonly activity?: ToolActivityView
  readonly notice?: CodingNotice
}

/** What repo/session the surface should focus. Both optional — a bare catalog view is valid. */
export interface CodingTarget {
  readonly workspaceId?: string
  readonly sessionId?: string
}

/**
 * Project one coding workspace view by composing the repo/session selection, the
 * responsive conversation, and the redaction-safe files/diff/test panels at a
 * viewport. Pure and deterministic; fail-closed `invalid-query` on a malformed
 * clock and `invalid-viewport` on a bad width (both via the reused seams).
 *
 * The panels appear only for a **known, selected** session, and only when the
 * node has projected them; a projection that names a different session or node is
 * dropped (never shown against the wrong session). Selection is always present so
 * a user can discover a repo and pick or resume a session; an unknown/absent
 * selection is reported as a `notice`, never invented. The view holds no
 * authority — the embedded `conversation.controls` carry the only dispatch gate.
 */
export function projectCodingWorkspace(
  views: UiRuntimeViews,
  caller: CallerContext | null,
  target: CodingTarget,
  viewport: Viewport,
  options: ConversationOptions,
): CodingWorkspaceView {
  requireClock(options)
  const layout = layoutFor(viewport)
  const selection = projectRepoSelection(views, options, target.workspaceId)

  const sessionId = target.sessionId
  const nav = sessionId === undefined ? undefined : views.sessions.getSession(sessionId)

  let conversation: ConversationView | undefined
  let files: WorkspaceContext | undefined
  let diff: DiffSummary | undefined
  let tests: TestStatus | undefined
  let activity: ToolActivityView | undefined
  let notice: CodingNotice | undefined

  if (sessionId === undefined) {
    notice = 'no-selection'
  } else if (nav === undefined) {
    notice = 'unknown-session'
  } else {
    conversation = projectConversationView(views, caller, sessionId, viewport, options)
    // A panel is shown only when the node projected it for *this* session on its
    // owning node — a snapshot naming a different session/node is dropped.
    const ctx = projectSessionContext(views, sessionId)
    if (ctx !== undefined && ctx.sessionId === sessionId && ctx.nodeId === nav.nodeId) files = ctx
    const d = projectSessionDiff(views, sessionId)
    if (d !== undefined && d.sessionId === sessionId && d.nodeId === nav.nodeId) diff = d
    const t = projectSessionTests(views, sessionId)
    if (t !== undefined && t.sessionId === sessionId && t.nodeId === nav.nodeId) tests = t
    const a = projectSessionToolActivity(views, sessionId)
    if (a !== undefined && a.sessionId === sessionId && a.nodeId === nav.nodeId) activity = a
    if (caller === null) notice = 'no-caller'
  }

  return Object.freeze({
    conversationVersion: CONVERSATION_VERSION,
    layout,
    panelPlacement: layout.details,
    selection,
    ...(target.workspaceId === undefined ? {} : { selectedWorkspaceId: target.workspaceId }),
    ...(sessionId === undefined ? {} : { selectedSessionId: sessionId }),
    ...(conversation === undefined ? {} : { conversation }),
    ...(files === undefined ? {} : { files }),
    ...(diff === undefined ? {} : { diff }),
    ...(tests === undefined ? {} : { tests }),
    ...(activity === undefined ? {} : { activity }),
    ...(notice === undefined ? {} : { notice }),
  })
}
