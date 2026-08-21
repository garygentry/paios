# Product packages

This directory contains the deliberately small private node-kernel packages
selected by completed roadmap tasks. New `@paios/*` packages land only after
their roadmap task defines:

- The paios-owned contract
- The documented dsh seam or compatibility adapter beneath it
- Security and mobile implications
- Unit and vertical integration acceptance tests

Current packages are `@paios/node-core`, `@paios/workspace-catalog`,
`@paios/session-lifecycle`, `@paios/dynamic-coding-preset`,
`@paios/resident-lifecycle`, `@paios/protocol`, `@paios/identity`,
`@paios/transport`, `@paios/session-stream`, `@paios/session-commands`,
`@paios/capability`, `@paios/protocol-test-kit`, `@paios/node-registry`,
`@paios/session-directory`, `@paios/connection-manager`,
`@paios/projection-store`, `@paios/routing`, `@paios/ui-runtime`,
`@paios/conversation`, and `@paios/worktree-lifecycle`. The last is a new
boundary (M5.2, rule 9 justified): a pure, node-owned contract for ephemeral
per-task Git worktrees — stable path-independent identity, a create/collide/
cleanup state machine, and a rebuildable registry — that neither the immutable
`@paios/workspace-catalog` (configured repo roots) nor the dsh-runtime-coupled
`@paios/session-lifecycle` (dsh `AgentHandle`s) models. The experimental
`triggers`,
`resident`, and `budget`
packages are available from `experiment/dsh-rc6-poc-final` but are not product
dependencies by default.
