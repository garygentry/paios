
## Item 002 — policy loader/validator/cache
- Shipped tools/routing_policy.json (02 §2 exact content) + ModelEntry/TierRoute/Policy
  frozen dataclasses, _policy_path/_load_policy_file/_validate_policy (S1–S5, C1–C3),
  process-lifetime cache (get_policy/_reset_policy_cache).
- Cache verified via patched Path.read_text call-counter: 2nd get_policy() = 0 reads.
- get_policy/_reset_policy_cache intentionally NOT added to __all__ (tests import directly).
