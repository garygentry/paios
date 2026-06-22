# fts5-recall — Requirement Traceability Matrix

> Maps every PRD requirement and success criterion to the implementation spec document(s) and
> section(s) that implement it. Generated at forge-3-specs (specs v1). Spec docs: `00`–`06`.

## Functional & Non-Functional Requirements

| REQ ID | Requirement (short) | Spec doc → section |
|--------|---------------------|--------------------|
| REQ-IDX-01 | Build searchable index over content + metadata | `02` §2–§3; schema `00` §4 |
| REQ-IDX-02 | Index is derived/disposable, not in VCS | `02` §2,§6; `01` §4; paths `00` §5 |
| REQ-IDX-03 | Auto-detect staleness, refresh before query | `02` §4 (content-hash incremental); types `00` §3 |
| REQ-IDX-04 | Exempt folders include/exclude configurable (default exclude) | `02` §3,§4; rationale tech-spec §3.4 (OQ-1) |
| REQ-IDX-05 | Secret-tier never indexed/recalled | `02` §3,§4 (index layer); `03` §6 (query layer); field `00` §2.1; SC-3 `05` §4.7,§7 |
| REQ-RECALL-01 | Ranked (relevance-ordered) hits | `03` §5; types `00` §3 |
| REQ-RECALL-02 | Cited hit: path + title + snippet | `03` §6,§7 |
| REQ-RECALL-03 | `--tag/--type/--status` filter parity | `03` §2,§3,§9; tag delim `00` §6; CLI `01` §2 |
| REQ-RECALL-04 | Human default + opt-in `--json` | `03` §6; `RankedHit` projection `00` §3 |
| REQ-RECALL-05 | No-match/empty/malformed graceful, exit 0 | `03` §2,§3,§4,§8; errors `00` §7 |
| REQ-QUAL-01 | Freshness: status weight + `[stale]` | `03` §5; weights `00` §6 |
| REQ-QUAL-02 | Conflict: return both, flagged | `04` §2 (floor), §3 (heuristic), §4 |
| REQ-QUAL-03 | Retention/decay: aged seed demote/`[aged]` | `03` §5; `SEED_DECAY_DAYS`/`SEED_AGE_PENALTY` `00` §6 |
| REQ-EVAL-01 | Named eval set, 7 criteria, expected+failure | `05` §2; criteria `00` §6 |
| REQ-EVAL-02 | Repeatable runner, per-criterion PASS/FAIL | `05` §3; acceptance `06` §6 |
| REQ-EVAL-03 | Real seed corpus | `05` §4 |
| REQ-PERF-01 | Sub-500 ms interactive incl. staleness check | `03` §2,§5; smoke `06` §5.6 |
| REQ-PERF-02 | Full rebuild in seconds; no-op refresh cheap | `02` §4 (stat fast-path),§6 |
| REQ-SEC-01 | No egress; local-only | `02`,`03` (no network in path); smoke `06` §5.6 |
| REQ-SEC-02 | Secret never in index or output | `02` §3,§4 + `03` §6 (two-layer); `00` §2.1 |
| REQ-SEC-03 | Read-only over vault; writes outside knowledge/ | `01` §4; paths `00` §5; `04`/`02` re-read read-only |
| REQ-OBS-01 | Local hashed-query audit log, bounded | `02` §5; `AuditRecord` `00` §3; bounds `00` §6 |
| REQ-OBS-02 | Freshness + indexed/skipped transparency | `03` §6 (footer); `02` §6 (`index --status`); `IndexStats` `00` §3 |
| REQ-MAINT-01 | Stable vs. volatile markers | `00` §6 + volatility notes throughout `02`–`05` |
| REQ-SCALE-01 | Degrade gracefully beyond personal scale | `02` §2 (schema_version rebuild), §4 (stat fast-path) |

### Upstream / governance requirements (satisfied above the implementation-spec layer)

| REQ ID | Where satisfied | Note |
|--------|-----------------|------|
| REQ-MEM-05 | `05` §2–§3 (via REQ-EVAL-01/02) | The memory-pillar recall-quality eval *pattern*; the eval set IS its instantiation. Not a standalone fts5-recall code requirement. |
| REQ-ROAD-01 | `tech-spec.md` §11 | The six-field roadmap entry/exit gate block (C-6 / spec-addendum addition 4) is governance carried in the tech spec, not implementation code. forge-6-docs marks Build-Plan item (2) done. |

## Success Criteria

| SC | Criterion (short) | Spec doc → section |
|----|-------------------|--------------------|
| SC-1 | Cited, ranked recall over seed query set | `05` §2.3,§4.6; `03` §6,§7 |
| SC-2 | Eval passes 7/7 (Phase-2 gate) | `05` §3; `06` §6 |
| SC-3 | Negative-memory holds (index + output) | `05` §4.7,§7; `02` §3,§4; `03` §6 |
| SC-4 | Exempt-folder control demonstrated | `02` §3,§4; `05` §3.5 |
| SC-5a | Freshness surfaced (staleness pair) | `03` §5; `05` §4.2 |
| SC-5b | Conflict surfaced (conflict pair, both flagged) | `04` §2; `05` §4.3 |
| SC-6 | Interactive (<~500 ms) & local | `03` §2; `06` §5.6 |
| SC-7 | Auto-fresh after a note changes | `02` §4; `06` §5.1 |
| SC-8 | No-setup, stdlib-only on clean checkout | `01` §6; `06` §7 |

## Notes on coverage

- **No orphaned implementation details:** every section in `00`–`06` traces to a REQ via its
  per-document Requirement Coverage table.
- **`up:` MOC conflict arm (`04` §3.2):** v1 ships the **`theme/*`-only** topic gate; the `up:`
  arm is deferred — removed from `_shared_topic`, with no `up` column added (avoids gold-plating).
  The seed conflict pair shares a `theme/*` tag, so SC-5b and the eval are unaffected. Adding an
  `up` column is a documented future enhancement (does not change any eval pass/fail).
- **C-7 drift points** flagged for implementation-time verification against live FTS5 docs:
  the `bm25()` sign convention (`03` §5) and `snippet()` column index / argument order (`03` §7).
- **Q-T follow-ups** (tech-spec §12) intentionally deferred: Q-T1 (tune weights/decay/rotation
  once the seed corpus exists), Q-T2 (finalize the opposition-cue grammar against the real
  conflict pair), Q-T3 (stat fast-path default-on).
