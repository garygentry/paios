# Verification Findings — mcp-vault-server (prd)

- **Feature:** mcp-vault-server (epic: paios-daily-driver)
- **Mode:** prd
- **Verified:** 2026-06-26
- **Artifact:** PRD.md
- **Checks executed:** 15 of 15 — 10 pass, 3 fail, 2 not-applicable
- **Findings:** 5 — 3 gaps, 1 inconsistency, 1 improvement, 0 errors
- **Status:** findings-reported

The consumed contract (9-key `RecallResult`, exempt folders, scope, degraded-mode,
audit reuse, secret-tier floor) cross-checks cleanly against semantic-recall and
security-posture §3 items 2/4/5 — traceability is solid. The findings below are
genuine gaps, not manufactured.

---

## Findings

### V-001 — No priority (P0/P1/P2) assigned to any requirement
- **Severity:** gap
- **Location:** PRD.md §3 (all REQ-*), §4 (all NFRs)
- **What's wrong:** CHECK-P07 requires every requirement to carry an explicit
  priority. None of the 20 requirements (REQ-MCP-01..03, REQ-TOOL-01..05,
  REQ-STAT-01..02, REQ-DEGRADE-01..02, REQ-ERR-01..02, REQ-SEC-01..04, REQ-OBS-01,
  REQ-PERF-01, REQ-MAINT-01..02) has a P0/P1/P2 tag. Downstream stages (tech-spec
  CHECK-T03, backlog CHECK-B08/B19) key off P0 status to decide v1-must-ship vs.
  defer; without priorities the backlog ordering cannot be derived. Compare
  semantic-recall, whose REQs carry priorities.
- **Suggested fix:** Add a priority to every requirement. Suggested v1 P0s:
  REQ-MCP-01/02/03, REQ-TOOL-01/02/03/05, REQ-DEGRADE-01, REQ-ERR-01,
  REQ-SEC-01/02/03/04, REQ-MAINT-01. Likely P1: REQ-TOOL-04, REQ-STAT-01/02,
  REQ-DEGRADE-02, REQ-ERR-02, REQ-OBS-01, REQ-PERF-01, REQ-MAINT-02. Confirm the
  secret-tier/descriptor security REQs are P0 since they are permanent floors.
- **References:** semantic-recall/PRD.md (priority convention); CHECK-T03,
  CHECK-B08/B19
- **Checklist:** CHECK-P07

### V-002 — User stories omit the model-routing/deployment downstream consumer persona
- **Severity:** gap
- **Location:** PRD.md §2 User Stories
- **What's wrong:** CHECK-P10 requires user stories to cover all actors. The epic
  manifest shows two downstream features consume `recall-tool`: model-routing and
  deployment-interface (which surfaces memory recall to the operator). The stories
  cover the human operator and a generic "harness author," but no story represents a
  programmatic downstream consumer (the router/interface invoking the tool in an
  automated pipeline). That consumer is the reason `recall-tool` is an epic-exposed
  endpoint, and its needs (stable descriptor, machine-parseable degraded-mode flag,
  structured errors) drive REQ-TOOL-04/ERR-01. Leaving it implicit risks the tech-spec
  optimizing only for the interactive-operator path.
- **Suggested fix:** Add a user story such as: "As a downstream paios component
  (model-routing / deployment-interface) that calls the recall tool programmatically,
  I need a stable pinned descriptor, a machine-readable degraded-mode flag, and
  structured errors, so I can route/surface memory results without human-in-the-loop
  parsing." Reference the manifest consumers.
- **References:** epic-manifest.json (model-routing.consumes,
  deployment-interface.consumes recall-tool); PRD.md REQ-TOOL-04, REQ-ERR-01
- **Checklist:** CHECK-P10

### V-003 — REQ-SEC-01 cross-references the wrong requirement ID for the negative-memory floor
- **Severity:** inconsistency
- **Location:** PRD.md §4.1, REQ-SEC-01 (parenthetical: "meta/security-posture.md §3
  item 4; REQ-SEC-02 negative-memory floor.")
- **What's wrong:** The parenthetical attributes the "negative-memory floor" to this
  PRD's REQ-SEC-02. But REQ-SEC-02 in this document is the exempt-folder rule, not the
  negative-memory floor. The negative-memory floor is defined in security-posture §2
  (the secret tier) — there is no negative-memory REQ-SEC-02 in this PRD. This is an
  incorrect internal reference that will confuse a fresh agent tracing the security
  floor.
- **Suggested fix:** Change the REQ-SEC-01 parenthetical to point at the canonical
  source: "(meta/security-posture.md §3 item 4 + §2 negative-memory floor)". Drop the
  "REQ-SEC-02 negative-memory floor" clause, or if a same-document anchor is wanted,
  point to the §6 Out-of-Scope "Serving secret-tier data — never" permanent-floor
  bullet.
- **References:** meta/security-posture.md §2 (negative-memory floor) and §3 item 4;
  PRD.md REQ-SEC-02 (exempt folders), §6
- **Checklist:** CHECK-P14, CHECK-P12

### V-004 — Indirect prompt-injection via recalled note content is not addressed
- **Severity:** gap
- **Location:** PRD.md §4.1 Security (and §6 Out of Scope)
- **What's wrong:** security-posture §3 item 1 ("Prompt injection — direct AND
  indirect") states indirect injection arrives via retrieved content and tool outputs,
  and every "MCP … spec must address" the acceptance question: how does the spec
  prevent retrieved/tool content from issuing instructions the agent obeys? This
  server's entire purpose is to return retrieved note bodies (snippets) to a harness
  as tool output — the textbook indirect-injection vector. The PRD's security section
  covers items 2, 4, 5 of §3 but is silent on item 1. It is acceptable for v1 to defer
  mitigation, but the PRD should make an explicit decision (mitigate, or scope-out with
  rationale) rather than omit it, since the charter binds the feature to the security
  posture.
- **Suggested fix:** Add either (a) a requirement, e.g. REQ-SEC-05: "Recall results
  are returned as inert data; the server MUST NOT add or interpret instruction-like
  content, and snippets are delimited/labelled as untrusted retrieved content," or (b)
  an explicit Out-of-Scope bullet in §6: "Indirect-prompt-injection sanitization of
  recalled content — deferred to roadmap (semantic-firewall/taint work,
  security-posture §3 closing note); v1 returns recalled snippets verbatim as the CLI
  does." Reference security-posture §3 item 1.
- **References:** meta/security-posture.md §3 item 1 and closing "Enforcement is future
  work" note; epic charter (binds feature to security posture); PRD.md §6
- **Checklist:** CHECK-P14, CHECK-P12, CHECK-P03

### V-005 — Performance requirement is not independently verifiable as written
- **Severity:** improvement
- **Location:** PRD.md §4.3, REQ-PERF-01; §7 Success Criteria (no perf SC)
- **What's wrong:** CHECK-P11/P05/P08: REQ-PERF-01 defines latency only by reference
  ("track the CLI's interactive recall target, semantic-recall REQ-PERF-01") and
  explicitly states "No separate latency budget is defined for v1," and "negligible
  overhead" is unquantified. This is a defensible v1 choice, but as written there is no
  measurable acceptance test — "negligible" has no threshold and no SC backs it. A
  fresh agent cannot write a pass/fail test.
- **Suggested fix:** Either (a) quantify the overhead bound (e.g. "MCP wrapper adds
  < 50 ms over the underlying recall, measured as p50 wrapper round-trip minus direct
  recall() call"), or (b) add a success criterion SC-6 making the verifiable claim
  explicit: "An MCP recall call's measured overhead over a direct recall() call is
  within the negligible bound (define in tech-spec)." Note in the requirement that the
  absolute budget inherits from semantic-recall REQ-PERF-01.
- **References:** semantic-recall/PRD.md REQ-PERF-01; PRD.md §7 Success Criteria
- **Checklist:** CHECK-P11, CHECK-P05, CHECK-P08

---

## Fix Execution Plan

**User decisions required before applying:** — ALL RESOLVED 2026-06-26
- **V-001** — [RESOLVED] Use the suggested P0/P1 split (verifier's recommendation), no P2.
- **V-004** — [RESOLVED] Scope out with rationale: §6 Out-of-Scope bullet deferring injection
  sanitization to roadmap; v1 returns snippets verbatim, server adds/interprets no instructions.
- **V-005** — [RESOLVED] Defer the budget to tech-spec: REQ-PERF-01 inherits the absolute budget
  from semantic-recall; SC-6 asserts the wrapper-overhead bound defined in the tech-spec.

**Steps (each independent; no inter-step dependencies):**
1. **Assign priorities (V-001).** Add P0/P1/P2 to every requirement in §3 and §4 per
   the confirmed split.
2. **Add downstream-consumer user story (V-002).** Insert the programmatic-consumer
   story in §2, referencing the manifest consumers.
3. **Fix security cross-ref + record injection decision (V-003, V-004).** Correct the
   REQ-SEC-01 parenthetical, and add either REQ-SEC-05 or the §6 Out-of-Scope bullet
   for indirect injection.
4. **Make the perf requirement verifiable (V-005).** Quantify REQ-PERF-01 or add SC-6.

A fresh agent can execute every step from this document alone.

## Fix Progress

- Step 1: [APPLIED] 2026-06-26 — Added P0/P1 priorities to all 20 requirements (§3, §4) per the suggested split (V-001).
- Step 2: [APPLIED] 2026-06-26 — Added the programmatic downstream-consumer user story to §2 (V-002).
- Step 3: [APPLIED] 2026-06-26 — Corrected REQ-SEC-01 cross-ref to "§3 item 4 + §2 negative-memory floor" (V-003); added §6 Out-of-Scope bullet scoping out indirect-injection sanitization with rationale (V-004).
- Step 4: [APPLIED] 2026-06-26 — Made REQ-PERF-01 verifiable: deferred wrapper-overhead bound to tech-spec and added SC-6 success criterion (V-005).
