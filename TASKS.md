# Pedway: work

The work list for this repository, in [Tasklines](https://github.com/curtcox/todo/blob/82743030a7407ae35a89abcde853a261e8251a09134b2a2c74a07f55ff42eede/docs/formats/tasklines.md):
the only record of what is done, in progress and left. Finished tasks are archived in
[TASKS-done.md](TASKS-done.md). Design is in [PLAN.md](PLAN.md) and
`docs/`. Agents: see "Work tracking" in [AGENTS.md](AGENTS.md).

Work needing accounts, secrets, a real phone or edits to OpenStreetMap is `who:curt`;
`#external` marks work with outside effects.

- @curt Owner can:decide,review,release,secrets,ops
- @claude Coding agent can:js,tests,docs
- @fragment-kit The kit this app is built on, in ../Tools-for-pages-with-state-in-URL-fragments

## Still open

- [ ] Publish to HashBin with Pedway's own client ID ^hashbin-client
  Until there is one, maps and media up to 1 MiB publish and renew through devicebasedauth.org (Fragment Kit 0.6.0, 1-, 3- or 12-month retention, 3-month default).
  Larger files (1–5 MiB) stay in the browser that added them; HashBin's publish window is built and tested against a stand-in.
  - [ ] Register Pedway as a HashBin app, callback https://curtcox.github.io/pedway/ ^hashbin-register who:claude
    Agents cannot register HashBin apps yet (hashbin.org task B25).
    Owner 2026-12-31 (asked in session): agents may do this, including the production secret and the deploy it needs, with the owner approving each key or setting at devicebasedauth.org. Use hashbin.org scripts/register-app.mjs with a key that has apps:register for the origin https://curtcox.github.io, asked for through DBA.
  - [ ] Set hashbinClientId in src/config.js ^hashbin-client-id after:hashbin-register
- [ ] Add the HASHBIN_TOKEN CI secret for the data mirror ^hashbin-token who:claude
  The data mirror (docs/data-history.md, H4) waits for it.
  Owner 2026-12-31 (asked in session): agents may finish this, with the owner signing in or approving each step and making any new token personally. It shares the $25 total agreed for live checks, from credit already there; never add money.
- [-] Check drawing time and GPS behaviour on a real mid-range phone ^real-phone who:curt
  Tested so far with Pixel 7 and iPhone 13 emulation, and a 4× CPU slowdown.
  Owner 2026-12-31 (asked in session): close the small device checks and say in the docs what has not been tried on real hardware. A bug report reopens it.
- [ ] Fix the Pedway's remaining gaps in OpenStreetMap ^osm-gaps who:curt #external start:2027-07-01
  npm run data:audit lists bridged gaps, disconnected pieces and OSM links.
  Owner 2026-12-31 (asked in session): not now; look again 2027-07-01.
- [ ] Add entrance hours and names in OpenStreetMap ^osm-entrances who:curt #external start:2027-07-01
  npm run data:audit lists missing name, opening_hours and wheelchair tags with direct node links.
  Owner 2026-12-31 (asked in session): not now; look again 2027-07-01.
- [ ] Fragment Kit publishes a release with the 0.6.0 services ^kit-release who:fragment-kit #external
- [ ] Re-vendor Fragment Kit from its published release ^kit-revendor after:kit-release
- [x] Make each constant and behaviour live in one module (architecture review, 2026-12-20) ^arch-dry done:2026-12-24
  Review found hand-copied regexes, duplicated procedures in src/app.js and per-call-site branching; the subtasks fix each. Behaviour must not change: npm test and npm run test:browser stay green.
  - [x] Export the identifier grammar from one module and import it everywhere ^id-grammar who:claude done:2026-12-24
    Handle, message id (ULID), OSM id, geohash, channel and topic regexes are copied into doc.js, channels.js, subetha.js, moderation.js, viewer-settings.js and reminders.js; channels.js should own and export them.
    The copies have drifted: doc.js POST_TOPIC allows t-[A-Za-z0-9-]{1,54}, viewer-settings.js ROOM_TOPIC/CHANNEL need lower case without edge hyphens. Decide the rule from SubEtha and slugify(), then test both.
    src/identifiers.js owns it (doc.js and channels.js import each other's side, so channels.js could not). Topic rule: what slugify() makes, up to 55 characters, so SubEtha's 64-character names fit. doc.js stopped at 54, which dropped posts in channels with the longest names
  - [x] Derive LAYERS in doc.js from LAYER_DEFAULTS ^derive-layers who:claude done:2026-12-24
    doc.js hand-writes LAYERS and tests/doc.test.js:106 asserts it equals LAYER_DEFAULTS; derive it as OVERLAYS already is and drop that test.
    Values derive from MAP_LAYERS; the written order stays fixed, since it is part of every saved map's CID (tested)
  - [x] Remove copied procedures from src/app.js ^app-dedupe who:claude done:2026-12-24
    openRoom and openChannel repeat title, close-panels and move logic; the [lat, lon] map centre is written inline three times beside mapCentre().
    app.js: openChannelAt, goTo, edit, hasRoom, nextId, shareItem and mapCentre each once; channelTitle in channel-places.js, tested
  - [x] Look up data layer keys from DATA_LAYERS instead of repeating them ^layer-keys who:claude done:2026-12-24
    'cta', 'metra', 'access', 'poi', 'intersections' are literals in app.js, layers.js:291 and scripts (build-data, osm-audit, pedway-schematic); mark roles (searchable, routing point) in DATA_LAYERS.
    DATA_LAYERS marks search, schematic, entrances, corners and categories; the audit and schematic scripts write the same output as before
  - [x] Shared helpers for plurals, the Chicago time zone and limit messages ^shared-idioms who:claude done:2026-12-24
    19 copies of the n === 1 ? '' : 's' ternary, 8 'America/Chicago' literals, and 'at most N' messages built at each call site from LIMITS.
    src/text.js, src/chicago-time.js and limitMessage() in doc.js
  - [x] Replace SELF_CONTAINED ternaries with one capabilities object ^capabilities who:claude done:2026-12-24
    app.js has 40 SELF_CONTAINED ? null : … branches; declare once what a self-contained copy lacks (services, channels, scheduler, address lookup) and consult it in one place.
    CAPABILITIES and ifCan() in src/deployment.js; only about.js still words its text by SELF_CONTAINED
  - [x] Move domain operations out of src/app.js so it only wires modules ^app-domain after:app-dedupe,capabilities who:claude done:2026-12-24
    savePost, addSharedPin, saveFilteredPosts, remindItem, archiveMyPosts, spotName and channel opening belong in their modules with unit tests; app.js has 18 module-level lets and about 86 onX callbacks.
    map-items.js, channel-opener.js and schedule.js, with reminderFor/reminderText in reminders.js and postArchive in archive.js; unit tests for all but schedule.js, which the browser tests cover; app.js 1073 → 945 lines. navigate() is left: ^app-navigate
  - [x] Split src/channel-view.js into smaller modules ^channel-view-split after:id-grammar who:claude done:2026-12-24
    945 lines and growing the way app.js did; separate rendering, composing, outbox and room handling.
    outbox.js, channel-post-views.js, channel-compose.js, word-suggestions.js, channel-people.js, channel-room.js; channel-view.js 948 → 504 lines. A post this browser could not store now waits in memory instead of being lost
  - [x] Write architecture rules into AGENTS.md ^arch-rules who:claude done:2026-12-24
    Name the owning module for each kind of constant; derive, never copy; no business logic in app.js; a fix that would cross a module boundary becomes a tl add, not a patch.
    AGENTS.md, Architecture: a table of owning modules, and the rules
  All subtasks done. Browser tests: Chromium and WebKit here, Firefox in CI
- [x] Add tools to CI and release that flag duplication and module-boundary problems ^arch-tools done:2026-12-24
  The 2026-12-20 review found problems no check catches. CI's test job uses the shared workflow (curtcox/Tools-for-pages-with-state-in-URL-fragments), so checks go in npm test or a new job in .github/workflows/ci.yml before stage.
  - [x] Survey tools that would have flagged the review's findings, and choose some ^arch-tools-survey who:claude done:2026-12-24
    Candidates: jscpd (copy-paste), dependency-cruiser (import rules), ESLint max-lines/complexity/no-restricted-syntax, knip (unused exports). Must work buildless and offline from npm; prefer devDependencies pinned like the rest. Record which finding each would have caught.
    docs/code-checks.md: chose ESLint, dependency-cruiser and jscpd at 25 tokens; not knip. Run on 4a4ca13 and on today's code
  - [x] Fail the build when an owned grammar regex appears outside its module ^literal-guard after:id-grammar who:claude done:2026-12-24
    A unit test in tests/ that scans src/ and scripts/ for the handle, ULID, OSM id, geohash and channel patterns; cheap, no new dependency.
    tests/identifiers.test.js; it found two more copies, in media-input.js and check-data.mjs
  - [x] Add copy-paste detection with a threshold that only goes down ^dup-check after:arch-tools-survey who:claude done:2026-12-24
    Start at today's level so CI passes, then lower it as arch-dry tasks land.
    Use jscpd --min-tokens 25 --min-lines 3 on src: the default size misses openRoom/openChannel
    .jscpd.json: at most 3% copied lines in src/, 2.96% today
  - [x] Add module size and complexity limits ^size-limits after:arch-tools-survey who:claude done:2026-12-24
    Ratchet from current sizes (app.js 1065, channel-view.js 945 lines) so neither can grow.
    Turn on no-undef in the same ESLint config: node --check and the unit tests miss a dropped import in app.js. ESLint 10 needs Node 22.13
    eslint.config.mjs: 400 lines and complexity 20, larger modules held at today's numbers; also no-undef, unused names and the copied idioms
  - [x] Add import-boundary rules ^dep-rules after:arch-tools-survey who:claude done:2026-12-24
    For example: nothing imports app.js, pure modules (doc, channels, data-layers, geo) import no DOM or Leaflet, scripts import only shared pure modules.
    No cycles today. doc.js needs map-defaults, kit and geo/geohash; channels.js needs media and kit: count those as pure too
    .dependency-cruiser.cjs: no cycles, nothing imports app.js, pure modules import only pure ones, src/ imports only src/ and vendor/
  - [x] Run the new checks in CI before deploy and list them in AGENTS.md ^arch-ci after:dup-check,size-limits,dep-rules,literal-guard done:2026-12-24
    The lint job in ci.yml runs npm run lint, and stage waits for it; AGENTS.md lists it
  npm run lint, about 4 seconds
- [x] Posting in a topic channel fails: “too rough for an area channel” ^topic-post who:claude done:2026-12-24
  The composer gives topic posts a 5-character geohash on purpose, but encodePost in src/channels.js always calls channelOf() for the tags, which needs 7. Tag them with the topic's channel instead, and test posting in #lost-and-found in a browser; no test does. Found 2026-12-24, older than the refactoring.
  encodePost takes the channel a post goes to and tags it with that; a browser test posts and replies in #lost-and-found
- [x] Move opening links and files out of navigate() in src/app.js into a tested module ^app-navigate done:2026-12-31
  navigate() has complexity 45, the highest in app.js: it handles share links, HashBin CIDs, #data and map links, history entries and errors. Lower app.js's numbers in eslint.config.mjs with it.
  Done 2026-12-31: src/open-link.js decides what a link opens, how a shared link shows, what is logged, suggested and shown after a save, and the address left behind (tests/open-link.test.js). navigate() only applies it. app.js is held at 918 lines and complexity 20, from 945 and 45.

## Diagnostics

- [x] Fragment Kit releases "Report a problem" (its ^diag-kit) ^diag-ready who:fragment-kit #external done:2026-12-27
  Fragment Kit v0.12.0 is released (2026-12-23) with it
  Finished in Tools-for-pages-with-state-in-URL-fragments as ^diag-kit on 2026-12-23 (tasklines audit --fix)
- [x] "Report a problem": send a diagnostic log through SubEtha ^diagnostics needs:tests who:claude after:diag-ready done:2026-12-23
  Owner decisions 2026-12-22. An app sends a log only when the person agrees: they press "Report a problem", or accept the offer made after an error. They see exactly what will be sent first. Tokens, keys and message contents are always removed. Reports are encrypted on the sender's device; only the topic's owner, and agents the owner gives a read-only key, can read them. Everyone can report, signed in or not. An unpaid user can send 5 reports an hour and 20 a day from one device; a report sent in parts counts once.
  Take it from the pinned Fragment Kit release, set this app's topic in its configuration (none in a fork until its owner sets one), and record this app's own steps and errors. Leave out locations and routes. Test that reporting works signed out, that planted secrets are removed, and that nothing is sent without agreement. Disclose it where the app says what it sends.
  Claimed with --force: ^diag-ready is external and stays open here, but Fragment Kit v0.12.0 is released
  Fragment Kit v0.12.0; its problem report contracts pass in Chromium, desktop and phone. Off until the owner runs subetha reports init @you/pedway-reports and sets PROBLEM_REPORTS (feedback.problemReports) in src/config.js: docs/problem-reports.md
  Now on Fragment Kit v0.12.1: an error is reported without its message when the document can't be read, and the report panel loads its QR code only when used
- [x] Say in the docs what has not been tried on real hardware: drawing time and GPS on a mid-range phone ^untested-hardware who:claude needs:docs done:2026-12-31
  Owner 2026-12-31 (asked in session): close the small device checks and say in the docs what has not been tried on real hardware. A bug report reopens it.
  Done 2026-12-31: README.md, "Not tried on real hardware".
