export { CONVERSATION_VERSION, ConversationError, type ConversationFailureCode } from './errors.js'
export {
  COMPACT_MAX_WIDTH,
  REGULAR_MAX_WIDTH,
  breakpointOf,
  layoutFor,
  type Breakpoint,
  type DetailsMode,
  type LayoutPlan,
  type SidebarMode,
  type Viewport,
} from './layout.js'
export {
  projectConversationView,
  type ConnectionSummary,
  type ControlReason,
  type ControlState,
  type ConversationNotice,
  type ConversationOptions,
  type ConversationProgress,
  type ConversationView,
  type ResumeCursor,
  type StreamSummary,
} from './view.js'
export {
  projectApprovalSurface,
  type ApprovalCard,
  type ApprovalOperation,
  type ApprovalPresentation,
  type ApprovalSurface,
} from './approval.js'
export {
  isDispatchable,
  planConversationCommand,
  type CommandOptions,
  type CommandOutcome,
  type CommandPlan,
  type DispatchablePlan,
} from './command.js'
export { ConversationController, type ConversationControllerParams } from './controller.js'
export {
  HANDOFF_VERSION,
  deriveHandoff,
  handoffTicketSchema,
  meetsHandoffFloor,
  parseHandoffTicket,
  type HandoffTicket,
} from './handoff.js'
export {
  DEEP_LINK_SCHEME,
  deepLinkFor,
  parseDeepLink,
} from './deeplink.js'
export {
  projectNotificationFeed,
  type Notification,
  type NotificationFeed,
  type NotificationKind,
} from './notification.js'
export {
  projectCodingWorkspace,
  type CodingNotice,
  type CodingPanelPlacement,
  type CodingTarget,
  type CodingWorkspaceView,
} from './coding.js'
export {
  MIN_TOUCH_TARGET_PX,
  projectAccessibilityView,
  type A11yAnnouncement,
  type A11yAnnouncementKind,
  type A11yControl,
  type AccessibilityView,
  type ControlRole,
  type ControlId,
  type Landmark,
  type LandmarkId,
  type LandmarkRole,
  type Politeness,
} from './accessibility.js'
