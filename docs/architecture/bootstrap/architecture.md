# Bootstrap — Architecture

This describes how `tools/memory.py` is built and **why** it is built that way. The design
goal is a dependency-free, invocation-independent proof that the `knowledge/` conventions are
*agent-actionable* — checkable by a tool, not just readable by a human.

## Shape of the module

`tools/memory.py` is one file with three layers:

1. **Data types & constants** — `NoteType`, `SensitivityTier`, `ParsedNote`, `Violation`,
   `VerifyResult`, and the convention constants (`STATUS_TAGS`, `FOLDER_STATUS`,
   `EXEMPT_FOLDERS`, `RECALL_FOLDERS`). These mirror `specs/bootstrap/00-core-definitions.md §6`
   inline — a single file has no internal package to import them from.
2. **Pure functions** — `slug`, `parse_note`, `extract_h1`, and the testable core
   `verify_note`. These do no console I/O and are the unit-test surface.
3. **Command handlers + CLI wiring** — `cmd_capture`, `cmd_recall`, `cmd_verify`, the argparse
   `build_parser`, and `main`. These read args, call the pure core, and print.

The split matters: `verify_note(path) -> VerifyResult` is a pure decision function, and
`cmd_verify` is a thin presenter over it. Tests assert on `VerifyResult.violations` directly,
without parsing console output.

## Design decisions

### 1. Single file, standard library only

No YAML parser, no third-party dependency, no install step (REQ-GLUE-02). The frontmatter
schema is *flat* by design — `key: value` scalars and `tags: [a, b]` lists — which a ~30-line
hand-rolled parser (`parse_note` / `_parse_frontmatter_lines`) handles completely. The cost of
a YAML dependency (install, version drift, surface area) buys nothing the flat schema needs.
This is what lets the Quick Start be "just run it."

### 2. Script-relative vault resolution, with one override

`repo_root()` returns `$AI_OS_REPO_ROOT` if set, otherwise the parent of `tools/`
(`SCRIPT_DIR.parent`). So `python3 tools/memory.py ...` finds the same `knowledge/` vault no
matter the current working directory — the CLI is invocation-directory independent. The
optional `AI_OS_REPO_ROOT` env var is the single seam that lets the test suite (and advanced
multi-vault use) redirect the root to a temp directory. There are no hardcoded absolute paths.

### 3. `verify` *is* the SC-3 predicate

Success Criterion SC-3 requires the convention contract to be **agent-actionable**: a tool can
decide conformance with no human judgment. `verify_note` is that decision. It returns a stable,
machine-readable `ViolationCode` per failed check, and `cmd_verify` exits `1` on any violation,
`0` when clean. The check order is fixed (`_VERIFY_CHECK_ORDER`) so output is deterministic, and
`verify` enumerates **all** violations rather than stopping at the first — an agent fixing a note
sees the whole list in one pass.

### 4. No `title:` frontmatter field — the H1 is canonical

A note's title lives in exactly one place: its H1 heading. The filename is `slug(H1)`. Because
`capture` derives the filename from `slug(--title)` and writes `--title` as the H1, and `verify`
re-checks `slug(H1) == filename`, identity is computed by **one** function (`slug`) on both the
write and check sides. A duplicated `title:` field would create a second source of truth that
could drift; omitting it makes drift impossible.

### 5. Exempt folders skip verification

`sources/` and `maps/` (`EXEMPT_FOLDERS`) hold provenance documents and maps-of-content, not
lifecycle notes. `verify` short-circuits to `exempt` (exit 0) for anything under them, and the
folder↔status invariant does not apply. `recall`, by contrast, still walks them — provenance is
worth recalling even though it is not lifecycle-managed.

### 6. The folder↔status invariant

`FOLDER_STATUS` encodes which `status/*` tags each lifecycle folder admits: `inbox/` →
`status/seed`; `notes/` → `status/{developing,stable,open}`; `archive/` → `status/archived`. A
note whose status tag is illegal for its folder fails with `FOLDER_STATUS`. This is what keeps a
note's physical location and its lifecycle state from contradicting each other.

### 7. A total parser, so recall never aborts

`parse_note` is total: it only raises `OSError` (unreadable file), and otherwise always returns
a `ParsedNote` — using `parse_error` to record a malformed/unterminated frontmatter block rather
than throwing. `recall` turns an unreadable note into a `ParsedNote` with `parse_error` set, then
skips any error note with a stderr warning. One bad note never aborts a vault-wide recall.

### 8. Exit-code taxonomy

| Code | Meaning |
|------|---------|
| `0` | Success — note written, recall ran (matches or not), or note verified clean/exempt. |
| `1` | Domain error — `capture` empty slug or no-overwrite collision; `verify` found ≥1 violation. |
| `2` | Usage error — argparse rejects bad/missing arguments or an invalid `--type` choice (argparse exits before `main` returns). |

## Data flow

```mermaid
graph TD
  subgraph capture
    A[--title, --type, body] --> B["slug(title)"]
    B --> C{empty slug?}
    C -->|yes| C1[exit 1]
    C -->|no| D{inbox/slug.md exists?}
    D -->|yes| D1[exit 1: no overwrite]
    D -->|no| E[render frontmatter + H1 + body]
    E --> F[write knowledge/inbox/slug.md → exit 0]
  end
  subgraph recall
    G[query + filters] --> H["walk RECALL_FOLDERS, parse_note each"]
    H --> I{parse_error?}
    I -->|yes| I1[warn to stderr, skip]
    I -->|no| J{passes tag/type/status filters?}
    J -->|no| J1[skip]
    J -->|yes| K{query substring in title+tags+body?}
    K -->|yes| L["print path  [type, status]"]
  end
  subgraph verify
    M[note_path] --> N{exempt folder?}
    N -->|yes| N1[print exempt → exit 0]
    N -->|no| O["verify_note: run §1.3 checks"]
    O --> P["print ✓/✗ per check"]
    P --> Q{any violation?}
    Q -->|yes| Q1[exit 1]
    Q -->|no| Q2[exit 0 = SC-3 PASS]
  end
```

## Testing architecture

`tools/test_memory.py` (48 tests, stdlib `unittest`) builds a throwaway `knowledge/` tree under
a `tempfile.TemporaryDirectory()` and points the CLI at it via `AI_OS_REPO_ROOT` in `setUp`
(restored in `tearDown`). No test reads or writes the real vault. Coverage spans every `slug`
vector, the parser's frontmatter cases, `capture` (including empty-slug and no-overwrite), each
of the nine `ViolationCode`s, recall filters/matching/empty-vault, and the 0/1/2 exit-code
taxonomy. See `specs/bootstrap/06-testing-strategy.md` for the strategy and
[api-reference.md](./api-reference.md) for the surface under test.

## Related

- [API Reference](./api-reference.md) — exact signatures, flags, and ViolationCodes
- [Integration Guide](./guides/integration.md) — running, overriding the vault root, extending verify
- [architecture/pillars/1-memory.md](../../../architecture/pillars/1-memory.md) — the memory pillar and its forward Build Plan (FTS5 recall, vector recall, MCP exposure)
- `specs/bootstrap/00-core-definitions.md` / `02-memory-cli.md` — the design contract this implements
