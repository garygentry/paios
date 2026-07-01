
## Item 002 — policy loader/validator/cache
- Shipped tools/routing_policy.json (02 §2 exact content) + ModelEntry/TierRoute/Policy
  frozen dataclasses, _policy_path/_load_policy_file/_validate_policy (S1–S5, C1–C3),
  process-lifetime cache (get_policy/_reset_policy_cache).
- Cache verified via patched Path.read_text call-counter: 2nd get_policy() = 0 reads.
- get_policy/_reset_policy_cache intentionally NOT added to __all__ (tests import directly).

## Item 003 — deterministic candidate resolution
- Added _merged_route (shallow-merge override over defaults; primary+fallback from
  override, frontier_candidate falls through when override omits it), resolve_candidates
  (ordered primary->fallback->frontier_candidate, dedup first-occurrence, enabled+known
  ids only), and _resolve_frontier (effective frontier ModelEntry or None).
- Operates on parsed TierRoutes: absent vs empty fallback are indistinguishable
  post-parse, so an override's fallback always replaces. Fine for shipped policy + all
  acceptance criteria.
- Verified against shipped policy; full tools/ suite green (175 tests, 4 skipped).

## Item 005 — audit writer & dimensions projection
- Added _eval_score (score→reliability, bool rejected, numeric-str tolerated, nested/other→None,
  never raises), _route_dimensions (fixed 5-key scalar allow-list, sorted requires_tools, never
  copies eval_history), _audit_route (explicit 11-key field-map NOT asdict; _rotate_audit then
  append; OSError swallowed to stderr — mirrors memory._audit), _finalize (single return funnel).
- All private; __all__ untouched. memory.py byte-for-byte unchanged (import-only seam).
- Note: _eval_score returns on FIRST present key (per spec code) — if 'score' present but
  non-numeric it yields None rather than falling through to 'reliability'.
