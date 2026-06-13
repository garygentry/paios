# Sources

Map-of-Content indexing the three AI OS research reports that ground the PAI-OS architecture definition. Each pillar doc's `## Sources` section and `architecture/overview.md` point back here.

## Research Reports

- [[aois-deep-research-claude]] — Claude's deep-research report on AI OS architectures; primary source for the memory-layer conventions, the OS-analogy framing (kernel/filesystem/CPU/shell), and the five-pillar operating model.
- [[aois-deep-research-gemini]] — Gemini's deep-research report on AI OS design; cited for storage & retrieval tradeoffs, context-window management strategies, and multi-agent orchestration patterns.
- [[aois-deep-research-gpt]] — GPT's deep-research report on AI OS architectures; cited for the "five runtime planes" framing, model routing policy dimensions, and deployment portability constraints.

## Usage

These reports are raw sources in `knowledge/sources/reports/`. They are not lifecycle notes and are exempt from `tools/memory.py verify`. Reference them by `[[wikilink]]` from architecture docs, pillar docs, or concept notes that build on their findings.
