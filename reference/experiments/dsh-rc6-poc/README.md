# DeepSeek Harness rc.6 experimental POC

This archive records the investigation that preceded the distributed,
mobile-first paios architecture. The exact runnable snapshot is preserved by
the annotated Git tag:

```text
experiment/dsh-rc6-poc-final
```

That tag includes the original packages, profiles, spikes, plans, workspace
fixture, dependency graph, and all findings through Finding 08. This directory
retains documentary evidence only; historical links to removed runtime paths
should be resolved against the tag.

## Environment

- `@deepseek-ai/dsh@0.1.0-rc.6`
- Cordis-based dsh profiles and plugins
- Node 24 / pnpm 11.7.0 / TypeScript / vitest
- Codex subscription community provider, config-swappable

## What the POC established

| Finding | Durable conclusion |
|---|---|
| 00 | Pinned dsh, model provider, sandbox, and web profile ran on the target host |
| 01 | A host plugin can wake an idle agent through `ctx.agents` and `followup()` |
| 02 | Dsh schedules drive turns; jobs serve long-running tool work rather than timers |
| 03 | Declarative agents and event-sourced sessions support headless restart/resume |
| 04 | The stock UI can display, attribute, and interrupt trigger-driven turns |
| 05 | Config residents need explicit preset mounting; strict resume was the reliable path |
| 06 | A separate rolling token/rate gate bounded trigger-driven resident cost |
| 07 | Dsh is a credible composable kernel; maturity and seam discovery are the main risks |
| 08 | The depended-on contracts were stable across the observable rc.5→rc.6 transition |

## What is not carried forward automatically

- The fixed resident profile and session identity
- The journal/heartbeat demonstration workload
- The `triggers`, `resident`, and `budget` package boundaries
- Host-specific paths and manual `$DSH_HOME` provisioning
- The assumption that the stock single-host UI is sufficient for a fleet or
  mobile-first product

Milestone M1 will select fresh product contracts using these results as evidence.
Code should be recovered from the tag for comparison, not copied into the new
foundation by default.
