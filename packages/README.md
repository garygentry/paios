# Product packages

This directory is intentionally empty at the foundation boundary. New
`@paios/*` packages land only after their roadmap task defines:

- The paios-owned contract
- The documented dsh seam or compatibility adapter beneath it
- Security and mobile implications
- Unit and vertical integration acceptance tests

Milestone M1 begins with the node-kernel contract inventory; the experimental
`triggers`, `resident`, and `budget` packages are available from
`experiment/dsh-rc6-poc-final` but are not product dependencies by default.
