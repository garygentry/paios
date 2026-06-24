# Security Policy

paios is an **early, experimental architecture** (stage 0 — bootstrap). Treat it as a
foundation to build on, not a hardened product.

## Project security posture

paios's data-sensitivity model and minimum threat model are documented in
[meta/security-posture.md](meta/security-posture.md) — the three sensitivity tiers (`open` /
`sensitive` / `secret`), the negative-memory floor, and the threat categories future specs
must address.

> **Important:** in bootstrap this posture is *documented intent, not an enforced control*.
> The running glue (`tools/memory.py`) does not yet enforce sensitivity tiers, egress
> boundaries, or isolation — those are roadmap work. Do not rely on paios to keep secrets out
> of a model or off disk today.

## Reporting a vulnerability

If you find a security issue, please report it privately rather than opening a public issue:

- Email **gary@garygentry.net** with a description, reproduction steps, and impact.
- Alternatively, use GitHub's [private vulnerability reporting](https://github.com/garygentry/paios/security/advisories/new)
  (Security → Report a vulnerability).

Please give a reasonable window for a fix before any public disclosure. As a single-author
bootstrap project there is no formal SLA, but reports will be acknowledged as soon as
practical.

## Supported versions

The project has no released versions yet. Only the latest `main` is maintained.
