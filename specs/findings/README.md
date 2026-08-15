# specs/findings/

The answers to the charter's open questions — per the charter, **these are the real deliverable of the POC**, as much as the running demo.

## Convention

- One file per spike, named to match: `00-baseline.md`, `01-wakeup-ingress.md`, `02-schedule-jobs.md`, `03-resume.md`, `04-ui-surface.md`. Later findings continue the numbering.
- Every finding opens with a header block:

  ```markdown
  # Finding NN — <title>
  - **Question:** <the spike's question, one line>
  - **Verdict:** <one-line answer>
  - **Verified against:** @deepseek-ai/dsh@0.1.0-rc.6 (+ plugin commits if relevant)
  - **Date:** YYYY-MM-DD
  ```

- Then: what was tried, what actually happened (including dead ends — they're the expensive part to rediscover), and **implications for `@paios/triggers` / the POC**.
- A spike is not done until its finding is written. A finding that invalidates a charter assumption also gets a note in `specs/charter/decisions.md`.
