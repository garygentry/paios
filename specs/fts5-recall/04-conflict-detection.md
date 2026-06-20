# 04 — Conflict Detection (fts5-recall)

> Feature: `fts5-recall` · Based on PRD v1, tech-spec v1 · Forge implementation spec
>
> The conflict-flagging stage of recall: how `_detect_conflicts` annotates a ranked
> result set so that two notes which disagree are **both returned, both flagged, never
> merged** (REQ-QUAL-02). Binds to the shared types, constants, and accessors in
> [00-core-definitions.md](00-core-definitions.md); is invoked by the recall pipeline in
> [03-recall-and-ranking.md](03-recall-and-ranking.md); is exercised by the eval harness in
> [05-eval-and-seed-corpus.md](05-eval-and-seed-corpus.md). All code is **Python 3
> stdlib-only** (C-1/SC-8) and lives in the single file `tools/memory.py`.
>
> This is the **OQ-3-sensitive** logic. OQ-3 (can reliable conflict *detection* ship in v1?)
> resolves to **kept in v1** (tech-spec §3.7, §12): a **deterministic explicit floor** is the
> contract the eval relies on, with an **advisory heuristic** layered on top. Because the
> eval's pass/fail (REQ-EVAL-02) anchors on the floor, the heuristic can be tightened or
> dropped to floor-only **without changing the eval contract** (tech-spec §3.7 risk note).

## 1. Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-QUAL-02 | Contradictory notes returned BOTH, flagged, never merged | 2, 3, 4 |
| OQ-3 (resolved: kept in v1) | Conflict flagging achievable in v1 via floor + heuristic | 2, 3, 5.2 |
| SC-5b | Seed conflict pair returns both notes flagged as a disagreement | 2.1–2.3, 5.3 |
| REQ-EVAL-02 (dependency) | Deterministic pass/fail — floor is fully deterministic | 2, 3.4 |
| REQ-MAINT-01 (dependency) | Floor = stable contract; heuristic = volatile detail | 3.4 |

The floor (§2) covers REQ-QUAL-02 / SC-5b deterministically; the heuristic (§3) is an
advisory augmentation that **must not** be the basis for any eval pass/fail.

## 2. `_detect_conflicts` — entry point and the explicit floor (deterministic)

`_detect_conflicts` operates **over the ranked result set after ranking** (called from the
[03-recall-and-ranking.md](03-recall-and-ranking.md) pipeline, see §4). It **never reorders,
drops, or merges** hits — it returns a list of the **same length, in the same order**, with
zero or more conflict markers added to the `markers` tuple of affected `RankedHit`s. Because
`RankedHit` is `@dataclass(frozen=True)` (00 §3), "adding a marker" means returning a
**replacement** `RankedHit` (via `dataclasses.replace`) whose `markers` tuple is extended.

```python
def _detect_conflicts(ranked: list[RankedHit]) -> list[RankedHit]:
    """Flag contradictory notes within a ranked result set (REQ-QUAL-02, SC-5b).

    Two layers run over the SAME result set (never the whole vault — only the notes
    actually returned by this query can be co-flagged):

      • Explicit floor (§2.x, DETERMINISTIC): for every co-returned pair linked by a
        ``conflicts-with`` wikilink (either direction), add MARKER_CONFLICT to BOTH.
        This is the layer the eval's pass/fail relies on (REQ-EVAL-02).

      • Heuristic (§3.x, ADVISORY): among DURABLE-tier hits only, co-returned pairs that
        share a theme/up: topic AND carry an opposition cue get MARKER_POSSIBLE_CONFLICT
        on BOTH. Best-effort; never a basis for eval pass/fail.

    The result set is returned with the SAME hits in the SAME order; only ``markers`` is
    extended. Both members of any flagged pair stay as separate hits — recall never merges
    or chooses between contradictory notes (REQ-QUAL-02).

    A hit may carry BOTH markers if a pair is flagged by the floor AND independently meets
    the heuristic; the floor marker takes display precedence (§4). Markers are deduplicated
    and order-stable (§2.4).

    Args:
        ranked: The scored, ordered result set from ``_rank_hits`` (spec 03 §5). Each
            ``RankedHit.hit`` carries the manifest metadata (``conflicts_with``, ``tags``,
            ``theme``, ``status``, ``path``, ``title``) needed here.

    Returns:
        A new list, same length and order as ``ranked``, with MARKER_CONFLICT /
        MARKER_POSSIBLE_CONFLICT added to the relevant hits' ``markers`` tuples.

    Raises:
        Never raises. A hit with malformed/unresolvable conflict metadata is left
        unflagged rather than aborting recall (REQ-RECALL-05 graceful posture).
    """
```

### 2.1 Floor data source — the `conflicts-with` wikilink

The floor reads the **`conflicts-with`** frontmatter field, already parsed and carried on
each hit as `Hit.conflicts_with` (00 §3) and extracted by `_note_conflicts_with` at index
time (00 §2.2). That accessor returns the **inner target text** of the wikilink with the
`[[ ]]` already stripped (e.g. `"routing-policy-b"`), or `None`. This document does **not**
re-parse frontmatter; it consumes `Hit.conflicts_with`.

The link is **directional in the data** (only one note need declare it) but **bidirectional
in effect**: if note A declares `conflicts-with: "[[B]]"`, the pair {A, B} is flagged even
if B declares nothing. Either declaration (A→B or B→A) — or both — produces exactly one
flagged pair.

### 2.2 `_resolve_conflict_target` — resolving a wikilink to a returned hit

The target text (`"routing-policy-b"`) must be resolved to a **specific hit in the current
result set**. A pair is flagged **only when both members are present in `ranked`** — a note
that conflicts with something *not in this result set* is not flagged (there is no second
hit to return alongside it; REQ-QUAL-02 is about co-returned contradictions).

Resolution matches the target against each candidate hit by two deterministic keys, in this
fixed order:

1. **`slug(H1)`** — `slug(hit.title)` (the canonical identity; `slug` is `memory.py` L188,
   confirmed algorithm: lowercase → non-alphanumeric runs to `-` → strip `-`).
2. **filename stem** — the basename of `hit.path` without the `.md` extension.

The target itself is normalized once with the **same `slug()`** so that a hand-written
`conflicts-with: "[[Routing Policy B]]"` and a slug-form `"[[routing-policy-b]]"` both
resolve identically. The filename stem is also `slug()`-normalized before comparison so a
target resolves whether the author wrote the title form or the file-stem form. A self-match
(target resolves to the declaring hit itself) is **ignored** (a note never conflicts with
itself).

```python
def _resolve_conflict_target(target: str, ranked: list[RankedHit]) -> RankedHit | None:
    """Resolve a conflicts-with target to a hit in the current result set, or None.

    Matching is deterministic and case/punctuation-insensitive via ``slug`` (memory.py
    L188). The target is matched against each hit by, in order:
        1. slug(hit.title)             — canonical slug identity
        2. slug(<filename stem of hit.path>)  — the note's file basename, slugged

    Args:
        target: The inner wikilink text from ``_note_conflicts_with`` (``[[ ]]`` already
            stripped), e.g. ``"routing-policy-b"`` or ``"Routing Policy B"``.
        ranked: The current result set (only co-returned notes are candidates).

    Returns:
        The matching RankedHit, or None if the target is not present in this result set
        (then no pair is formed and nothing is flagged — REQ-QUAL-02 needs both members).
        Returns the FIRST match in result order if (pathologically) two hits share a slug;
        slug uniqueness is a vault invariant (bootstrap 00 §4.1), so this is deterministic.

    Notes:
        A target that resolves to its own declaring hit must be discarded by the caller
        (no self-conflict). Returns None on empty/whitespace target.
    """
    if not target or not target.strip():
        return None
    want = slug(target)
    if not want:
        return None
    for rh in ranked:
        title = rh.hit.title or ""
        if title and slug(title) == want:
            return rh
    for rh in ranked:
        stem = rh.hit.path.rsplit("/", 1)[-1]
        if stem.endswith(".md"):
            stem = stem[:-3]
        if slug(stem) == want:
            return rh
    return None
```

> Note: the title pass is run fully before the stem pass so that a canonical H1/slug match
> always wins over an incidental filename-stem collision — deterministic precedence for the
> eval.

### 2.3 Floor algorithm (the SC-5b contract)

```python
# Inside _detect_conflicts — explicit floor pass (deterministic).
floor_flagged: set[int] = set()          # indices into `ranked` to mark MARKER_CONFLICT
for i, rh in enumerate(ranked):
    target = rh.hit.conflicts_with        # already the stripped inner text (00 §2.2)
    if not target:
        continue
    other = _resolve_conflict_target(target, ranked)
    if other is None or other is rh:      # not co-returned, or self-link → no pair
        continue
    j = ranked.index(other)
    floor_flagged.add(i)
    floor_flagged.add(j)                  # BOTH members — bidirectional effect (§2.1)
```

Properties (these are the **deterministic guarantees** the eval depends on, §3.4):

- **Both-or-neither:** a floor pair adds `MARKER_CONFLICT` to **both** indices or to neither
  (when the partner is absent). Recall never flags one side of a known conflict alone.
- **Direction-independent:** flagging is identical whether A declares the link, B declares
  it, or both do — `floor_flagged` is a set, so a double declaration yields one flagged pair.
- **Result-set-bounded:** only notes in `ranked` participate. The same conflict pair, if a
  query returns only one of them, produces **no** flag (and no fabricated second hit).
- **Tier-agnostic:** the floor applies to **any** returned hit regardless of folder/status —
  an explicit `conflicts-with` is an author assertion and is always honored. (The heuristic,
  §3, is the tier-restricted layer.)

### 2.4 Marker application (frozen-dataclass update, dedup, precedence)

After both passes (§2.3 floor and §3 heuristic) compute their index sets, markers are
applied once, order-stably:

```python
import dataclasses

out: list[RankedHit] = []
for i, rh in enumerate(ranked):
    new_markers: list[str] = list(rh.markers)        # preserves existing [stale]/[aged]
    if i in floor_flagged and MARKER_CONFLICT not in new_markers:
        new_markers.append(MARKER_CONFLICT)
    if i in heuristic_flagged and MARKER_POSSIBLE_CONFLICT not in new_markers:
        new_markers.append(MARKER_POSSIBLE_CONFLICT)
    out.append(dataclasses.replace(rh, markers=tuple(new_markers)))
return out
```

- Existing markers (`MARKER_STALE`, `MARKER_AGED` from 03 §5) are **preserved** — conflict
  detection only **adds**.
- A hit may legitimately carry **both** `MARKER_CONFLICT` and `MARKER_POSSIBLE_CONFLICT`
  (floor pair that also meets the heuristic). Display precedence is handled at render time
  (§4): the stronger `⚠ conflict` is shown and `⚠ possible conflict` suppressed for the same
  hit, but **both strings remain in the `--json` `markers` array** for machine consumers.
- Marker append order is deterministic (floor before heuristic), so `--json` output is
  byte-stable for the eval.

## 3. Heuristic — advisory augmentation (durable-tier, shared-topic, opposition cue)

The heuristic flags `MARKER_POSSIBLE_CONFLICT` on pairs that *look* contradictory but carry
no explicit `conflicts-with` link. It is **advisory** — the operator judges — and is
deliberately bounded to limit false positives (tech-spec §3.7 risk). It is **never** a basis
for eval pass/fail (§3.4).

### 3.1 Gate (a): durable-tier eligibility

Only **DURABLE-tier** hits are heuristic-eligible. A hit is durable-tier iff:

- its `folder` is `notes/` — i.e. `hit.path` starts with `"knowledge/notes/"`; **and**
- its `status` is `status/stable` **or** `status/open`.

`inbox/`/`archive/` hits, `status/seed`/`developing`/`archived` hits, and exempt-folder
(`sources/`/`maps/`) hits are **excluded** from the heuristic. (`status` is the first
`status/*` tag via `_first_status`, already on `Hit.status`.) Rationale: durable notes are
curated claims; transient/superseded notes generate noise (tech-spec §3.7).

```python
def _is_durable_tier(hit: Hit) -> bool:
    """True iff the hit is a durable-tier note eligible for the conflict heuristic (§3.1).

    Durable-tier == in ``knowledge/notes/`` AND status is ``status/stable`` or
    ``status/open``. Anything else (inbox/archive/exempt folders; seed/developing/archived
    status) is excluded to bound false positives (tech-spec §3.7).
    """
    return hit.path.startswith("knowledge/notes/") and hit.status in (
        "status/stable", "status/open",
    )
```

### 3.2 Gate (b): shared topic

Two durable-tier hits share a topic iff they share **at least one `theme/*` tag** OR they
declare the **same `up:` MOC**. The `theme` check uses the delimiter-bounded `Hit.theme`
string (00 §3/§6, form `"|theme/x|theme/y|"`): they share a theme iff the intersection of
their parsed `theme/*` members is non-empty.

The `up:` MOC is a frontmatter field parsed by `parse_note` (`memory.py`; `up:` is preserved
as a scalar string, same mechanism noted in the dispatch brief). It is **not** currently a
column in the manifest schema (00 §4). This document therefore specifies the topic gate on
the data that **is** available on `Hit` — `theme` — and records the `up:` arm as a
**schema-dependent extension**:

> **WARNING / verify-before-implement:** `Hit`/`manifest` (00 §3/§4) do **not** carry an
> `up` field today. To honor the "same `up:` MOC" arm of the topic gate (tech-spec §3.7),
> the implementer must EITHER (i) add an `up` column to `manifest` + an `up` field to
> `IndexRow`/`Hit` (an additive change to 00 §3/§4, coordinated with
> [02-index-store.md](02-index-store.md)), OR (ii) ship the heuristic with
> the **`theme/*`-only** topic gate in v1 and defer the `up:` arm. The `theme/*` arm is
> sufficient for the seed conflict pair (which shares a `theme/*` tag — tech-spec §4 data
> model, eval seed) and for SC-5b (which the floor satisfies regardless). The `up:` arm is
> an advisory enhancement; its absence does not affect any eval pass/fail.

```python
def _shared_topic(a: Hit, b: Hit) -> bool:
    """True iff two hits share a theme/* tag (or the same up: MOC, if available) (§3.2)."""
    themes_a = {t for t in a.theme.split(TAG_DELIM) if t.startswith("theme/")}
    themes_b = {t for t in b.theme.split(TAG_DELIM) if t.startswith("theme/")}
    if themes_a & themes_b:
        return True
    # up: arm — only when an `up` attribute is present on Hit (see WARNING above).
    up_a = getattr(a, "up", None)
    up_b = getattr(b, "up", None)
    return bool(up_a) and up_a == up_b
```

### 3.3 Gate (c): the opposition cue (Q-T2 — testable grammar)

A shared-topic durable pair is flagged only if it carries an **opposition cue**. The cue is
defined concretely and testably so the heuristic is reproducible (tech-spec §3.7, Q-T2). The
v1 grammar:

**Structured claim/decision line.** A note body MAY contain a single-line directive of the
form:

```
claim: <value>
decision: <value>
```

parsed by this regex against each body line (case-insensitive key, value = trimmed remainder):

```python
_CLAIM_LINE_RE = re.compile(r"(?im)^\s*(claim|decision)\s*:\s*(?P<value>.+?)\s*$")

def _claim_value(body: str) -> str | None:
    """Return the slug-normalized value of the first ``claim:``/``decision:`` body line, or None.

    Grammar (Q-T2, v1): a line ``claim: <value>`` or ``decision: <value>`` (case-insensitive
    key). The first such line wins. The value is normalized with ``slug`` so cosmetic
    differences (case, punctuation, spacing) do not register as opposition (§3.3).
    """
    m = _CLAIM_LINE_RE.search(body)
    if not m:
        return None
    return slug(m.group("value")) or None
```

Two notes carry an **opposition cue** iff:

- **both** declare a `claim:`/`decision:` value **and those normalized values DIFFER**
  (`_claim_value(a) != _claim_value(b)`, both non-`None`); **or**
- a **negation marker** holds between them: one note's claim value equals the other's
  prefixed by a negation token (`not-`, `no-`, `never-`) or one body contains an explicit
  `contradicts: <slug>` / `refutes: <slug>` line resolving (via `slug`) to the other note's
  identity. (The negation arm is the looser, higher-risk half; it is **gated behind the same
  durable+shared-topic constraints** and is the first thing to drop if the heuristic is
  noisy — §3.4.)

> **Body availability:** the claim/decision/negation scan needs the note **body**, which is
> indexed in `notes_fts.body` but is **not** a field on `Hit` (00 §3). Two implementation
> options, equivalent for this spec: (i) the ranker/search stage carries the body forward on
> a transient field, or (ii) `_detect_conflicts` re-reads the two candidate notes' bodies via
> `parse_note(path)` **only for the small set of durable-tier shared-topic pairs** (bounded
> work — durable-tier hits in a single result page). Option (ii) keeps `Hit` unchanged and is
> preferred; it touches the vault **read-only** (REQ-SEC-03). Record whichever is chosen in
> [02-index-store.md](02-index-store.md) / [03-recall-and-ranking.md](03-recall-and-ranking.md).

```python
_NEG_PREFIXES = ("not-", "no-", "never-")

def _opposition_cue(a_claim: str | None, b_claim: str | None) -> bool:
    """True iff two notes' claim/decision values oppose (§3.3). Both must be present.

    Opposition == differing non-None claim values, OR one value is the negation-prefixed
    form of the other. Cosmetic-only differences do NOT count (values are slug-normalized
    by ``_claim_value``).
    """
    if not a_claim or not b_claim:
        return False
    if a_claim == b_claim:
        return False
    for p in _NEG_PREFIXES:
        if a_claim == p + b_claim or b_claim == p + a_claim:
            return True
    return True   # both present, slug-normalized, and differ
```

### 3.4 Heuristic algorithm and the determinism boundary

```python
# Inside _detect_conflicts — heuristic pass (ADVISORY; never an eval pass/fail basis).
heuristic_flagged: set[int] = set()
durable = [(i, rh) for i, rh in enumerate(ranked) if _is_durable_tier(rh.hit)]
for x in range(len(durable)):
    i, ra = durable[x]
    for y in range(x + 1, len(durable)):
        j, rb = durable[y]
        if not _shared_topic(ra.hit, rb.hit):
            continue
        if _opposition_cue(_claim_value(_body_of(ra.hit)),
                           _claim_value(_body_of(rb.hit))):
            heuristic_flagged.add(i)
            heuristic_flagged.add(j)   # BOTH members (REQ-QUAL-02)
```

(`_body_of` is the body-access shim from the §3.3 note — re-read via `parse_note` or a
carried field.) The pair iteration is **deterministic** (result-order indices, ascending
pairs), so even the advisory layer is reproducible.

**Determinism / precision contract (this is the OQ-3 / REQ-EVAL-02 guarantee):**

| Layer | Flagged when… | NOT flagged when… | Eval role |
|---|---|---|---|
| **Floor** (`MARKER_CONFLICT`) | both members of a `conflicts-with` pair are in the result set | partner absent from result set; self-link; no `conflicts-with` field | **Pass/fail anchor** (deterministic — REQ-EVAL-02, SC-5b) |
| **Heuristic** (`MARKER_POSSIBLE_CONFLICT`) | both durable-tier (notes/, stable/open) **and** share a `theme/*` (or `up:`) **and** opposition cue | either non-durable; no shared topic; same/absent claim values | **Advisory only** — never asserted as pass/fail |

Stability statement for the eval (spec 05): the **floor fires deterministically** on the
seed conflict pair whenever a query returns both notes, independent of the heuristic. The
eval's conflict criterion (REQ-EVAL-02) MUST assert on `MARKER_CONFLICT` presence (the
floor), MAY observe `MARKER_POSSIBLE_CONFLICT` informationally, and MUST NOT make a
pass/fail turn on the heuristic.

**Precision / false-positive RISK (tech-spec §3.7, accepted by operator).** A content-based
heuristic is inherently imprecise: it can **miss** a real disagreement (no structured
`claim:` line) and **false-flag** co-tagged notes that merely discuss the same theme without
opposing it. Mitigations applied here: (1) **durable-tier gate** (§3.1) excludes transient
noise; (2) **shared-topic gate** (§3.2) excludes unrelated pairs; (3) **slug-normalized
claim equality** (§3.3) suppresses cosmetic-only "differences"; (4) the heuristic emits a
**distinct, weaker** marker (`possible-conflict` → `⚠ possible conflict`) so the operator
sees its advisory nature. **Escape hatch (REQ-MAINT-01, volatile):** the heuristic can be
**tightened** (e.g. require the structured-claim arm, drop the negation arm) or **dropped to
floor-only** with **zero change to the eval contract** — the eval anchors on the floor. The
floor is the **stable principle**; the heuristic grammar is a **volatile implementation
detail**.

**Q-T2 (open, deferred to implementation — tech-spec §12).** The exact opposition-cue
grammar (`claim:`/`decision:` line vs. negation marker, and the negation token set) is to be
**finalized against the real seed conflict pair** so the heuristic stays deterministic on
known data. The §3.3 grammar is the v1 starting point; the seed pair already declares the
explicit floor (`conflicts-with`), so finalizing Q-T2 never gates SC-5b.

## 4. Interaction with ranking and output

- **Call site:** `_detect_conflicts(ranked)` is invoked in the
  [03-recall-and-ranking.md](03-recall-and-ranking.md) `cmd_recall` pipeline **after**
  `_rank_hits` and **before** rendering: `… → _rank_hits → _detect_conflicts → render`
  (matches the helper inventory in [01-architecture-layout.md](01-architecture-layout.md) §3).
  It runs on the already-ordered list and **preserves order and length** — ranking decides
  position; conflict detection only annotates.
- **No reorder, no merge, no drop (REQ-QUAL-02):** both members of every flagged pair remain
  as **separate hits** in their ranked positions. Recall never collapses contradictory notes
  into one answer or chooses between them.
- **Human render (03 §8):** markers append to the hit header. `MARKER_CONFLICT` renders as
  `⚠ conflict`; `MARKER_POSSIBLE_CONFLICT` renders as `⚠ possible conflict`. When a hit
  carries **both**, the human view shows only the stronger `⚠ conflict` (precedence: floor >
  heuristic). `[stale]`/`[aged]` markers render alongside, unaffected.
- **Machine render (`--json`, 03 §8 / 00 §3):** the `markers` array carries the **raw
  constant strings** (`"conflict"`, `"possible-conflict"`) — **both** are present if both
  apply (no precedence collapse in JSON), so a script sees the full picture. Key set is
  unchanged: `{path, title, snippet, type, status, created, score, markers}`.

Example (human, the seed conflict pair co-returned):

```
knowledge/notes/routing-policy-a.md  — Routing Policy A  [status/stable] ⚠ conflict
    …prefer the «direct» path for all egress…
knowledge/notes/routing-policy-b.md  — Routing Policy B  [status/stable] ⚠ conflict
    …never use the direct path; route through the «proxy»…
```

Example (`--json` fragment, same pair):

```json
[
  {"path": "knowledge/notes/routing-policy-a.md", "title": "Routing Policy A",
   "status": "status/stable", "markers": ["conflict"], "...": "..."},
  {"path": "knowledge/notes/routing-policy-b.md", "title": "Routing Policy B",
   "status": "status/stable", "markers": ["conflict"], "...": "..."}
]
```

## 5. Dependencies, edge cases, and verification

### 5.1 Dependencies

- **Implemented first:** [00-core-definitions.md](00-core-definitions.md) — provides
  `RankedHit`, `Hit`, `_note_conflicts_with` (00 §2.2), `MARKER_CONFLICT`,
  `MARKER_POSSIBLE_CONFLICT`, `TAG_DELIM`, the delimiter-bounded `tags`/`theme` form (00 §6),
  and the frozen-dataclass convention.
- **Binds to existing `memory.py`:** `slug` (L188), `extract_h1` (L340, for title→slug
  identity), `_first_status` (L627, status already on `Hit.status`), `parse_note` (for the
  optional body re-read of §3.3). No change to these functions.
- **Used by:** [03-recall-and-ranking.md](03-recall-and-ranking.md) — calls
  `_detect_conflicts` in the recall pipeline after ranking, owns rendering of the marker
  strings, and (if option (i) of §3.3 is chosen) carries body text forward.
- **Possible additive schema touch:** the `up:` topic arm (§3.2) needs an `up` field on
  `IndexRow`/`Hit`/`manifest` — coordinate with
  [02-index-store.md](02-index-store.md) if implemented; otherwise ship
  `theme/*`-only.
- **Exercised by:** [05-eval-and-seed-corpus.md](05-eval-and-seed-corpus.md) — the conflict
  criterion asserts on the floor (`MARKER_CONFLICT`) over the seed conflict pair (SC-5b);
  the near-miss seed note (co-tagged, same claim) asserts NO false flag.

### 5.2 Edge cases (all handled without raising — REQ-RECALL-05 posture)

- **Partner not returned:** `conflicts-with` target absent from the result set → no pair, no
  flag (§2.2). The single returned note is not flagged (nothing to disagree with here).
- **Self-link:** `conflicts-with` resolves to the declaring hit → ignored (§2.2/§2.3).
- **Dangling/typo target:** `_resolve_conflict_target` returns `None` → no flag, no error.
- **Both declare the link:** one flagged pair (set semantics, §2.3) — no double-marking.
- **Empty result set / single hit:** floor and heuristic loops are no-ops; returns the input
  list unchanged (modulo identity — same hits, same order).
- **Hit with no title (None H1):** floor falls through to the filename-stem match (§2.2);
  heuristic still runs (topic/claim are body/tag-based).
- **Heuristic with no `claim:` line:** `_claim_value` returns `None` → `_opposition_cue` is
  `False` → no false flag (a shared theme alone never flags).

### 5.3 Verification checklist

- [ ] **Floor always fires on the seed conflict pair:** a query returning both seed conflict
  notes adds `MARKER_CONFLICT` to **both** `RankedHit`s, in both human (`⚠ conflict`) and
  `--json` (`"conflict"`) output (SC-5b, REQ-QUAL-02).
- [ ] **Floor is bidirectional:** flagging is identical when only A declares
  `conflicts-with: "[[B]]"`, only B declares it, or both do.
- [ ] **Floor is result-set-bounded:** a query returning only ONE of the conflict pair adds
  **no** conflict marker (no fabricated partner).
- [ ] **Both-or-neither:** no test ever observes exactly one member of a `conflicts-with`
  pair flagged while the co-returned partner is unflagged.
- [ ] **No reorder / no merge:** `len(_detect_conflicts(r)) == len(r)` and the path order is
  unchanged; both conflict notes appear as separate hits (REQ-QUAL-02).
- [ ] **Heuristic fires on shared-theme + opposing-claim:** two durable-tier (`notes/`,
  `status/stable`) notes sharing a `theme/*` tag with **differing** `claim:` values get
  `MARKER_POSSIBLE_CONFLICT` on both.
- [ ] **NO false flag on the near-miss:** two notes co-tagged with the **same** `theme/*`
  but with the **same** (or absent) `claim:` value get **no** conflict marker of either kind
  (precision guard, tech-spec §3.7 / spec 05 near-miss case).
- [ ] **Heuristic tier gate:** an `inbox/`/`archive/` or `status/seed` pair meeting the
  topic+cue conditions is **not** heuristic-flagged.
- [ ] **Marker preservation & dedup:** `[stale]`/`[aged]` markers survive; no duplicate
  conflict marker; a floor+heuristic hit carries both strings in `--json` but only
  `⚠ conflict` in human output.
- [ ] **Determinism:** repeated runs over identical input yield byte-identical `markers`
  ordering (floor-before-heuristic append order), so the eval (spec 05) is stable.
- [ ] **Never raises:** malformed/dangling/self `conflicts-with` and missing-body cases
  return the list intact without error.
