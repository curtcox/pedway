# Pedway: work: archive

Finished tasks moved from [TASKS.md](TASKS.md) by `tasklines archive`. Their names are not reused there.

## Still open

- [x] Make the WebKit media-popup and Events popup tests pass reliably in CI ^webkit-popup-flake done:2026-12-12
  2026-12-12 run 48991349586 (a326ecd): a11y.spec.js:38 failed in Linux WebKit on both attempts, events.spec.js:87 flaked; the rerun passed. Same code, runner image, WebKit 2370 and shared workflow as the passing 2026-12-09 run.
  CI trace: .media-ask is attached with no hidden attribute but checkVisibility() is false, and the popup body below the byline is laid out but unpainted. Passes 12/12 on macOS WebKit, even with 8 workers, so reproducing needs Linux WebKit (the Playwright Docker image).
  Cause: the kit's reduced-motion rule (transition-duration .01ms on *) turns on transitions for every property; Linux WebKit left visibility transitions running for seconds, hiding popups. style.css now sets transition-property none under reduced motion. Playwright 1.64.1 Linux image at CI's 4 CPUs/2 workers: the two tests failed 8/10 before, passed 10/10 after; macOS Chromium and WebKit suites pass, Linux Firefox 141 passed.
  Fragment Kit v0.8.1 has the same rule; fix it upstream so other apps don't need the override.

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
