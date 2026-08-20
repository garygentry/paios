# paios

`paios` is an investigation and implementation project for a general-purpose
**Personal AI OS** built on [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness).

The intended system is a network of autonomous agent nodes running across a
homelab. Each node owns its local execution, context, durable sessions, and
security boundary. Composable, mobile-first web applications connect to those
nodes for coding, knowledge, research, and operations workflows. A thin control
plane provides discovery and coordination without becoming a dependency for
node autonomy.

The current repository contains two bodies of work:

- **Canonical design and implementation plans:** [`docs/`](./docs/)
- **Experimental dsh viability evidence:**
  [`reference/experiments/dsh-rc6-poc/`](./reference/experiments/dsh-rc6-poc/),
  with the exact runnable tree preserved by `experiment/dsh-rc6-poc-final`

## Start here

1. [`HANDOFF.md`](./HANDOFF.md) — current state and the next executable task
2. [`docs/vision.md`](./docs/vision.md) — product vision and design principles
3. [`docs/architecture/overview.md`](./docs/architecture/overview.md) — proposed system architecture
4. [`docs/requirements.md`](./docs/requirements.md) — functional and quality requirements
5. [`ROADMAP.md`](./ROADMAP.md) — milestone-level delivery plan
6. [`docs/execution.md`](./docs/execution.md) — how agents execute the roadmap across sessions

## Non-negotiable direction

- Extend dsh through public plugin and service seams; never fork or patch its internals.
- Nodes remain useful and autonomous when the UI or control plane is offline.
- Files, repositories, credentials, execution, and authoritative sessions remain
  local to the node that owns them.
- Mobile is a primary interface with seamless session handoff to desktop.
- Authority is least-privilege, scoped, time-bounded, and auditable.
- Build the smallest end-to-end vertical slice before generalizing the platform.
