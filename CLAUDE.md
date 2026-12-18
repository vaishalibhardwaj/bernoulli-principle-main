# CAMS Recon prototype

## Knowledge vault (Obsidian) — keep it in sync

`recon/` is the Obsidian vault that holds everything known about CAMS Recon: legacy system, new design, decisions, open questions and sources. It is never committed to this repository.

Whenever new information arrives, update the vault in the same turn, using the procedure in `.claude/skills/vault-sync/SKILL.md`:

- The user shares a file (attached, `@path`, or a path to a document, sheet, PDF, minutes or screenshot).
- The user drops files into `recon/00 Inbox/` and asks to sync.
- The user states a decision, a new rule, or answers an open question.
- You change the prototype or a PRD in a way that changes a business rule or screen behaviour.

Sync concepts and decisions, not code. Never lose an older rule: move it to the note's "How it changed" table with its date and source. The latest decision wins; record the disagreement in `recon/08 Decisions/Contradictions.md`. Facts only from sources; gaps go to `recon/08 Decisions/Open questions.md`. Add one line to `recon/99 Meta/Sync log.md` per sync.

## Standing rules

- Every prototype change is reflected in the PRD in plain English.
- Commit only when asked. Never commit `recon/`.
- Data is synthetic: never invent customer names, volumes or metrics.
- Light mode only. Do not remove menus unless told.
