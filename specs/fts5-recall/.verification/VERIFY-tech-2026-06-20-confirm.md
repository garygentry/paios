# Verification Report: fts5-recall (tech) — CONFIRMATION PASS

- **Date:** 2026-06-20
- **Mode:** tech (`forge-verify-tech`) — confirmation re-run after the fix round
- **Pipeline stage:** `forge-2-tech` complete (commit `d636ec0`); fixes applied (commit `37f104f`)
- **Artifacts reviewed:** `specs/fts5-recall/PRD.md`, `specs/fts5-recall/tech-spec.md`, `specs/fts5-recall/.verification/VERIFY-tech-2026-06-20.md` (prior findings + Fix Progress), `tools/memory.py` (`_passes_filters` L570-594, `_normalize_status` L613-624, `_first_status` L627-636)
- **Checks executed:** 17 of 17 (CHECK-T01..T17) — 17 pass, 0 fail, 0 not-applicable
- **Dispatch:** single `forge-verifier` (tech mode, confirmation)
- **Predecessor:** [VERIFY-tech-2026-06-20.md](VERIFY-tech-2026-06-20.md) — 4 findings, all applied (commit `37f104f`)

## Summary

| Severity | Count |
|---|---|
| gap | 0 |
| inconsistency | 0 |
| improvement | 0 |
| error | 0 |
| **Total** | **0** |

**Clean confirmation pass.** All four prior findings are genuinely resolved — fixes present, correct, and internally coherent (verified in the artifact, not just from the Fix Progress log). The edits introduced no new inconsistencies. No findings manufactured.

## Prior-finding confirmation (verified present & correct in tech-spec.md)

- **V-001 — FTS↔manifest join: RESOLVED.** §3.2 "Query combination (FTS ↔ manifest)" block adds explicit `SELECT f.path, bm25(notes_fts) FROM notes_fts f JOIN manifest m ON m.path = f.path WHERE …` covering `m.excluded = 0`, `m.sensitivity != 'secret'`, `:type`, `:status`, `:tag`; ranking in Python over the joined set, with the SQL-join-over-post-filter rationale. §3.1 step (3) references it. All referenced columns exist in the §3.2 schema. Coherent.
- **V-002 — `--tag` exact membership: RESOLVED.** §3.2 schema comment defines `tags = "|t1|t2|"`; query block matches `m.tags LIKE '%|' || :tag || '|%'` — genuinely exact (`theme/memory` matches, `theme/memory-v2` does not, since `|theme/memory-v2|` lacks the substring `|theme/memory|`). §8 carries the parity-guard test. The clarifying note that `notes_fts.tags` is for free-text MATCH only (never `--tag`) removes the last ambiguity.
- **V-003 — C-5 reference: RESOLVED.** §3.2 carries the single-writer/no-locking note + disposable-on-crash (`--rebuild`) fallback.
- **V-004 — exit-code taxonomy: RESOLVED.** §5 now states the spec extends 00 §7 with `eval`/`index` exit-1 sources and flags the 00 §7 Source-column update for forge-6-docs. Prior "already covered" mismatch gone.

## Regression sweep (no new contradictions)

- **§3.6 seed-decay / `--include-aged`:** consistent — SQL yields candidates, Python applies decay/exclusion (`"ranked in Python per §3.6"`).
- **§3.9 empty-query:** consistent — MATCH `omitted entirely when QUERY is empty (§3.9)`; join + manifest predicates still apply (filter-matched, status-ranked).
- **§3.5 two-layer secret floor:** reinforced — SQL applies BOTH `m.excluded = 0` and `m.sensitivity != 'secret'` (belt-and-braces; the inner JOIN also drops secret notes that have no FTS row).
- **§3.8 snippet:** consistent — `snippet(notes_fts, …)` at render time; query selects only `f.path`/`bm25`.

## `tools/memory.py` parity re-confirmation

- `_normalize_status` (L613-624) produces the prefixed `status/<name>` form; manifest stores `status = first status/* tag` (prefixed) → `m.status = :status` equality holds.
- `_passes_filters` (L588-593): today's `--tag` = exact list membership, `--status` = membership over normalized tag. New delimiter-bounded `LIKE` reproduces exact tag membership; column-equality reproduces status. REQ-RECALL-03 no-regression upheld by construction.

## Fix Execution Plan

### User decisions required
None — no findings.

### Execution steps
None. Tech-spec verified clean. Recommended next action: `forge-verify-tech` → `passed`, proceed to `forge-3-specs`.
