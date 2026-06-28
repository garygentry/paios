# Traceability Matrix — model-routing

> Feature: `model-routing` · Epic member of **paios-daily-driver** · Based on PRD v2, tech-spec v1
>
> Maps every PRD requirement (REQ-XXX-NN) to the implementation spec document(s) and the
> primary section that implements it. The "Primary doc" is the owning specification; "Also in"
> lists docs that reference or partially cover the requirement.

## Functional & Non-Functional Requirements

| REQ ID | Requirement (short) | Primary doc · section | Also in |
|--------|---------------------|------------------------|---------|
| REQ-ROUTE-01 | `route` returns one `RoutingDecision` | 00 §4, §6 | 03 §2, §8 |
| REQ-ROUTE-02 | Decide-only; no invocation/egress | 03 §1, §2 | 00 §6, 04, 05 |
| REQ-ROUTE-03 | Caller-declared tier | 03 §3 | 00 §6, 04 |
| REQ-ROUTE-04 | Cloud-first frontier default (open) | 04 §6.1 | 02, 06 |
| REQ-ROUTE-05 | Determinism | 03 §6 | 00 §4, 02 §6, 04 |
| REQ-ROUTE-06 | Sensitive local-default inversion | 04 §6.2 | 02, 06 |
| REQ-DIM-01 | Inspect fixed dimension set (incl. REQ-DEF-08 set) | 00 §3 | 03 §5 |
| REQ-DIM-02 | Task-type closed enum | 00 §2 | 03 §4 |
| REQ-DIM-03 | Tool-access dimension | 03 §5.1 | 00 §3, 04, 05 |
| REQ-GATE-01 | Secret never egresses | 04 §4, §6.3 | 02, 03 |
| REQ-GATE-02 | Secret + no local → refusal | 04 §4, §6.3 | 00 §8, 02, 05 |
| REQ-GATE-03 | Sensitive→frontier approval, trusted-only | 04 §6.2, §7 | 00, 02, 03 §8, 05 |
| REQ-GATE-04 | Open routes freely | 04 §6.1 | 02, 06 |
| REQ-GATE-05 | Fail closed on tier uncertainty | 04 §5, §6.4 | 00 §7, 03 §3 |
| REQ-FALL-01 | Downgrade within tier (exclude) | 03 §7 | 04 §9, 02 |
| REQ-FALL-02 | Exhausted fallback → audited refusal | 03 §7.2 | 00 §8, 04, 05 |
| REQ-CFG-01 | External editable policy table | 02 §2, §3 | 00 §8, 01 §3 |
| REQ-CFG-02 | Config validation → setup error | 02 §5 | 00 §7, 04 |
| REQ-AUDIT-01 | Exactly one record per call | 05 §4 | 00 §2, 03 §9 |
| REQ-AUDIT-02 | Record contents | 00 §4, §5; 05 §3 | 03 |
| REQ-AUDIT-03 | Reuse existing audit log | 05 §2 | 00 §5, 01 §5 |
| REQ-AUDIT-04 | No secret content in record | 05 §5 | 00 §5, 03 |
| REQ-RECALL-01 | Recall as routable tool capability | 05 §6 | 00 §8, 03 |
| REQ-RECALL-02 | Demonstrated end-to-end path | 06 §5 | 05 §6 |
| REQ-API-01 | `route`/`RoutingDecision` importable | 01 §4 | 00 §6, 05 §8 |
| REQ-ERR-01 | Malformed input → structured error | 00 §7; 03 §4 | 01, 06 |
| REQ-SEC-01 | Defense-in-depth, fail closed | 04 §4, §8 | 02, 03, 05 |
| REQ-SEC-02 | Reuse sensitivity tier taxonomy | 00 §2 | 04 §3, 02 |
| REQ-OBS-01 | Audit completeness (hard property) | 05 §4 | 00 §2, 03 §9, 04 |
| REQ-PERF-01 | Negligible overhead, never blocks network | 02 §4; 06 §4.13 | 01, 03, 05 |
| REQ-MAINT-01 | Dependency isolation / thin boundary | 01 §5; 05 §7 | 00 §1, 04 |
| REQ-MAINT-02 | Dimension+gate stable; table volatile | 02 §1, §6, §7 | 01 §3, 03 |

## Inherited / external requirements

| REQ ID | Note |
|--------|------|
| REQ-DEF-08 | The pillar's fixed dimension-set definition (`architecture/pillars/4-model-routing.md`). Not a model-routing deliverable; **inherited via REQ-DIM-01**, whose `RouteTask` (00 §3) realizes the full dimension set — see the **REQ-DIM-01 dimension-coverage note in `00-core-definitions.md` §3**, which maps every one of the seven dimensions to a concrete field. |

## Success-Criteria coverage (PRD §7)

| SC | Covered by |
|----|------------|
| SC-1 | 06 §4.1 (PublicApiTest); 00 §6, 01 §4 |
| SC-2 | 06 §4.2; 04 §6.3 |
| SC-3 | 06 §4.3; 04 §6.2, §7 |
| SC-4 | 06 §4.4; 03 §7 |
| SC-5 | 06 §4.5; 05 §4 |
| SC-6 | 06 §4.6; 02 §3, §4.1 (`_reset_policy_cache`) |
| SC-7 | 06 §4.7; 02 §5 |
| SC-8 | 06 §5 (gated recall-integration lane); 05 §6 |
| SC-9 | 06 §4.8; 03 §6 |
| SC-10 | 06 §4.9; 04 §5, §6.4; 03 §3 |
| SC-11 | 06 §4.10; 04 §6.1 |
| SC-12 | 06 §4.11; 04 §6.2 |
| SC-13 | 06 §4.12; 05 §5 |

## Open questions resolved in specs

| ID | Resolution | Doc |
|----|-----------|-----|
| OQ-A | `RouteTask` / `RoutingDecision` shapes | 00 §3, §4 |
| OQ-B | Policy format + location (`routing_policy.json`, `$PAIOS_ROUTING_POLICY`) | 02 §2, §3 |
| OQ-C | `needs_approval` + re-call approval hand-back | 03 §8; 04 §7 |
| OQ-D | Availability policy-declared; fallback by `exclude` | 03 §7; 02 |
| OQ-E | Loose <5ms wall-clock + structural no-network | 06 §4.13; 03 §6 |
| TQ-1 | Mirror `RECALL_TOOL_NAME` locally + drift-guard test | 05 §7; 06 §5.2 |
| TQ-2 | `dimensions` fixed scalar allow-list (resolved at tech-spec) | 00 §5; 05 §5 |
| TQ-3 | Explicit field-map serialization in `_audit_route` | 05 §3 |
| TQ-4 | Process-lifetime policy cache + `_reset_policy_cache` seam | 02 §4, §4.1 |
