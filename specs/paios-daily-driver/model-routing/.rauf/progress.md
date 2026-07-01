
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

## Item 007 — core-lane harness + safety-floor classes
- Created tools/test_model_routing.py (stdlib unittest only): DiscoverNameGuardTest,
  RoutingTestCase base (dual $PAIOS_REPO_ROOT audit + $PAIOS_ROUTING_POLICY policy isolation),
  make_policy/make_task/read_audit_records/_policy_with_disabled_local helpers, and P0 classes
  SecretFloor/SensitiveApproval/ConfigValidation/FailClosedTier/SensitiveTrustedLocal/
  SecretNoContent/InputValidation. Appended test_model_routing.py to forge typeCheckCommand.
- C1-strict reconciliation (V-003): BOTH include_local=False AND _policy_with_disabled_local()
  are rejected at LOAD by item 002's C1. So ConfigValidationTest/FailClosedTierTest assert the
  load-time PolicyConfigError for the disabled-local table; SecretFloorTest proves the per-call
  SECRET backstop by driving mr._apply_egress_gate() DIRECTLY with a hosted-only ModelEntry list
  (bypassing get_policy validation) — the only way to reach the runtime no-local refusal.
- C2-strict tweak: make_policy(frontier_trusted=False) must DROP sensitive.frontier_candidate,
  else C2 (frontier_candidate must be hosted AND trusted) rejects the table at load. The
  "untrusted frontier never offered" property then manifests as a refusal, which is what the
  SC-12/SC-3 negative tests assert.
- Dropped "open" from FailClosedTierTest.BAD_TIERS: a bare str equal to a member VALUE is a
  LEGITIMATE coercion per _resolve_tier, not fail-closed. Kept None/42/"sekret"/object().
- Full suite green: 195 tests, 4 skipped (pre-existing).

## Item 008 — remaining core-lane SC/REQ classes
- Added to tools/test_model_routing.py: PublicApiTest, FallbackBoundaryTest,
  AuditCompletenessTest, AuditCoexistenceTest, PolicyEditabilityTest, DeterminismTest,
  OpenFrontierTest, ToolAccessDimensionTest, ShippedDefaultPolicyTest (does NOT subclass
  RoutingTestCase — points at real routing_policy.json), PerformanceTest. Added top-level
  imports socket/subprocess/time.
- FIX vs spec §4.8: DeterminismTest._decision_signature put dec.dimensions.items() into a
  set; requires_tools is a LIST (unhashable) -> TypeError. Coerce list values to tuple
  before building the signature tuple.
- Full suite green: 215 tests, 4 skipped (pre-existing).

## Item 009 — gated recall-integration lane + drift guard
- Appended to tools/test_model_routing.py: `_vault_importable()` (importlib.import_module,
  False on any exception), `_RECALL_AVAILABLE`, and two @skipUnless-gated classes:
  RecallToolDriftGuardTest (TQ-1: mr.RECALL_TOOL_NAME == mcp_vault_server.RECALL_TOOL_NAME)
  and RecallIntegrationTest (SC-8/REQ-RECALL-02).
- RecallIntegrationTest: route() a recall-tool task -> ROUTED to a tools:true model; then the
  HARNESS (not route()) exercises retrieval via memory.recall(query) — NOT handle_recall (its
  scope re-check at mcp_vault_server.py:407 drops the fresh knowledge/ note -> zero hits).
- In this env mcp_vault_server IS importable (tools/ on sys.path), so the 4 new tests RUN and
  pass; verified skip path by blocking the import via a meta_path finder -> _RECALL_AVAILABLE=False.
- Full suite green: 219 tests, 4 skipped (pre-existing, unrelated).
