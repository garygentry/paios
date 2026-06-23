# Bootstrap — Integration Guide

How to use `tools/memory.py` in practice: running the glue, pointing it at another vault,
calling `verify` from a harness or CI, and extending it without breaking the SC-3 contract.

## Running the glue

No install, no virtualenv, no dependencies — stdlib Python 3 only. From anywhere in the repo:

```bash
python3 tools/memory.py capture --type capture --title "An idea" "Body text"
python3 tools/memory.py recall "idea"
python3 tools/memory.py verify knowledge/inbox/an-idea.md
```

The vault is resolved relative to the script, so the current working directory does not matter.

### When to use the glue

- You want to capture a note that is **guaranteed conformant** without memorizing the
  frontmatter rules — `capture` builds the required core for you.
- You want a fast keyword/tag/type/status lookup across the vault — `recall`.
- You want a yes/no, machine-readable conformance check on a note — `verify`.

### When *not* to use it

- For semantic or ranked search. `recall` is a deterministic case-insensitive **substring**
  scan, not relevance-ranked retrieval. Better recall (local FTS5, then vector search, then MCP
  exposure) is the forward Build Plan in
  [architecture/pillars/1-memory.md](../../../../architecture/pillars/1-memory.md), not part of bootstrap.
- To enforce data sensitivity. `SensitivityTier` is documented but un-enforced here; the glue
  does not read a `sensitivity:` field. See [meta/security-posture.md](../../../../meta/security-posture.md).
- To edit existing notes. `capture` refuses to overwrite (exit `1`); editing is a manual /
  future-tooling concern.

## Pointing the glue at another vault

By default the vault is `<repo>/knowledge`. Set **`PAIOS_REPO_ROOT`** to redirect the repo root
(and therefore the vault) somewhere else — the test suite uses this to run against a throwaway
temp vault so it never touches the real `knowledge/` tree:

```bash
# Run capture/recall/verify against a scratch vault
export PAIOS_REPO_ROOT=/tmp/scratch-vault
mkdir -p "$PAIOS_REPO_ROOT/knowledge/inbox"
python3 tools/memory.py capture --type capture --title "Scratch" "isolated from the real vault"
python3 tools/memory.py recall "scratch"
unset PAIOS_REPO_ROOT
```

This is the only configuration knob. The resolution rules live in
`specs/bootstrap/02-memory-cli.md §0.3`.

## Verifying notes from a harness or CI

`verify` is the machine form of SC-3: exit `0` = conformant, exit `1` = at least one violation,
exit `2` = usage error. That makes it directly usable as a gate.

```bash
# Verify every lifecycle note; fail the run if any note violates the contract.
# (sources/ and maps/ are exempt and report "exempt", exit 0.)
fail=0
while IFS= read -r note; do
  python3 tools/memory.py verify "$note" >/dev/null || fail=1
done < <(find knowledge/inbox knowledge/notes knowledge/archive -name '*.md')
exit "$fail"
```

For the canonical acceptance procedure (the SC-3 smoke test), see
[meta/sc3-check.md](../../../../meta/sc3-check.md).

## Calling the API in-process

Because the tool is a plain module, you can drive it without spawning a subprocess. Put `tools/`
on `sys.path` (the test suite does this), then call `main` or the pure functions:

```python
import sys
sys.path.insert(0, "tools")
import memory

# Drive the CLI in-process; returns the exit code.
code = memory.main(["verify", "knowledge/inbox/an-idea.md"])

# Or call the pure decision core directly.
from pathlib import Path
result = memory.verify_note(Path("knowledge/inbox/an-idea.md"))
print(result.passed, [v.code for v in result.violations])
```

## Extending verify without breaking the contract

`verify`'s checks live in the pure `verify_note(path) -> VerifyResult`; `cmd_verify` is only a
presenter. To add a convention check:

1. Add a new `ViolationCode` string and append a `Violation(code, message)` in `verify_note`
   where the rule fails. Keep it a pure check (no console I/O).
2. Add the `(code, label)` pair to `_VERIFY_CHECK_ORDER` so it renders deterministically.
3. **First** update the canonical contract — `knowledge/CONVENTIONS.md` and
   `specs/bootstrap/00-core-definitions.md §1.3/§6.1` — then the code. The code enforces the
   contract; the docs are its source of truth.
4. Add a focused test in `tools/test_memory.py` asserting the new code fires (and does not fire
   on a clean note), and run `python3 -m unittest tools.test_memory`.

Keep `capture` and `verify` in lockstep: if a new rule would make a captured note fail, update
`cmd_capture`/`_render_note`/`_build_tags` so `capture` still emits conformant notes — the
"capture output always passes verify" guarantee is load-bearing.

## Related

- [README](../README.md) — overview and key concepts
- [API Reference](../api-reference.md) — flags, exit codes, ViolationCodes, Python API
- [Architecture](../architecture.md) — design decisions and data flow
- [knowledge/CONVENTIONS.md](../../../../knowledge/CONVENTIONS.md) — the convention contract verify enforces
