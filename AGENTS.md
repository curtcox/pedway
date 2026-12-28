# Working in this repository

Guide for coding agents. `CLAUDE.md` points here.

Pedway is a buildless static site of maps and tools for the Chicago Pedway, on Fragment Kit
(`vendor/fragment-kit-v0.12.1`), deployed to GitHub Pages from `main`. What it does is in
[README.md](README.md); design and features in [PLAN.md](PLAN.md) and `docs/`.

## Commands

| Command | Use it for |
|---------|-----------|
| `npm test` | Unit tests (`tests/*.test.js`) |
| `npm run check` | Fragment Kit checks and the vendored kit's integrity |
| `npm run lint` | Names that don't exist, copied code, module sizes and imports ([docs/code-checks.md](docs/code-checks.md)) |
| `npm run test:browser` | Playwright browser tests |
| `npm run data:check` | The data snapshots and their store files |
| `npm run stage` | The site as deployed, in `_site/` (an allowlist: `SHIP` in `scripts/stage.mjs`) |

Every push to `main` deploys the site.

## Architecture

Each constant and behaviour lives in one module. Import it, or derive from it; never copy it.

| Kind | Owner |
|------|-------|
| Formats of handles, ids, geohashes, channels and topics | `src/identifiers.js` (a test fails on copies) |
| The map document: its fields, `LIMITS`, `limitMessage()` | `src/doc.js` |
| Layers a map can turn on, and the order they are written | `src/map-layers.js` |
| Data layers and what each is for | `src/data-layers.js` |
| Names of kinds of place | `src/place-names.js` |
| Plurals and prices; Chicago time | `src/text.js`; `src/chicago-time.js` |
| Zoom, bounds, map tiles | `src/map-defaults.js` |
| What a self-contained copy lacks | `src/deployment.js`: use `ifCan()`, not a branch at each use |
| Outside services, where they are allowed, and price limits | `src/services.js` |
| Settings kept in this browser | `src/viewer-settings.js` |

- `src/app.js` connects modules. A rule, a calculation or a format goes in a module with a unit
  test, and `app.js` calls it.
- The order of a map's JSON fields is part of every saved link and its CID. Don't change it.
- If a fix would copy something across modules or work around another module, don't patch it:
  `tl add` a task for the proper change.

## Work tracking

Work is tracked in [TASKS.md](TASKS.md), a
[Tasklines](https://github.com/curtcox/todo/blob/82743030a7407ae35a89abcde853a261e8251a09134b2a2c74a07f55ff42eede/docs/formats/tasklines.md) list:
the only record of what is done, in progress and left. Finished tasks are moved to
[TASKS-done.md](TASKS-done.md) with `tl archive`, never by hand. Run the command line as
`npx tasklines` (below as `tl`). Use it instead of editing the list by hand when it can make
the change: its edits are read back and refused if anything else would change.

1. At the start, `tl next --who claude` lists what you can do (a hook prints it).
   `tl show REF` explains a task.
2. Before working on a listed task, claim it: `tl start REF --who claude`. Commit the claim
   on its own.
3. Add a note for the next session only when there is something it needs:
   `tl note REF "…"`, one line.
4. Finish with evidence, in the commit with the work: `tl done REF --note "…"`. Or give it
   back with a reason: `tl release REF --who claude --note "…"`. Name the task's `^id` in the
   commit message.
5. New work found along the way: `tl add "Title" [fields]`, with `after:` or `needs:` if it
   waits on something. Don't start it unless asked.

- When the owner answers a decision task in a session, tick it and quote the answer. "Not now"
  is an answer too: `tl defer REF --until DATE`, or `--after NAME` for what it waits for.
- `[/]` means someone is working on it now. When work stops, release it and say what is left.
- Put notes in single quotes, or the shell replaces `$` and backquotes.
- Never tick a task assigned to someone else, or tagged `#external`; add a note instead.
  Tasks needing accounts, secrets, a real phone or OpenStreetMap edits are `who:curt`:
  prepare what can be prepared in code, then say what is left.
- Never use `--force` to get past a refusal without saying why in a note.
- Steps within one session stay in the session's own todo list, not here.
- Never put secrets in the list. Name what is needed: `needs:"npm token"`.
- CI runs `tl check --strict`, so the list must stay free of warnings.
