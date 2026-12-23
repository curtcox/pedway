# Pedway: work

The work list for this repository, in [Tasklines](https://github.com/curtcox/todo/blob/v0.1.0/docs/formats/tasklines.md):
the only record of what is done, in progress and left. Design is in [PLAN.md](PLAN.md) and
`docs/`. Agents: see "Work tracking" in [AGENTS.md](AGENTS.md).

Work needing accounts, secrets, a real phone or edits to OpenStreetMap is `who:curt`;
`#external` marks work with outside effects.

- @curt Owner can:decide,review,release,secrets,ops
- @claude Coding agent can:js,tests,docs
- @fragment-kit The kit this app is built on, from its own repository

## Still open

- [ ] Publish to HashBin with Pedway's own client ID ^hashbin-client
  Until there is one, maps and media up to 1 MiB publish and renew through devicebasedauth.org (Fragment Kit 0.6.0, 1-, 3- or 12-month retention, 3-month default).
  Larger files (1–5 MiB) stay in the browser that added them; HashBin's publish window is built and tested against a stand-in.
  - [ ] Register Pedway as a HashBin app, callback https://curtcox.github.io/pedway/ ^hashbin-register needs:ops who:curt #external
    Agents cannot register HashBin apps yet (hashbin.org task B25).
  - [ ] Set hashbinClientId in src/config.js ^hashbin-client-id after:hashbin-register
- [ ] Add the HASHBIN_TOKEN CI secret for the data mirror ^hashbin-token needs:secrets who:curt #external
  The data mirror (docs/data-history.md, H4) waits for it.
- [ ] Check drawing time and GPS behaviour on a real mid-range phone ^real-phone who:curt
  Tested so far with Pixel 7 and iPhone 13 emulation, and a 4× CPU slowdown.
- [ ] Fix the Pedway's remaining gaps in OpenStreetMap ^osm-gaps who:curt #external
  npm run data:audit lists bridged gaps, disconnected pieces and OSM links.
- [ ] Add entrance hours and names in OpenStreetMap ^osm-entrances who:curt #external
  npm run data:audit lists missing name, opening_hours and wheelchair tags with direct node links.
- [ ] Fragment Kit publishes a release with the 0.6.0 services ^kit-release who:fragment-kit #external
- [ ] Re-vendor Fragment Kit from its published release ^kit-revendor after:kit-release
- [x] Make the WebKit media-popup and Events popup tests pass reliably in CI ^webkit-popup-flake done:2026-12-12
  2026-12-12 run 48991349586 (a326ecd): a11y.spec.js:38 failed in Linux WebKit on both attempts, events.spec.js:87 flaked; the rerun passed. Same code, runner image, WebKit 2370 and shared workflow as the passing 2026-12-09 run.
  CI trace: .media-ask is attached with no hidden attribute but checkVisibility() is false, and the popup body below the byline is laid out but unpainted. Passes 12/12 on macOS WebKit, even with 8 workers, so reproducing needs Linux WebKit (the Playwright Docker image).
  Cause: the kit's reduced-motion rule (transition-duration .01ms on *) turns on transitions for every property; Linux WebKit left visibility transitions running for seconds, hiding popups. style.css now sets transition-property none under reduced motion. Playwright 1.64.1 Linux image at CI's 4 CPUs/2 workers: the two tests failed 8/10 before, passed 10/10 after; macOS Chromium and WebKit suites pass, Linux Firefox 141 passed.
  Fragment Kit v0.8.1 has the same rule; fix it upstream so other apps don't need the override.
- [ ] Make each constant and behaviour live in one module (architecture review, 2026-12-20) ^arch-dry
  Review found hand-copied regexes, duplicated procedures in src/app.js and per-call-site branching; the subtasks fix each. Behaviour must not change: npm test and npm run test:browser stay green.
  - [ ] Export the identifier grammar from one module and import it everywhere ^id-grammar
    Handle, message id (ULID), OSM id, geohash, channel and topic regexes are copied into doc.js, channels.js, subetha.js, moderation.js, viewer-settings.js and reminders.js; channels.js should own and export them.
    The copies have drifted: doc.js POST_TOPIC allows t-[A-Za-z0-9-]{1,54}, viewer-settings.js ROOM_TOPIC/CHANNEL need lower case without edge hyphens. Decide the rule from SubEtha and slugify(), then test both.
  - [ ] Derive LAYERS in doc.js from LAYER_DEFAULTS ^derive-layers
    doc.js hand-writes LAYERS and tests/doc.test.js:106 asserts it equals LAYER_DEFAULTS; derive it as OVERLAYS already is and drop that test.
  - [ ] Remove copied procedures from src/app.js ^app-dedupe
    openRoom and openChannel repeat title, close-panels and move logic; the [lat, lon] map centre is written inline three times beside mapCentre().
  - [ ] Look up data layer keys from DATA_LAYERS instead of repeating them ^layer-keys
    'cta', 'metra', 'access', 'poi', 'intersections' are literals in app.js, layers.js:291 and scripts (build-data, osm-audit, pedway-schematic); mark roles (searchable, routing point) in DATA_LAYERS.
  - [ ] Shared helpers for plurals, the Chicago time zone and limit messages ^shared-idioms
    19 copies of the n === 1 ? '' : 's' ternary, 8 'America/Chicago' literals, and 'at most N' messages built at each call site from LIMITS.
  - [ ] Replace SELF_CONTAINED ternaries with one capabilities object ^capabilities
    app.js has 40 SELF_CONTAINED ? null : … branches; declare once what a self-contained copy lacks (services, channels, scheduler, address lookup) and consult it in one place.
  - [ ] Move domain operations out of src/app.js so it only wires modules ^app-domain after:app-dedupe,capabilities
    savePost, addSharedPin, saveFilteredPosts, remindItem, archiveMyPosts, spotName and channel opening belong in their modules with unit tests; app.js has 18 module-level lets and about 86 onX callbacks.
  - [ ] Split src/channel-view.js into smaller modules ^channel-view-split after:id-grammar
    945 lines and growing the way app.js did; separate rendering, composing, outbox and room handling.
  - [ ] Write architecture rules into AGENTS.md ^arch-rules
    Name the owning module for each kind of constant; derive, never copy; no business logic in app.js; a fix that would cross a module boundary becomes a tl add, not a patch.
- [ ] Add tools to CI and release that flag duplication and module-boundary problems ^arch-tools
  The 2026-12-20 review found problems no check catches. CI's test job uses the shared workflow (curtcox/Tools-for-pages-with-state-in-URL-fragments), so checks go in npm test or a new job in .github/workflows/ci.yml before stage.
  - [ ] Survey tools that would have flagged the review's findings, and choose some ^arch-tools-survey
    Candidates: jscpd (copy-paste), dependency-cruiser (import rules), ESLint max-lines/complexity/no-restricted-syntax, knip (unused exports). Must work buildless and offline from npm; prefer devDependencies pinned like the rest. Record which finding each would have caught.
  - [ ] Fail the build when an owned grammar regex appears outside its module ^literal-guard after:id-grammar
    A unit test in tests/ that scans src/ and scripts/ for the handle, ULID, OSM id, geohash and channel patterns; cheap, no new dependency.
  - [ ] Add copy-paste detection with a threshold that only goes down ^dup-check after:arch-tools-survey
    Start at today's level so CI passes, then lower it as arch-dry tasks land.
  - [ ] Add module size and complexity limits ^size-limits after:arch-tools-survey
    Ratchet from current sizes (app.js 1065, channel-view.js 945 lines) so neither can grow.
  - [ ] Add import-boundary rules ^dep-rules after:arch-tools-survey
    For example: nothing imports app.js, pure modules (doc, channels, data-layers, geo) import no DOM or Leaflet, scripts import only shared pure modules.
  - [ ] Run the new checks in CI before deploy and list them in AGENTS.md ^arch-ci after:dup-check,size-limits,dep-rules,literal-guard

## Done and decided

- [x] Domain: stay on curtcox.github.io/pedway for now ^domain
- [x] Base map refreshes stay manual, and the self-contained copy stays a local build option ^base-refresh
  Data refresh workflow dispatch with base; npm run stage -- --self-contained.
  See docs/map-layers.md#still-open.
- [x] Data history H1–H4 and the ?data=<id> snapshot viewer ^data-history
  scripts/stage.mjs --include-history serves older compatible snapshots and data/index.json, keeping offline-assets.js precached at one snapshot.
  See docs/data-history.md.
- [x] Pedway diagram view and routing ^diagram
  src/schematic.js, src/routing.js, src/diagram-view.js; npm run data:audit (scripts/osm-audit.mjs).
  See docs/map-layers.md#pedway-schematic.
- [x] Enrich unnamed entrances with building names at build time ^entrance-enrichment
  src/access-enrichment.js, 104/122 matched.
- [x] Media, channels and scheduling ^media
  Per-upload 1/3/12-month HashBin retention picker, expiry tracking and Renew on HashBin in media popups, the viewer and Share.
  See docs/media-and-chat.md.
- [x] Fragment Kit 0.6.0, SubEtha and cronly ^kit-services
  Default caps of $1/month per service and $2/month overall; Shared with you counted in the toolbar and channel list.
  See docs/services-plan.md.

## Diagnostics

- [ ] Fragment Kit releases "Report a problem" (its ^diag-kit) ^diag-ready who:fragmentkit #external
  Fragment Kit v0.12.0 is released (2026-12-23) with it
- [x] "Report a problem": send a diagnostic log through SubEtha ^diagnostics needs:tests who:claude after:diag-ready done:2026-12-23
  Owner decisions 2026-12-22. An app sends a log only when the person agrees: they press "Report a problem", or accept the offer made after an error. They see exactly what will be sent first. Tokens, keys and message contents are always removed. Reports are encrypted on the sender's device; only the topic's owner, and agents the owner gives a read-only key, can read them. Everyone can report, signed in or not. An unpaid user can send 5 reports an hour and 20 a day from one device; a report sent in parts counts once.
  Take it from the pinned Fragment Kit release, set this app's topic in its configuration (none in a fork until its owner sets one), and record this app's own steps and errors. Leave out locations and routes. Test that reporting works signed out, that planted secrets are removed, and that nothing is sent without agreement. Disclose it where the app says what it sends.
  Claimed with --force: ^diag-ready is external and stays open here, but Fragment Kit v0.12.0 is released
  Fragment Kit v0.12.0; its problem report contracts pass in Chromium, desktop and phone. Off until the owner runs subetha reports init @you/pedway-reports and sets PROBLEM_REPORTS (feedback.problemReports) in src/config.js: docs/problem-reports.md
  Now on Fragment Kit v0.12.1: an error is reported without its message when the document can't be read, and the report panel loads its QR code only when used
