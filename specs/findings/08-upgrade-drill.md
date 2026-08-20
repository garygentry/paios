# Finding 08 — the upgrade drill (seam-churn across an rc bump)

- **Question (viability gate E):** how much does the dsh seam surface we depend on churn across one rc bump? This quantifies the dominant risk named in finding 07 (meta-risk #2: a pre-1.0, single-vendor foundation whose seam contracts could shift between releases) **before** we invest further in the bespoke OS.
- **Verdict:** **Seam-stable — the strongest possible signal for the bet.** The forward bump is a **no-op** (rc.6 is already the newest published release — see §1), so the drill was run two ways: **(a)** a full green build on the current pin, and **(b)** a *retrospective* contract diff across the last real bump, **rc.5 → rc.6**, on every seam our three `@paios/*` plugins and finding 07 depend on. **Every one of those contracts is byte-identical across rc.5 → rc.6.** Our depended-on surface did not churn at all over the one rc transition we can observe. **Decision: hold the pin at `0.1.0-rc.6`** (nothing newer exists to advance to) — recorded in `references.md`.
- **Verified against:** installed `@deepseek-ai/dsh@0.1.0-rc.6` (pnpm store `.pnpm/@deepseek-ai+*@0.1.0-rc.6/…`) vs. the read-only reference checkout `~/workspace/deepseek-harness` at `0.1.0-rc.5` (git `47f943859`, 2026-08-13). npm registry queried 2026-08-16.
- **Date:** 2026-08-16

---

## 1. The forward bump is a no-op — rc.6 is the head

`npm view @deepseek-ai/dsh` (2026-08-16):

- Published `0.1.0` line: **`rc.2`, `rc.3`, `rc.6`** (plus old `0.0.1-rc.{1,2,5}`). No `rc.7`.
- `dist-tags`: **`latest` = `0.1.0-rc.6`** *and* **`next` = `0.1.0-rc.6`**. rc.6 was published 2026-08-13T12:35Z; registry unchanged since.
- Installed pin already `0.1.0-rc.6`, matching root `package.json`.

Per the plan (Gate E): *"if none newer, record that and pin-bump is a no-op."* There is nothing to advance the exact pin to. rc.5 is an **unpublished** source revision (it lives only in the reference checkout; npm skipped from rc.3 to rc.6) — so it is not a downgrade target either. The pin **holds at rc.6** by necessity, not just by choice.

That left two ways to still get a real churn signal, both run below.

## 2. Green baseline on the current pin (rc.6)

`pnpm typecheck` / `build` / `test` from root — all green:

| Gate | Result |
|---|---|
| `pnpm typecheck` (`tsc` root + `-r` across 3 plugins) | ✅ exit 0 |
| `pnpm build` (`tsc -p` × 3) | ✅ `triggers` / `resident` / `budget` all Done |
| `pnpm test` (vitest) | ✅ **47 passed** (8 files, 1.5 s) |

This confirms the three `@paios/*` plugins (`triggers`, `resident`, `budget`) compile and pass against the pinned rc.6 — the workspace is green (exit criterion 3).

## 3. The coupling surface is deliberately narrow (why churn risk is low by construction)

The finding-05 discipline — *plugins depend only on public seams, via `import type`, with zero dsh runtime imports* — is what makes an rc bump cheap to absorb. The **entire** static coupling of all three plugins to dsh is **four type-only contracts**:

| Import | From | Used by |
|---|---|---|
| `Context` | `@deepseek-ai/cordis` | triggers (and the `ctx` all three receive) |
| `SessionId` | `@deepseek-ai/dsh-session` | triggers |
| `UserMessage` | `@deepseek-ai/dsh-llm` | triggers (wake message shape) |
| `Context.agents` augmentation | `@deepseek-ai/dsh-agent` (side-effect `import type {}`) | triggers |

`resident` and `budget` couple **structurally** — they define their own minimal `*Like` interfaces (`SessionEventLike`, the agent/preset shapes) and never import a dsh type at all. Compiled `lib/*.js` carry **zero** dsh references (only `lib/*.d.ts` re-export the type names, which never execute). So the seams that can break us at runtime are a short, explicit list — exactly the list diffed in §4.

## 4. Retrospective churn — rc.5 → rc.6, per seam

The seams finding 07 leans on, and the four contracts above, compared between the rc.5 checkout source and the rc.6 pnpm-store `.d.ts`. **Every contract is byte-identical.**

| Seam (finding-07 dependency) | Contract compared | rc.5 → rc.6 |
|---|---|---|
| `ctx.agents` → `Agent.followup` | `followup(message: UserMessage): void` | **identical** |
| `Agent.send` (wake, alt form) | `send(message: UserMessage, target: InboxTarget, wakeup: boolean): void` | **identical** |
| Full `Agent` handle | `id · options · session · inbox · status · ctx · cancel · whenIdle · runMaintenance · send · followup · steer · inject` | **identical** |
| `SessionId` | `export type SessionId = Branded<'SessionId'>` | **identical** |
| `UserMessage` | `interface UserMessage extends Message { readonly role: 'user' }` | **identical** |
| `session/event` + `assistant/message.usage` (budget firehose) | event carries `data.usage?: TokenUsage` | **identical** |
| `TokenUsage` fields (budget accounting) | `inputTokens · outputTokens · cacheReadTokens? · cacheWriteTokens? · reasoningTokens?` | **identical** |
| `agentPresets.mount` (resident) | `mount(agentCtx: Context, id?: string): Promise<AgentPreset>` | **identical** |
| `agent-loop` config resident identity | `sessionId?: SessionId` / `resumeSessionId?: SessionId` (+ `agent-loop/config-start-failed{ sessionId, error }`) | **identical** |
| `ctx.provide` / `ctx.get` (budget gate, resident lazy-get) | `@deepseek-ai/cordis` | **`4.0.1`, separately pinned — outside the dsh rc line entirely** |

**Note on cordis:** `ctx.provide`/`ctx.get`/`ctx.on` are cordis-framework primitives, pinned independently at `^4.0.1` (our plugins' peer dep), *not* versioned with the dsh rc line. An rc bump cannot move them; a cordis bump would be its own separate pin task. This further shrinks what a dsh rc can churn.

## 5. Seam-stability verdict & churn-cost estimate

- **Stability:** across the single rc transition we can observe (rc.5 → rc.6, the *last* real bump), **the depended-on contracts did not churn at all** — zero signature changes on any seam our plugins or finding 07 use. Combined with the narrow-by-construction coupling (§3), the load-bearing surface is stable across rc bumps to date.
- **Churn cost estimate:** for this bump, **~0** — no plugin edits would have been needed; typecheck/build/test are green as-is. The realistic ongoing cost of tracking dsh is a **recompile + `pnpm test`** per bump (minutes), *unless* a future rc changes one of the ten contracts in §4 — in which case the break is **caught at `pnpm typecheck`** (for the four `import type` contracts) or by a **failing structural assumption in tests** (for the `*Like` interfaces). Either way it surfaces loudly at build time, not silently at runtime.
- **Caveats on the signal's strength:**
  1. **n = 1.** One rc transition (and a retrospective one) is a data point, not a trend. rc.5→rc.6 was also a *late-line* bump (rc.6 shipped ~90 min after rc.3 the same day) — possibly a stabilization release, so low churn may not generalize to a `0.1.x → 0.2.0` minor. Re-run this drill at the **next** real bump.
  2. **Forward-blind.** We could not test an *actual* forward install (no rc.7), so the operational reinstall hazard the plan flagged — a real `pnpm install` trying to refetch the **expired codex-subscription tarball** (findings 00/05) — was **not exercised**. It remains a live gotcha for the day a newer rc ships: re-acquire the tarball first, or reinstall against a codex-free profile. This drill sidestepped it entirely (no reinstall was possible or needed).
  3. Only the **contracts we depend on** were diffed, not the whole 186-package surface. dsh internals surely changed rc.5→rc.6; the point is that *our* seams didn't.

## 6. Decision (recorded in `references.md`)

**Hold the pin at `@deepseek-ai/dsh@0.1.0-rc.6`.** There is no newer release to advance to; the current pin is green; the depended-on seams are stable across the one bump observed. The upgrade drill is **re-armed for the next published rc** (rc.7 / a `0.2.0`), at which point the forward install — and the codex-tarball hazard — must actually be run.

## 7. Implication for finding 07

Meta-risk #2 ("pre-1.0, single-vendor, unquantified churn") is **downgraded but not retired.** The *unquantified* half is answered: on the evidence available, the seams we build on are stable across an rc bump, and our narrow `import type` coupling means any future break lands at `pnpm typecheck` rather than in a live resident. The *pre-1.0, single-vendor* half stands — one stable transition doesn't derisk a future minor, and we never got to exercise a forward install. Net: the bet's maturity risk is **more bounded and more observable** than finding 07 assumed, and the mitigation ("pins are law; recompile+test per bump; findings-as-seam-index") is validated as sufficient. Finding 07 §5 row **E** is answered; see the fold-back note there.
