# Verification Report: bootstrap (impl)
Date: 2026-06-13
Pipeline Stage: forge-6-docs (forge-5-loop complete)
Method: 4 parallel forge-verifier instances over disjoint CHECK-ID slices (G1 spec-compliance/backlog-completion I01–I07, G2 integration I08–I12, G3 testing I16–I17, G4 code-quality+docs I13–I15/I18–I20). Executed 20 of 20 impl checks.
Artifacts Reviewed: tools/memory.py, tools/test_memory.py, knowledge/CONVENTIONS.md, knowledge/templates/*.md, knowledge/{inbox,notes,sources,archive,maps}/README.md, knowledge/maps/Sources.md, architecture/overview.md + pillars/1..5, meta/{glossary,integration,observability,sc3-check,security-posture,spec-addendum}.md, AGENTS.md, CLAUDE.md, README.md, roadmap/roadmap.md, specs/bootstrap/{PRD,tech-spec,00..06,TRACEABILITY}.md, specs/bootstrap/backlog.json

## Summary
- Total findings: 3
- Gaps: 1
- Inconsistencies: 2
- Improvements: 0
- Errors: 0

Check results: 16 pass, 1 fail (CHECK-I20), 1 n/a (CHECK-I10 — single stdlib module, reinterpreted as the memory.py↔CONVENTIONS↔templates seam and verified clean), 2 partial-with-findings (CHECK-I05/I07 — criteria met but content cites non-existent section anchors). All 23 backlog items confirmed `done`; `py_compile` clean; 48/48 unit tests pass; SC-4 smoke (live temp vault) capture→recall→verify all exit 0; temp-vault test isolation holds (no writes to real `knowledge/`). The implementation is substantively complete and correct; the three findings are documentation cross-reference defects, not behavior bugs.

## Findings

### V-001: Authored docs cite `meta/security-posture.md` by a `§5.x` scheme that does not exist in the authored file
- **Severity:** inconsistency
- **Location:** `meta/spec-addendum.md` L28; `meta/integration.md` L97; `roadmap/roadmap.md` L20, L115, L230 (and bare `§5` at L57, L73, L99, L124)
- **Issue:** Authored `meta/security-posture.md` numbers its sections `## 1. …tiers`, `## 2. …negative-memory floor`, `## 3. …threat model`, `## 4. Summary`. But several authored docs cross-reference it using the *implementation-spec's* internal numbering (`§5.1` tiers / `§5.2` threat model) inherited from `00-core-definitions.md §8` and `05-meta-foundation-roadmap.md §5.x`. As authored, `meta/security-posture.md §5.2` resolves to nothing — the threat model is at **§3**, sensitivity tiers at **§1**, negative-memory at **§2**. Makes item 018's "address the seven threat categories in security-posture.md §5.2" pointer and the approval/threat cross-links in items 015/021 point at a non-existent anchor (a CHECK-I05/I07 verifiability defect; the files exist and items are `done`).
- **Suggested fix:** In the **authored tree only** (do NOT edit `specs/`), remap each `meta/security-posture.md §5.2` → `§3` (threat model) and each `§5.1`/bare `§5` referring to tiers/negative-memory → `§1`/`§2` per referent. Edits: `meta/spec-addendum.md` L28 (§5.2→§3); `meta/integration.md` L97 ("§5.2 item 6"→"§3 item 6"); `roadmap/roadmap.md` L20/L115/L230 (§5.2→§3), L57/L73/L99/L124 (bare §5→§1 or §2 per referent). Verify each target heading after editing.
- **References:** `meta/security-posture.md` (§1–§4 headings); `specs/bootstrap/00-core-definitions.md §8`; `specs/bootstrap/05-meta-foundation-roadmap.md` §5.x; backlog items 014, 015, 018, 021
- **Checklist:** CHECK-I05, CHECK-I07

### V-002: Authored docs cite `meta/integration.md` by a `§7.x` scheme that does not exist in the authored file
- **Severity:** inconsistency
- **Location:** `meta/security-posture.md` L97; `AGENTS.md` L90; `roadmap/roadmap.md` L124, L202, L204, L211, L214
- **Issue:** Authored `meta/integration.md` numbers its sections `## 1. The ~/.claude seam`, `## 2. Future source-of-truth path`, `## 3. Precedence / ownership model`, `## 4. Approval boundaries`. Cross-references across the authored tree point to it using the implementation-spec's numbering (`05-meta-foundation-roadmap.md §7.1–§7.4`): `§7.4` (approval boundaries), a bare `§7`, and `§7.1`/`§7.2`/`§7.3`. As authored, integration.md has no §7 — approval boundaries are at **§4**, seam at **§1**, future path at **§2**, precedence at **§3**. Item 019's AC ("AGENTS.md states approval boundaries, linking integration.md") and items 015/021 are satisfied (target file exists) but the section anchors are wrong (CHECK-I05/I07 verifiability defect).
- **Suggested fix:** In the **authored tree only**, remap §7.1→§1 (seam), §7.2→§2 (future path), §7.3→§3 (precedence), §7.4→§4 (approval boundaries). Edits: `meta/security-posture.md` L97 (§7.4→§4); `AGENTS.md` L90 (bare §7→"§3–§4", or drop the section number); `roadmap/roadmap.md` L124 (§7.1→§1), L202 (§7.2→§2), L204/L211 (§7.3→§3), L214 (§7.2/§7.3→§2/§3). Verify each target heading after editing.
- **References:** `meta/integration.md` (§1–§4 headings); `specs/bootstrap/05-meta-foundation-roadmap.md §7`; backlog items 015, 019, 021
- **Checklist:** CHECK-I05, CHECK-I07

### V-003: `PAIOS_REPO_ROOT` override not documented in any user-facing doc
- **Severity:** gap
- **Location:** `README.md` ("Run the glue (no install)" section) and `AGENTS.md` ("How to capture / verify (the glue)" section); also absent from `meta/integration.md`
- **Issue:** The CLI supports an optional `PAIOS_REPO_ROOT` env override that redirects the repo/vault root (`tools/memory.py` `repo_root()` L151–163; spec `02-memory-cli.md §0.3`) — the only user-facing configuration knob the glue exposes. A repo-wide grep for `PAIOS_REPO_ROOT` across `README.md AGENTS.md CLAUDE.md meta/ knowledge/CONVENTIONS.md architecture/ roadmap/` returns **zero hits**; it's documented only in the `memory.py` source docstring and the forge artifact `specs/bootstrap/02-memory-cli.md` (under `specs/`, not where a user operating the running system looks). CHECK-I20 requires config options documented "where a user would look."
- **Suggested fix:** Add a 1–2 sentence note to `README.md`'s "Run the glue (no install)" section (and optionally `AGENTS.md`'s glue section): the vault defaults to script-relative (`<repo>/knowledge`, no setup), and `PAIOS_REPO_ROOT=/path/to/repo` redirects the repo/vault root (used by the test suite / alternate vaults). Summarize-and-link to `specs/bootstrap/02-memory-cli.md §0.3` as the canonical home rather than restating the resolution algorithm (preserve "one authoritative home" — REQ-MAINT-01). Do not redefine resolution; keep no-setup default (REQ-GLUE-02) explicit.
- **References:** `tools/memory.py` L151–163 (`repo_root()`); `specs/bootstrap/02-memory-cli.md §0.3`; `PRD.md` REQ-GLUE-02; `meta/integration.md` (already documents REQ-INT-03 precedence correctly)
- **Checklist:** CHECK-I20

## Fix Execution Plan

### User Decisions Required
None — all three fixes are mechanical/additive doc edits within the **authored tree only** (no `specs/` files touched, no behavior change).

### Execution Steps

#### Step 1: Remap stale `meta/security-posture.md §5.x` anchors to the authored §1/§2/§3 numbering
- **Files:** `meta/spec-addendum.md`, `meta/integration.md`, `roadmap/roadmap.md`
- **Addresses:** V-001
- **Checklist:** CHECK-I05, CHECK-I07
- **Action:** Replace each `meta/security-posture.md §5.2` → `§3` (threat model) and each `§5.1`/bare `§5` referring to tiers/negative-memory → `§1`/`§2` per referent. Concrete edits: `meta/spec-addendum.md` L28; `meta/integration.md` L97; `roadmap/roadmap.md` L20, L115, L230, and bare-§5 at L57, L73, L99, L124. After editing, open `meta/security-posture.md` and confirm the heading at each new anchor matches the referent.
- **Depends on:** none

#### Step 2: Remap stale `meta/integration.md §7.x` anchors to the authored §1–§4 numbering
- **Files:** `meta/security-posture.md`, `AGENTS.md`, `roadmap/roadmap.md`
- **Addresses:** V-002
- **Checklist:** CHECK-I05, CHECK-I07
- **Action:** Apply §7.1→§1, §7.2→§2, §7.3→§3, §7.4→§4 to every authored cross-reference to `meta/integration.md`; rewrite the bare `§7` in `AGENTS.md` L90 to `§3–§4` (or drop the section number). Concrete edits: `meta/security-posture.md` L97; `AGENTS.md` L90; `roadmap/roadmap.md` L124, L202, L204, L211, L214. Confirm each target heading in `meta/integration.md` after editing.
- **Depends on:** none

#### Step 3: Document the `PAIOS_REPO_ROOT` override in user-facing docs
- **Files:** `README.md` (required); `AGENTS.md` (optional, agent audience)
- **Addresses:** V-003
- **Checklist:** CHECK-I20
- **Action:** In `README.md` under "Run the glue (no install)", add a 1–2 sentence note: vault defaults to script-relative (`<repo>/knowledge`, no setup); optional `PAIOS_REPO_ROOT` env var redirects the repo/vault root for tests or alternate vaults. Summarize-and-link to `specs/bootstrap/02-memory-cli.md §0.3` as canonical home (do not restate the algorithm). Optionally mirror the one-liner in `AGENTS.md`'s glue section.
- **Depends on:** none

#### Step 4: Regression sweep for any remaining spec-scheme anchors in the authored tree
- **Files:** all of `meta/`, `knowledge/`, `architecture/`, `roadmap/`, `AGENTS.md`, `README.md`
- **Addresses:** V-001, V-002 (regression guard)
- **Checklist:** CHECK-I07
- **Action:** Run `grep -rnE "security-posture\.md.? §5|integration\.md.? §7"` over the authored dirs and confirm zero hits remain. NOTE: references of the form `00 §5` / `core-definitions §5` (e.g. `architecture/pillars/1-memory.md` L87, `4-model-routing.md` L50) are CORRECT — they point at `specs/bootstrap/00-core-definitions.md §5`, which exists — and must NOT be changed.
- **Depends on:** Step 1, Step 2

## Fix Progress

- Step 1: [APPLIED] 2026-06-13 — Remapped `meta/security-posture.md` §5.x → authored §2 (negative-memory floor) / §3 (threat model). Edits: meta/spec-addendum.md (§5.2→§3), meta/integration.md (§5.2 item 6→§3 item 6), roadmap/roadmap.md L20/L115/L230 (§5.2→§3), L57/L73/L99/L124 (bare §5→§2, negative-memory referent). Targets verified against security-posture headings (§1 tiers, §2 negative-memory, §3 threat model, §4 summary).
- Step 2: [APPLIED] 2026-06-13 — Remapped `meta/integration.md` §7.x → authored §1–§4. Edits: meta/security-posture.md L97 (§7.4→§4), AGENTS.md L90 (bare §7→§3–§4), roadmap/roadmap.md L124 (§7.1→§1), L202 (§7.2→§2), L204/L211 (§7.3→§3), L214 (§7.2/§7.3→§2/§3). Verified against integration headings (§1 seam, §2 future-path, §3 precedence, §4 approval).
- Step 3: [APPLIED] 2026-06-13 — Documented `PAIOS_REPO_ROOT` override in README.md "Run the glue (no install)" section (script-relative default = no setup; env var redirects vault root; summarize-and-link to 02-memory-cli.md §0.3 as canonical home). AGENTS.md mirror skipped as optional.
- Step 4: [APPLIED] 2026-06-13 — Regression sweep clean: `grep -rnE "security-posture\.md.*§5|integration\.md.*§7"` over authored tree returns zero hits. Legitimate `core-definitions §5` refs (1-memory.md L87/L124) preserved (point at 00-core-definitions.md, not authored docs). Re-verify: py_compile OK, 48/48 tests pass (no code touched — docs-only fixes).
