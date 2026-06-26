
## Item 001 (foundation seam) — learnings

- Adding `import semantic` to memory.py breaks the **static** ImportHygieneTest
  immediately (it AST-scans regardless of whether semantic.py exists yet). Item 001
  therefore had to add `"semantic"` to that test's `allowed` set NOW to keep the suite
  green — item 004 later reworks it into the full per-file dict. `semantic` is a local
  sibling module, not a third-party import, so this does not violate the stdlib-pure rule.
- The seam uses `import semantic` (no `tools.`); tests run with `tools/` effectively on
  the path. At item-001 time semantic.py does not exist, so the seam resolves to
  `semantic = None` via the `except Exception` branch — verified.
- Carrier types placed right after `RankedHit` so `FusionResult.hits: list["RankedHit"]`
  resolves (string annotation; `from __future__ import annotations` is already active).
