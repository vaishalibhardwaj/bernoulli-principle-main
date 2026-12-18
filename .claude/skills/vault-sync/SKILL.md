---
name: vault-sync
description: Sync new CAMS Recon information into the Obsidian vault in recon/. Use when the user shares a file (document, PDF, Excel, minutes, screenshot), drops files into recon/00 Inbox, says "sync the vault", states a decision or rule, answers an open question, or when a prototype/PRD change alters a business rule.
---

# Sync the CAMS Recon vault

The vault is `recon/` (Obsidian). Home note: `recon/Home.md`. Folders: `00 Inbox`, `01 Overview`, `02 Process`, `03 Setup`, `04 Ingestion`, `05 Operations`, `06 Governance`, `07 Legacy vs New`, `08 Decisions`, `09 AI`, `10 Prototype`, `11 Sources` (Current, Legacy, Meetings, Research, Files), `12 Later phases`, `99 Meta`.

## Steps

1. **Collect.** Files in `recon/00 Inbox/` (skip README.md), files the user shared in this turn, and decisions stated in chat. Read every file in full. Convert .docx/.doc with `textutil -convert txt`; read PDFs and images with the Read tool.
2. **File the source.** Save a markdown copy in the right `11 Sources/` subfolder with the frontmatter from `99 Meta/Templates/Source.md` (status: current, superseded or legacy; dated; original path; covers). Put binaries (PDF, xlsx, images, drawio) in `11 Sources/Files/`. Add a row to `11 Sources/Source register.md`. If the new source supersedes an older one, change the older one's status and move its register row.
3. **Update concept notes.** For each fact, find the note it belongs to (search the vault; use `Home.md` as the map). Edit the "Rules (current)" part. Move any replaced rule into "How it changed" with the date and source. Add the source to the note's `sources` property and set `updated` to today. Create a new note from `99 Meta/Templates/Concept.md` only if no note fits, and link it from `Home.md`.
4. **Legacy vs new.** Facts about today's system go to `07 Legacy vs New/Legacy system today.md`; changes for the new platform also get a row in `Legacy vs new.md`.
5. **Decisions and questions.** Add each decision at the top of `08 Decisions/Decision log.md`. Record disagreements between sources in `Contradictions.md` (next C number). Tick answered items in `Open questions.md` with the answer and date; add new unknowns there.
6. **Close.** Delete processed files from `00 Inbox` (their copies are in `11 Sources`). Add one line to `99 Meta/Sync log.md`: date, what came in, notes changed.
7. **Report** to the user in a few lines: what came in, which notes changed, any conflict or new open question.

## Rules

- Never invent facts. Never delete an older rule; move it to history.
- Keep note style: TL;DR first, plain English, tables for comparisons, `[!warning]` for conflicts, `[!question]` for open items, `[[wikilinks]]` between notes.
- Names of real people appear only as the sources give them.
- Do not touch `.obsidian/` settings except when the user asks.
