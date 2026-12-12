# Fragment Kit 0.6, SubEtha and cronly

A plan to move Pedway to Fragment Kit 0.6.0 and use its SubEtha and cronly
services so people can share maps and pins, set reminders for future events,
use and establish place channels, and see unread channel posts on the map. It
extends [media-and-chat.md](media-and-chat.md) (channels C, scheduling S) and is
part of [PLAN.md](../PLAN.md).

Status: built, except what needs other repositories (see "Changes in other
repositories"). Fragment Kit is vendored from its main branch (`a2e6178`,
which adds cronly one-time runs and SubEtha `topics:setup`) in
`vendor/fragment-kit-v0.6.0/` until a release has those; `vendor-sync --check
--published` waits for it. Re-vendor from the release that has them (0.7.0
unless 0.6.0 is cut from `a2e6178`) and rename the directory with it.

## As built

Each part is tested with stand-ins for SubEtha, cronly and the
devicebasedauth.org frame (`tests/browser/channels.spec.js`, `events.spec.js`,
`a11y.spec.js`, and unit tests for each module). Where the build differs from
the plan below, this list wins.

* **K, D.** `src/kit.js` imports the kit; `src/services.js` opens its services
  (frame 1.2, caps of $0.25 a day and $2 a month for each service).
  `src/dba-frame.js` is gone. **D3:** the kit's `send` still makes its own key
  per quote, so posts of 1¢ or less go without asking, a send whose answer was
  lost is looked for before it is sent again, and readers show one copy of an
  item. Posts no longer set a content type, which the kit's `send` cannot set.
* **U.** `src/unread.js` counts and `src/unread-layer.js` draws badges, lifted
  above their place so they do not cover its marker. Shares count as well,
  in their channel or in **Shared with you**.
* **SH.** Shares are their own message body, not new post kinds:
  `{ pedway: 'share', v: 1, kind: 'map' | 'pin' | 'event', … }` (`src/shares.js`),
  under 4,096 bytes. A map share carries its `#v1.` fragment, or a `#<cid>`
  short link: **Save short link (HashBin)** in Share saves maps up to 1 MiB
  through `devicebasedauth.org` (3-month default retention), and **Post to a
  channel** saves maps whose `#v1.` link exceeds 4,096 bytes automatically so
  long maps can be shared on SubEtha without a HashBin client ID. A pin or event
  share carries the item, with its note cut to 1,000 characters and the map's
  fragment when it was cut. Shared pins from followed people show on the map
  (`src/shared-pins.js`) with **Add to my map**, **Open its map** and **Hide**.
* **C8.** Spot channels (`s-<geohash9>`) and a pin's or event's `ch` are built,
  and a spot's name travels in the poster's profile. **Setting policy from the
  app** is built: once a post shows its channel or profile is private, Pedway
  calls `subetha.setPolicy` with public reading, 30 days and caps of 10¢ a day
  and $1 a month, and says so. It asks devicebasedauth.org for SubEtha's
  `topics:setup` (curtcox/subetha#3, curtcox/device-based-auth#1). A browser that
  connected before asks again for it when it next connects. When SubEtha
  refuses, the one-time console step shows as before. Reminders stay private. **Open a channel here** is in pin and event popups.
  A long press on the map still adds a pin, whose popup then opens the spot's
  channel; there is no separate long-press menu.
* **E1.** As planned (`src/events.js`, `src/events-layer.js`,
  `src/event-editor.js`). An event is shared with **Share** as an `event` share
  rather than an event post kind.
* **E2, E3.** cronly jobs take no input, so there is **one action per job**
  (`pedway--r-<id>` for reminders, `pedway--p-<id>` for posts), each POSTing its
  whole SubEtha message, instead of one `pedway--publish` action. The kit cannot
  delete actions, so **Cancel** removes the job and leaves its action, which
  costs nothing while no job runs it. Something that happens **once within 30
  days** is a job with no schedule and one cronly one-time run at its UTC time
  (`cronly.once`, priced as scheduling plus the run); **Cancel** cancels the run
  (one already on its way cannot be), then the job; a one-time job has no
  **Pause**, which would make cronly refuse its run, and **Scheduled** says when
  cronly refused one or needs it checked. Further ahead it is a yearly schedule,
  removed once it ran, as before. **Remind me** is on events, pins, places, media
  items and channel posts, and in **Scheduled** (More); it is left out where
  scheduling is not available.
  **Scheduled** lists jobs with **Run now**, **Pause**/**Resume** and **Cancel**
  (no editing: cancel and schedule again), and turns on notifications for
  reminders. A repeating post is the same message each time, so readers see it
  once; the dialog says so. Modules: `src/reminders.js`, `src/scheduler.js`,
  `src/schedule-dialogs.js`; `service-worker.js` imports the kit's `sw-push.js`.
* **Fixed on the way:** mobile checkboxes in the layers panel met the 24-pixel
  target size only on desktop; a data loading error was cleared by the next
  navigation.

## Where things stand

* **Fragment Kit.** Pedway vendors v0.5.0, the newest release. The kit's next
  version, 0.6.0, is prepared but not released: its changelog says to cut it
  from `536d063`, and the commits after that (DBA frame 1.4 pending operations,
  notjustme.us, P2PMFA signed links, Firefox frame fixes) are planned for 0.7.0,
  even though `package.json` at HEAD already says 0.6.0. The reusable workflows
  have newer tags: `test.yml@v6` (apt mirror ranking and fallbacks; same inputs
  as v4). `pages.yml` is unchanged since `@v2`.
* **What 0.6.0 adds** (`src/connect/`): `createServices`, a client for the
  devicebasedauth.org (DBA) frame at protocol v1.2 with app manifests,
  per-site budgets and quote-then-confirm paid calls; SubEtha (`whoami`, `send`,
  `subscribe`, `poll`, `get`, `ack`, Web Push), cronly (jobs, actions, runs,
  triggers, `explainCron`, dry-run quotes), HashBin through DBA (uploads up to
  1 MiB, aliases), balances, and Connect, Jobs and Messages panels;
  `src/offline/sw-push.js` for text notifications.
* **What Pedway has** (C1–C4, part of C2 and C5): channel naming and the post
  format, place channels with following, reading, posting, replies, an
  IndexedDB outbox and offline reading, posts on the map, community lists,
  profiles and mentions. It talks to DBA with its own `src/dba-frame.js` at the
  legacy `/frame/v1/` and reads SubEtha with its own `src/subetha.js`.
  (media-and-chat.md still marks profiles and lists as not built; it should be
  brought up to date when U lands.)
* **What the kit does not do.** Its SubEtha client reads only the connected
  user's own topics, through the paid frame, and drops any message from another
  handle. It has no API for topic policy (`public_read`, retention, caps). Its
  `send` needs a fresh quote and confirmation (valid ten minutes) and makes its
  own idempotency key per quote, which does not fit an outbox that retries
  across reloads. cronly has no one-shot schedule (`cron` or none, plus
  `missed: skip | run_once`). It can, however, authorize an action with the
  job's own DBA proof (`Authorization: {{dba.subetha.us}}`), which removes the
  manual SubEtha token in S1.

## Decisions

| Concern | Decision |
| --- | --- |
| Kit version | **0.6.0, released first.** The release is cut upstream from `536d063` (K0); Pedway vendors the release, so `vendor-sync --check --published` can compare it with the published manifest. 0.7.0's work is not needed for anything here. |
| Who reads what | **Credentialed calls go through the kit** (connect, post, own topics, push, cronly). **Public reading stays Pedway's** (`src/subetha.js`): other people's `public_read` topics, read without the frame or any credential, free to the viewer. |
| Sharing maps and pins | To **a place channel** (the place's or any chosen channel) and to **the sharer's followers** (a new `pedway_shared` topic). No per-person inbox: it would need `allowed_publishers` on another user's topic. |
| Reminders | **Personal reminders**, **events carried in maps**, and **scheduled channel posts**, all as cronly jobs on one `pedway--publish` action. Reminders publish to the private `pedway_reminders` topic and arrive by Web Push. |
| Establishing channels | **A SubEtha change** lets an app device set policy on its own `pedway_*` topics, so opening a channel needs no console step. Channels can be set up **at map pins and at any point**, not only at places in the data. The console step stays as the fallback until the change is deployed. |
| Unread counts | **Kept and computed on the device.** A count is posts newer than what the viewer last saw in that channel, from people they follow, not muted or hidden. Nothing about reading travels to anyone. |

## K: Fragment Kit 0.6.0

### K0. Release 0.6.0 upstream (kit repository)

* Cut `v0.6.0` from `536d063` with its `manifest.json` and
  `fragment-kit-v0.6.0.tgz` release assets, as earlier releases were. Move the
  later commits' changelog entries under 0.7.0 and bump `package.json` at HEAD
  to 0.7.0-dev, so HEAD and the release never share a version with different
  bytes (vendor directories are immutable per version).

### K1. Vendor it

* `node vendor/fragment-kit-v0.5.0/tools/vendor-sync.mjs --target . --to v0.6.0
  --without-browser-engine`, then delete `vendor/fragment-kit-v0.5.0/`.
* About 47 files name `vendor/fragment-kit-v0.5.0`. Before the bump, route every
  import in `src/` through one module, `src/kit.js`, that re-exports what the app
  uses, so later upgrades change one import path plus the tooling below.
* `package.json` `check`: the new path, `--to v0.6.0`, and `--published`.
* `.github/workflows/ci.yml`: `kit-path`, and `test.yml@v6`. `pages.yml` stays
  `@v2`.
* `service-worker.js`, `index.html`, `scripts/stage.mjs` and the tests: the
  new path.

### K2. Contract changes

* **HashBin SDK.** `HashBinStore` now loads SDK v0.6.0. Flip `SKIP` in
  `scripts/stage.mjs` to leave out v0.4.0, update the SDK stand-in the tests use
  for publishing (`tests/hashbin-media.test.js` and the browser suite), and check
  that the redirect fallback for a blocked window still restores the map (M3).
* **HashBin names.** `@name` and `256t.us/@name` links now resolve through
  `hashbin.org`. Either add `connect-src https://hashbin.org` and list it in
  About as used for links, or keep the policy closed and let such links fail with
  a clear message. Recommendation: allow it, since `hashbin.org` is already
  listed for publishing.
* **Staging.** `src/connect/` and `src/offline/sw-push.js` ship; `src/feedback/`
  and anything the app does not load go in `SKIP`. Regenerate the offline
  manifest.
* **URL state.** 0.6.0 itself has no URL-format change (signed links are 0.7.0),
  but run `tests/browser/links.spec.js` and the compat builds to confirm.
* `npm test`, `npm run check`, the browser suites on all three engines, and the
  compat job all pass before K is merged.

## D: services through the kit

### D1. Configuration

`src/config.js` gains `services`:

```js
services: {
  dba: { frame: 'https://devicebasedauth.org/frame/v1.2/' },
  subetha: { routes: ['dba'], namespaces: ['pedway'],
             actions: ['publish', 'subscribe', 'notify'], push: { notification: 'text' },
             budget: { month: 1 } },
  cronly: { routes: ['dba'], namespaces: ['pedway'],
            actions: ['read', 'run', 'change'], budget: { month: 1 } },
  deployments: { 'https://curtcox.github.io': { dba: true } },
  purpose: 'Post to place channels, share maps and pins, and send yourself reminders.',
}
```

* `github.io` is a shared host, so the kit turns DBA off there unless the
  deployment opts in, and the consent says the origin is shared. A custom domain
  (`^domain` in TASKS.md) would remove the warning; the plan works either way.
* Grants stay `@me/pedway_*` on SubEtha (unchanged) and `pedway--*` on cronly.
* The self-contained build keeps `services` unset, so nothing loads.

### D2. Connecting

* Replace `src/dba-frame.js` with `createServices` and the kit's Connect panel
  (`src/connect/ui/connect.css`), shown inside the channel dialog as the frame is
  today. The handle comes from `services.subetha.whoami()` and stays a viewer
  setting.
* Moving from frame v1 to v1.2 means a new consent: people who connected before
  are asked once more, and the channel says why.
* The status bar shows the month's spend from `services.balances()`.

### D3. Posting through the outbox

The outbox (C4) needs a stable idempotency key per post and sends without a
click when the connection returns. Ask the kit (0.6.x) for:

* `subetha.send(name, message, { idempotencyKey })` taking the caller's key, and
* a standing per-call price limit, approved once at Connect, under which sends
  go without a quote and confirmation each.

Until that lands, posts still go into the outbox; a send needs a click again
(**Send now** quotes all waiting posts once and confirms them together), and the
outbox key is `pedway-<item id>` only for posts sent the old way. Public reading
(`pollTopic`, `streamTopics`) does not change.

## U: unread posts on the map

* **What counts.** For each channel, the newest message id the viewer has seen
  there (`lastRead`, a ULID, in `pedway-channels`). Unread means kept posts with a
  newer id, from followed handles, not the viewer's own, not muted or hidden.
  Opening a channel, or scrolling its thread to the end, moves `lastRead`.
  A channel the viewer has never opened counts its posts from the last 7 days,
  so following someone does not light up a month of history.
* **Which channels are watched.** Followed channels, channels this device keeps
  posts from, and channels a map names (a pin's channel, U below). Place channels
  in view are not polled one by one, because every read costs its owner a request.
  Watched topics are first polled one at a time, as today, and then one stream
  carries the ones that exist, resumed with `since=`. Up to 50 topics; past that,
  the 50 most recently active.
* **On the map.** A new layer, **Unread posts** (under *On this map*, on by
  default, its switch in the link), draws a count badge at each watched channel's
  centre (`locateChannel`): the place, the pin, or the area. Badges show "9+"
  past nine, have the accessible name "3 unread posts at Macy's", and open the
  channel. Pins and data places that have a channel show the badge on their own
  marker instead of beside it.
* **Elsewhere.** The channel list shows each count, the toolbar's **Channels**
  shows the total, and, where supported, `navigator.setAppBadge` shows it on
  the installed app's icon.
* U needs neither the kit nor any SubEtha change and can be built before K.

## SH: sharing maps and pins

* **Post kinds.** A post's item gains two kinds, used on channels only:
  * `map`: `src` is the map's HashBin CID or its `#v1.` link on Pedway's own
    origin, with the map's title as `text`. A link longer than SubEtha's 4,096-byte
    message needs HashBin (`^hashbin-client` in TASKS.md, or HashBin through DBA, which 0.6.0 adds and
    which may not need the client ID; see open questions).
  * `pin`: the pin itself (`at`, `label`, `icon`, `color`, and its note, cut to
    the post's 1,000 characters with a link to the full map when longer).
  Older app versions skip posts they cannot read, so this changes no existing
  behaviour. A map document never stores these kinds: **Save to map** turns a pin
  post into a pin and a map post into a link item.
* **Share to a channel.** **Share** gets **Post to a channel**; a pin's popup gets
  **Share**. Both default to the channel of the pin's place, or its area, and
  allow any followed channel or a `#` name.
* **Share with my followers.** A new topic, `@<handle>/pedway_shared`, listed in
  the profile. Followers read it like any channel. A **Shared with you** list
  (in the channel list) shows maps and pins from people the viewer follows, with
  its own unread count.
* **Opening.** A map post shows a card ("Map: Lunch route from Ogilvie, from
  @alice on SubEtha") with **Open**, which adds a history entry as opening a file
  does. A pin post shows on the map like other posts, with **Add to my map**.

## C8: establishing channels at places, pins and points

* **Setting policy from the app.** With the SubEtha change (below) and a matching
  kit call (`subetha.policy(name, { publicRead, retentionS, caps })`), the first
  post to a new public channel sets `public_read`, 30 days' retention and the
  daily and monthly caps, after the poster agrees to them. If SubEtha refuses
  (the change is not deployed yet), the channel falls back to today's console
  step.
* **Spot channels.** A new channel kind for points with no place in the data:
  `@<handle>/pedway_s-<9-character geohash>` (about 5 m). **Open a channel here**
  is in a pin's popup and in the map's long-press menu.
* **Pins carry their channel.** A pin gains an optional `ch` (a place, area or spot
  channel name) in the map document, so whoever opens the map sees the pin's
  channel and its unread badge. Older links are unchanged; a newer link opened
  by an older app shows the "made with a newer version" notice.
* **Names.** A spot channel's name is the pin label it was opened from, carried in
  the poster's profile (`channels` entries gain an optional name, 80 characters)
  and in each post's `title`.

## E: events, reminders and scheduled posts

### E1. Events in maps

* `map.events`: up to 100 items `{ id, title (120), start, end?, at, place?, md
  (2,000), ch? }`, times with their UTC offset like media items, normalized like
  pins.
* An **Events** layer (calendar markers) and popups with the Chicago time,
  place, note, **Remind me**, **Add to calendar** (an `.ics` file made in the
  browser, needing no service) and **Channel** when it has one.
* **Add event** sits beside Add pin and Add media. Events export in the map file
  and as GeoJSON points (`pedwayEvent`), and can be posted to a channel as an
  `event` post kind.

### E2. Personal reminders

* **Remind me** on an event, pin, place, post or media item, or on its own, with
  a time and a lead (at the time, 15 minutes, an hour or a day before).
* One cronly action, saved at first use:
  `pedway--publish`: `POST https://subetha.us/` with
  `Authorization: {{dba.subetha.us}}` and the body `{{input.subetha_message}}`.
  The job's own DBA proof authorizes it, so the user never makes a SubEtha
  token.
* Each reminder is a job `pedway--r-<id>` publishing to the private
  `@<handle>/pedway_reminders`, with `timezone: America/Chicago`, quoted with
  `?dry_run=1` before saving. The message names the item and its place.
* **One-shot.** Until cronly has run-at schedules, a one-time reminder is a
  date-and-time cron expression. The app removes the job once `runs.list` shows
  it ran, and each message carries its `due` date, so a firing a year later is
  ignored by the app and the worker.
* **Delivery.** `services.push.enable({ names: ['reminders'] })` from a click,
  and `sw-push.js` imported into `service-worker.js`. Tapping a notification
  opens the app, which fetches the message (`subetha.get`) and flies to the place.
  Reminders also show in the app when it opens, for browsers without push. On
  iOS, push works only for the app added to the home screen, and the dialog says
  so.
* **Scheduled** in More lists jobs (`cronly.jobs.list`, prefix `pedway--`) with
  their next and last runs, and edit, pause, run now and cancel. It uses the kit's
  Jobs panel where it fits.

### E3. Scheduled channel posts

* **Post later** and **Repeat** in the compose box (daily, weekly on chosen days, or
  a cron expression shown in words with `explainCron`), on the same
  `pedway--publish` action, to the poster's own channel topic.
* The schedule dialog says that a HashBin file in a scheduled post is public from
  upload.

## Hosts, About, offline and the self-contained build

* `src/deployment.js` and About add `cronly.org`, which the frame calls for
  scheduling, and `hashbin.org` for names (K2). The page's `connect-src` and
  `frame-src` otherwise stay as they are: the kit sends every credentialed call
  through the frame.
* Privacy in About: cronly sees reminder and scheduled post texts and times;
  reminders stay in a private topic; read positions for unread counts stay on
  the device.
* Offline: creating reminders and schedules needs a connection; **Scheduled** shows
  the last list it read. The self-contained build hides U's network reads (badges
  for kept posts still show), sharing, channels and scheduling.

## Changes in other repositories

| Repository | Change | Needed by |
| --- | --- | --- |
| Fragment Kit | Release 0.6.0 from `536d063`; HEAD moves to 0.7.0-dev. | K |
| Fragment Kit | `subetha.send` with a caller's idempotency key, and sends under a standing per-call limit without a quote each. | D3 (until then, one click per batch) |
| Fragment Kit | `subetha.policy()`/`setPolicy()` (`topics:setup`) and `cronly.once`: **done** on main (`a2e6178`); in no release yet. | C8, E2, E3 |
| subetha | Let a DBA app device set `public_read`, `retention_s` and caps on its own namespace's topics: **done** (action `topics:setup`, curtcox/subetha#3, merged 2026-12-07). | C8 |
| devicebasedauth.org | `subetha:topics:setup` in the catalog: **done** (curtcox/device-based-auth#1, merged 2026-12-07). | C8 |
| cronly | One-shot run-at schedules: **live** since 2026-12-06 (docs/one-shot-runs.md). | E2, E3 |
| cronly, devicebasedauth.org | Confirm `{{dba.subetha.us}}` action proofs are deployed. | E2, E3 |
| devicebasedauth.org | Frame v1.2 deployed; `subetha:notify` in the catalog. | D, E2 |

## Order

1. **U** (unread counts): no outside dependency.
2. **K0**, then **K** and **D** together.
3. **SH**, then **C8** (console fallback until SubEtha's change).
4. **E1**, then **E2**, then **E3**.

Each step updates PLAN.md, media-and-chat.md and README as it lands.

## Tests

* Unit: unread counting (lastRead, mutes, the first-open window); `map`, `pin`
  and `event` post encoding under 4,096 bytes; `map.events` and pin `ch`
  normalize; spot channel names; cron expressions for Chicago times across DST;
  one-shot clean-up and stale `due`.
* Browser (network mocked, fake DBA frame): the 0.6.0 Connect consent; posting
  through the kit; badges appear, clear on open and survive reload; share a pin to
  a channel and to followers and open it; set a reminder and get its notification
  in Chromium; the Scheduled list; axe on every new dialog and panel; the
  self-contained build contacts nothing new.

## Open questions

1. ~~Can map sharing use HashBin through DBA (0.6.0, uploads up to 1 MiB) instead
   of waiting for Pedway's HashBin client ID (`^hashbin-client` in TASKS.md)?~~ **Yes, built:**
   Share offers **Save short link (HashBin)** via DBA up to 1 MiB (with a 1-,
   3- or 12-month retention picker), and posting a long map (>4,096 B) to a
   channel saves it to HashBin first automatically.
2. ~~Custom domain or `curtcox.github.io` (`^domain` in TASKS.md)?~~ **Decided:** stay on
   `curtcox.github.io/pedway` for now.
3. ~~Default monthly caps: $1 each for SubEtha and cronly, as channels use now?~~
   **Decided:** keep current defaults ($1/month per service, $0.25/day and
   $2/month overall).
4. ~~Should **Shared with you** count toward the map's unread badges, or only the
   channel list?~~ **Decided:** keep current behavior (counted in the toolbar
   and channel list, not as a map badge).
