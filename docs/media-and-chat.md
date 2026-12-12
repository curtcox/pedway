# Media, channels and scheduling

A plan for photos, audio, video and text chat tied to times and places on the
map, published through HashBin and other shared links, carried live by SubEtha,
and scheduled with cronly. Part of [PLAN.md](../PLAN.md).

Status: M1–M6 (media in links, adding, publishing, other links, filtering and
viewing), C1–C7 (channels, following/profiles, posting text/links/media, offline
outbox and reading, viewer-side moderation, hosted rooms with console-step
fallback, and archives beyond 30 days) and S (scheduling via cronly, as
[services-plan.md](services-plan.md) E2 and E3 describe) are built and tested
against stand-ins for HashBin, SubEtha, cronly and the devicebasedauth.org
frame. Files up to 1 MiB and post archives publish to HashBin through
devicebasedauth.org (Fragment Kit 0.6.0) without a client ID; HashBin's own
publish window (up to 5 MiB) switches on when `hashbinClientId` is set in
`src/config.js`. Milestones are M (media in links), C (channels) and S
(scheduling).

## Goals

* A photo, sound or video belongs to a **time** and a **place**: when it was
  taken, where (a point, a level, and the place it is at, such as Macy's) and who
  published it.
* Anyone opening a map can **filter** what it holds by time, location and
  publisher, and see the result on the map and as a list.
* Media is **published through shared links**: HashBin (content-addressed,
  verifiable), plus links the app does not host (SubEtha attachments, direct
  file URLs, video and photo sites).
* **Place channels** (Macy's, Clark/Lake, an entrance) and **topic channels**
  (lost and found, events) carry live text and media posts through SubEtha, and
  people subscribe to the places and topics they care about.
* **Scheduled posts and reminders** go through cronly.
* The rest of the app keeps its promises: a shared map stays one link, opening a
  link never tracks the viewer, the app works offline (posts queue until there
  is a connection), and the self-contained build still contacts no other server.

## Decisions

| Concern | Decision |
| --- | --- |
| Accounts and costs | **Each user brings their own accounts.** Publishing media uses the poster's HashBin account; their posts live in topics in their own SubEtha account, which pays for its readers; their schedules run in their own cronly account. There is no `@pedway` operator account and no server of the app's own. Reading public posts needs no account. |
| Publisher identity | **Linked accounts only.** Posting needs a devicebasedauth.org (DBA) device linked to a SubEtha account. A post's publisher is the SubEtha handle whose namespace it was published in: only Alice's account can publish under `@alice/`, so the handle cannot be forged on the relay. |
| Moderation | **Viewer-side only.** Viewers follow, mute and hide on their own device. There is no operator role and no report queue. Because a viewer only ever reads the handles they follow (or a list they chose to open), strangers cannot push posts at them. HashBin's own dispute process covers unlawful media stored there. |
| Order | **M (media in links) first**, then C (live channels), then S (cronly). |
| How the app reaches the services | Through the **DBA frame** (an iframe on `devicebasedauth.org`) for every credentialed call to SubEtha and cronly, and HashBin's own browser SDK (hosted approval, optionally an allowance) for uploads. The app's page never holds a token. |
| One post format | A **media item** in a map link and a **post** on a channel share one shape (below), so a channel post can be saved into a map and a map item can be posted to a channel. |

## The media item

One object, used in the map document (M) and as the body of a channel post (C):

```jsonc
{
  "id": "m01JD5Z8W3V6X",            // ULID; also the dedupe key
  "kind": "photo",                  // "photo" | "audio" | "video" | "text" | "link"
  "src": { "cid": "…", "ext": "jpg", "type": "image/jpeg", "size": 812345 },
                                    // or { "url": "https://…", "type": "…" } for any other link
  "w": 1600, "h": 1200, "dur": 42,  // optional pixel size and duration in seconds
  "at": "dp3wmbxyz",                // 9-character geohash, like pins
  "level": "pedway",                // optional: "pedway" | "street"
  "place": "w114824291",            // optional: the OSM id of a place, station, entrance or building
  "time": "2026-11-28T17:05:00-06:00",  // when it was taken or recorded
  "by": { "name": "Alice", "handle": "alice" },  // see "Publisher" below
  "text": "Holiday windows are up."  // caption or message, ≤ 1,000 characters, markdown
}
```

An item holds `id`, `kind`, `src`, `w`, `h`, `dur`, `at`, `level`, `place`,
`time`, `by` and `text`, and `from` (`{ "topic": "@alice/pedway_p-w114824291",
"id": "<message id>" }`) once it came from a channel post (C1). A thumbnail
field was planned for M3 and left out (see M3).

* `normalize()` treats it like a pin: unknown fields, places outside the Chicago
  box, bad types and oversized values are rejected. Limits: 200 items per map,
  an id of 32 characters, `text` 1,000 characters, `by.name` 80, URLs 2,000.
  `time` must carry its offset from UTC
  (`-06:00` or `Z`), so an item's moment is never ambiguous; it is shown as
  Chicago clock time. A `src` is a valid 256t CID or an http(s) URL with no user
  name or password, and a `type`, when given, must fit the kind (`image/` for a
  photo). Optional fields are left out when absent, to keep links short.
* `place` uses the ids already in the data snapshot (Macy's is the building
  `w114824291`). If a snapshot loses the place, the item keeps its `at` and
  shows without a place name.
* **Publisher.** In a map link `by` is whatever the map's author wrote, so the
  app shows it as "named in this map". On a channel `by.handle` comes from the
  topic the post arrived on, never from the post body, and is shown as verified.
  A map item saved from a channel keeps a `from` field (`@alice/pedway_p-w114824291`
  and the message id) so it can be checked again while the message is retained.

## M: media in shared links

### M1. Media in the map document (built)

* `map.media` (the array above) is in the document (`src/doc.js`,
  `normalizeMediaItem`), defaulting to `[]` so older links stay valid. Tests:
  `tests/media.test.js`.
* Each item is a marker with a camera, microphone, film, speech-bubble or link
  icon (`src/media-layer.js`), in the **Photos, sound, video and notes** layer, on
  by default, under a new *On this map* section of the Layers panel. Like pins,
  markers show at every zoom and the *Streets only* view does not hide them.
  Clustering waits until maps hold enough items to need it; the 200-item limit
  keeps an unclustered map usable.
* The popup gives the kind and place ("Photo at Macy's", the name looked up in
  the data snapshot, buildings included), the time in Chicago, the level, the
  publisher "as named in this map", the caption (sanitised markdown), size and
  duration, an **Open …** link to the file in a new tab with the host it is on,
  the location with **Copy** and **Open in…**, and **Remove from map**. Nothing
  is loaded from the media's host until the viewer opens the link.
* Export: the map file carries `media` as is. GeoJSON writes each item as a
  point with `name` (its kind), `description`, `time`, `url`, `place`,
  `publisher` and `geohash` for other tools, and the whole item under
  `pedwayMedia`, which import reads back (keeping a coarse geohash). An item
  this version cannot read is left out and counted, never turned into a pin.
  Adding a GeoJSON file to a map skips items already on it.
* Items arrive in links, map files and GeoJSON, and from **Add media** (M2).
* Link length: an item is about 250 characters once
  compressed, so a map with dozens of items still fits in a link. Larger maps
  fall back to HashBin (the existing CID link) or a file, as maps with many pins
  do today.

### M2. Adding media (built)

**Add media** (beside Add pin; in **More** on phones, where the toolbar keeps to
one row) opens a dialog (`src/media-editor.js`) offering: take or choose a photo,
record sound, record video, choose a sound or video file, add a link, or write a
note. The second step asks for the caption, time, location, place, level and
name, then adds the item and opens its popup.

* **Files stay in this browser until published (M3).** A file is added under its HashBin CID,
  computed in the browser, and its bytes are kept in IndexedDB
  (`src/media-store.js`, database `pedway-media`). The map names the file from
  the start, so publishing it later changes nothing in the map. Until then the
  author's popup shows the file from that copy, and anyone else sees the time,
  place and caption and an **Open** link that has nothing behind it yet; the
  dialog and the popup both say so. A browser that cannot keep files (some
  private windows) can still add links and notes.
* **Time** comes from the photo's EXIF `DateTimeOriginal` (with
  `OffsetTimeOriginal` when the camera wrote one, else read as Chicago time),
  the recording's start, or now, in a Chicago-time field the viewer can change.
  The camera's exact time, to the second, is kept unless the field is changed.
* **Where** starts at the current GPS fix when it is better than ±60 m, else the
  map centre. **Map centre**, **My location** and, for a photo that recorded
  one, **Where the photo was taken** (never used unasked) fill it, and it takes
  any location format by hand. Tapping the map to place an item is left for
  later: the dialog covers the map.
* **Place** lists named places, stations, entrances and buildings within 150 m,
  nearest first (`nearbyPlaces` in `src/media-input.js`). A point inside a
  building, or within 30 m of a place, starts with that place chosen; one OSM
  object that is both a place and a building is listed once.
* **Privacy of the poster.** Photos are re-saved through a canvas as JPEG, at
  most 2,048 px across and under the size limit, which leaves EXIF, including
  position, behind. The dialog says that the time, place and name travel in the
  link. **Round the location to about 150 m** stores a 7-character geohash.
* **Files** can be at most 5 MiB, HashBin's browser limit. Sound and video files
  are kept as they are; MP4 and QuickTime files whose metadata records a location
  (`©xyz`, `loci` or Apple's `location.ISO6709` key in `moov`) are refused with
  an explanation rather than rewritten.
* **Recording** uses `MediaRecorder` (`src/media-capture.js`): MP4 where the
  browser records it, WebM otherwise, at 48 kbit/s for sound and 600 kbit/s more
  for video, and stops by itself before the limit: about 13 minutes of sound or
  a minute of video. The camera and microphone are asked for only on **Start
  recording**.
* The name is remembered in this browser (viewer settings) for next time.
* The page's content policy gains `media-src 'self' blob:` for previews of local
  files; nothing else it may contact changes.

### M3. Publishing to HashBin (built; DBA up to 1 MiB, popup window up to 5 MiB with client ID)

Publishing works through two paths (`src/hashbin-media.js`, `src/services.js`):
files up to 1 MiB (and C7 post archives) upload through Fragment Kit 0.6.0's
`hashbin` service via `devicebasedauth.org` (`hashbin:content:write`, 3-month
default retention, quoted and confirmed before paying), requiring no HashBin
client ID. Once `hashbinClientId` is set in `src/config.js` (`^hashbin-client` in TASKS.md),
HashBin's own publish window handles files up to 5 MiB (tested against a
stand-in for HashBin's window). About lists `hashbin.org` whenever either path
is enabled (hidden in self-contained builds).

* **Publish to HashBin**, in the popup of a file this browser holds and has not
  published, sends the file through the kit's `HashBinStore` client
  (`src/hashbin-media.js`; its SDK, v0.4.0, is vendored with the kit and keeps
  no HashBin credentials on this origin). HashBin's own window shows the file,
  how long it is kept and its price; the poster approves and pays there, from
  their own balance. The SDK is loaded when the popup opens, so the window can
  open within the click.
* **One file at a time.** Nothing is uploaded without that approval. The
  answer is checked twice: the SDK checks that the CID HashBin returns is the
  hash of the bytes sent, and the app that it is the CID the map already names.
  Only then is the file marked as published in this browser (`markPublished` in
  `src/media-store.js`); the map itself does not change.
* **A blocked window.** When the browser blocks HashBin's window, the SDK goes
  by redirect instead (a file over 512 KiB is first saved to the device and
  chosen again on HashBin). The map travels with the request and comes back to
  the app's own page (`https://curtcox.github.io/pedway/`, the callback URL to
  register), which restores it, marks the file and opens its popup. No separate
  callback page is needed.
* **Cancelled or failed** publishes leave the file in this browser, with the
  reason in the popup and the button ready to try again.
* **Show here.** A popup for a HashBin file this browser does not hold offers
  **Show photo here** (or sound, video). Only then is the file fetched from
  256t.us, whole, without credentials or referrer, and checked against its CID;
  a file that does not match is not shown, and says so. It plays from a `blob:`
  URL, which also suits Safari (256t.us does not answer `Range` requests). Files
  over 50 MB open on their host instead. Loading automatically is M4's setting.
* Limit: **5 MiB per file**, as M2 already enforces. That is a full photo, 10–20
  minutes of audio, or about a minute of phone video. Longer video goes in as a
  link.
* **Left out, for now:**
  * *Allowance* (`authorize()` with a monthly cap, so several files publish
    without a window each). It needs HashBin tokens kept in the browser, which
    the kit deliberately refuses on the app's origin. One approval per file is
    the only way until the kit offers a safe place for them.
  * *Thumbnails* (`thumb`). A 256t inline CID carries at most 64 bytes, too few
    for any JPEG, so a thumbnail would have to be its own published file or a
    field of its own. Popups show the file itself on request instead.

### M4. Other shared links (built)

Every item with a file gets a **card** in its popup (`linkCard` and `cardLabel`
in `src/media.js`) that says what the link is and names its host before
anything is loaded:

| Link | Card | How it shows |
| --- | --- | --- |
| HashBin CID (`256t.us/<cid>`) | "Photo file on HashBin (256t.us)" | **Show here**, or by itself when the viewer's setting allows (below), checked against its CID (M3). |
| SubEtha attachment (`subetha.us/file/…`) | "Sound file attached on SubEtha (subetha.us)" | Opens in a new tab, like any direct file. |
| Direct file URL (`.jpg`, `.mp3`, `.mp4`, … or a `type` that says so) | "Video file on example.com" | Opens in a new tab. |
| YouTube, Vimeo, Flickr, Google Photos, iCloud, Dropbox, SoundCloud, Internet Archive | "YouTube (youtu.be)" | Opens in a new tab. No embeds. A site's address is a site even when it ends like a file. |
| Anything else over https | "Link to example.org" | Opens in a new tab. |

* **Viewers are never tracked by opening a link.** Every card but HashBin's says
  "Nothing is loaded from *host* until you open it."
* **Direct files open in a new tab, not in the popup.** Showing them in place
  would need the page's content policy to allow images and media from every
  host, which would also let any address in a map's text load unasked. It stays
  closed: only HashBin files, which the app can check, show in place. SubEtha
  attachments may join them once C puts `subetha.us` in the policy.
* **Load media automatically**, a viewer setting under the media layer in the
  Layers panel (`getAutoLoad` in `src/viewer-settings.js`, never in links):
  * *Never* (default): a HashBin file loads only on **Show here**.
  * *From HashBin*: it loads as its popup opens.
  * *Ask each time*: the first popup with a HashBin file asks "Show photos,
    sound and video from HashBin while this page is open?"; the answer holds
    until the page closes, and **Not now** leaves the **Show here** button.
  Files over 5 MiB (larger than the app publishes) always wait for a tap.
  Files on other hosts always do. The self-contained build has no setting.
* Popups whose content grows after they open (a file from this browser or
  HashBin) are fitted and panned again, and scroll when taller than the map
  leaves room for, so on a phone they never slide under the map's controls.

### M5. Filtering (built)

A **Media** panel (`src/media-panel.js`), opened from the **Media (n)** button
under Layers: a column beside the map, a sheet over its lower part on phones.

* **Kind:** photos, sound, video, notes, links. At least one stays chosen.
* **When:** any time, in the last hour, today (the Chicago calendar day), in the
  last 7 days, or between two Chicago times. A **timeline** under it has a tick
  per item (those in the range stand out) and two handles, which are sliders,
  so they work by keyboard too; moving one sets the range. **Only at this time
  of day** matches items across days, and a window like 22:00–02:00 runs past
  midnight.
* **Where:** in the current view (default), anywhere on this map, at a place the
  items name (listed by name), or within 100 m to 2 km of the map centre; and by
  level (Pedway, street).
* **Publisher:** checkboxes from the `by` names and handles in the map, with
  "No name given" for items that name nobody; "only people I follow" comes with
  C. Shown once a map has two or more.
* Filters live in the link as `map.filter` (`normalizeFilter` in `src/doc.js`),
  so "photos at Macy's last Saturday" is shareable. An empty filter is left out,
  so older links are unchanged:

  ```jsonc
  "filter": {
    "kinds": ["photo"],                       // absent: every kind
    "when": "today",                          // or "hour" / "week", or instead:
    "from": "2026-11-21T00:00:00-06:00",      //   from and to (to is exclusive), either optional
    "to": "2026-11-22T00:00:00-06:00",
    "daytime": ["17:00", "19:30"],            // Chicago clock time, [from, until)
    "where": "place", "place": "w114824291",  // or "all", or "near" with "near": <geohash>, "r": <metres>
    "level": "street",
    "by": ["@alice", "Bob", ""]               // a handle, a name, or "" for no name
  }
  ```

  Muting (C5) is the viewer's and never travels.
* The map shows only the matching markers (the current view aside: *Anywhere on
  this map* only widens the list). The list runs oldest first (`filterMedia` in
  `src/media-filter.js`), with a live count ("3 of 12 in view"); arrow keys,
  Home and End move along it, and choosing an item flies the map to it and opens
  its popup (on a phone the sheet steps aside). The button shows when a filter
  is on.
* An item added while the filter would hide it clears the filter, and says so.

### M6. Viewing (built)

**View**, in every media popup, opens the viewer (`src/media-viewer.js`): a
dialog with the item as large as fits, its time in Chicago time, place, level,
publisher, caption (sanitised markdown), location with **Copy** and **Open in…**,
and **Show on map**, which closes it and opens the item's popup.

* What shows of the file is the same as in the popup, from code they share
  (`src/media-view.js`): this browser's own copy, or a HashBin file on **Show
  here** or by the viewer's setting, checked against its CID, or a card for any
  other link. A note's text is the item itself. Audio and video use the
  browser's own player, so captions carried in the file show where the browser
  supports them; the app adds none.
* **Previous** and **Next** step through the items the map shows, in the
  filter's order (oldest first), with "2 of 5". The current view does not
  narrow it: the viewer goes through everything the filter lets onto the map.
  The arrow keys do the same unless a control that uses them has focus, and a
  sideways swipe across the picture does on phones (a mostly vertical one
  scrolls).
* Escape or **Close** returns focus to the popup's **View** button. axe checks
  the viewer on a photo and on a note.

## C: place and topic channels on SubEtha

### C1. Channels are topics in each publisher's own namespace (naming and posts built)

The names and the post format are built and tested (`src/channels.js`):
`topicName`, `parseTopic`, `channelOf` (an item's place, else its 7-character
area), `encodePost` and `decodePost`. Setting up topics and reading them come
with C3.

With no shared account, a channel is a **naming convention**: every publisher
posts about Macy's to a topic of the same name in their own account, and "the
Macy's channel" a viewer sees is the merge of that topic across the handles they
follow.

| Channel | Topic | Example |
| --- | --- | --- |
| A place in the data | `@<handle>/pedway_p-<osm id>` | `@alice/pedway_p-w114824291` (Macy's) |
| An area with no place | `@<handle>/pedway_g-<7-char geohash>` | `@alice/pedway_g-dp3wmbx` |
| A topic | `@<handle>/pedway_t-<slug>` | `@alice/pedway_t-lost-and-found` |
| Profile | `@<handle>/pedway_profile` | display name, avatar CID, the channels they post to, their latest archive CID |
| Reminders (private) | `@<handle>/pedway_reminders` | only the owner reads it (S3) |

* The namespace is `pedway`, so the app's DBA grant is `@me/pedway_*` and can
  never touch the user's other topics. The frame learns the handle once from
  `GET /v1/whoami`.
* Public channels use the topic policy `public_read`, so anyone can read them
  without an account, and a `retention_s` of 30 days (SubEtha's maximum) so
  people who open the app later can catch up with `since=`.
* The publisher's account pays for its readers' reads and stream connections.
  The app sets a daily and monthly cap on every public topic it creates and says
  so in setup.

### C2. Following and discovery (built)

Built: following by handle and unfollowing in a channel's **People you follow**
(`getFollows` in `src/viewer-settings.js`), **Follow `@handle`** directly on
channel posts, hosted-room posts, map media item popups and the media viewer,
the viewer-side **Only people I follow** toggle in the Media panel (never
written into shared links), and community lists. A map holds one as
`map.follow` (up to 50 handles, left out when empty); **Suggest these people in
this map** puts the viewer's follows there, and opening such a link says "This
map suggests following @alice on its place channels" with **Follow them**.
Profiles are built too (`src/profiles.js`): a handle's `pedway_profile` topic
names it and lists its channels, spot names and latest archive CID (C7).

There is no global directory, by design. A viewer finds publishers by:

* **Community lists:** a shared map link (or HashBin CID) can carry a list of
  handles and channels, "Pedway regulars" or "Block 37 tenants". Opening one
  offers **Follow these**.
* **Following from a post:** any post or map item with a verified handle has
  **Follow**.
* **Profiles:** a handle's `pedway_profile` topic lists the channels it posts to.

Follows, mutes and the last message id per topic are viewer settings in local
storage, never in links unless the viewer shares a community list on purpose.

### C3. Posting and reading (built)

Built (`src/channel-view.js`, `src/channel-list.js`, `src/subetha.js`,
`src/services.js`): a **Channel** button in the popup of every place, station
and entrance opens that place's channel; **Channels** opens topic channels
(`#lost-and-found`), area channels at the map centre, and hosted rooms; reading,
live updates, posting text, links, photos, sound and video (files uploaded to
HashBin via DBA up to 1 MiB or HashBin's window up to 5 MiB when posting or
scheduling), **Post to channel** from any map media item popup, replies, **Save
to map** (which keeps `from`), opening new channels via `topics:setup` (with the
console step as fallback), and posts on the map and in the M5 filters.

* **Connect** (from a click) opens the DBA frame asking for `subetha:publish`
  and `subetha:subscribe` on `@me/pedway_*`, with a monthly spend cap. Until the
  user has linked DBA to SubEtha the app explains the one-time step and links to
  the SubEtha console. As built: `$1` a month, asked from **Connect to post**;
  the handle comes from `GET /v1/whoami` and is kept as a viewer setting. The
  frame's own approval panel shows inside the channel dialog (a modal dialog
  makes the rest of the page inert), and nothing loads from devicebasedauth.org
  before **Connect**.
* **The console step.** SubEtha still lets only an admin credential set a
  topic's policy, and a topic a device creates by posting is private. After a
  post the app polls the topic publicly; when SubEtha refuses, the channel says
  "Only you can read @alice/pedway_p-… so far", links to the console and shows
  the policy to set once per place (`public_read`, 30 days' retention, a daily
  10¢ and monthly $1 cap) with **Copy**.
* A post is a SubEtha message with `content_type: application/json`, the media
  item as its `message` (under SubEtha's 4,096-byte limit, which a long link and
  caption can pass before the item's own limits do), and a plain `title`
  ("Alice: Photo at Macy's") and `tags` (kind, channel, 7-character geohash) so
  ordinary ntfy clients
  show something readable. The body leaves out `by.handle` and `from`: a reader
  takes the handle from the topic and records `from` itself, so a post can name
  only the account it was published in. A reply adds `re`, the id of the message
  it answers, to the body (SubEtha's envelope has no reply field). Anything that
  is not a valid Pedway post is skipped. Media inside a post is a HashBin CID or
  a link, exactly as in M; a single small file may also be a SubEtha attachment.
* Reading: SubEtha accepts several topics per subscription, but answers 404 for
  the whole request when any one does not exist yet, and most followed handles
  will not have posted to most places. So each followed handle's topic is first
  polled on its own (`?poll=1&since=`), and one NDJSON stream then carries those
  that answered, resumed with `since=`.
  Public topics are read directly, without the frame or any credential.
* **Chat view:** a place's popup (Macy's, a station, an entrance) gets
  **Channel**, a time-ordered thread of posts from followed handles (and the
  viewer's own) with a compose box, replies (`re` = message id) and media. Each
  post shows its handle "on SubEtha", which the relay vouches for, and offers
  Reply, Save to map, Hide and Mute. Topics nobody has posted to, and ones not
  yet public, are listed by handle.
* **Posts on the map** (`src/post-layer.js`), as built: the layer **Channel posts
  from people you follow**, under *On this map* (on by default; its switch is in
  the link, the posts never are), shows the posts this browser holds from
  followed and own handles, not muted or hidden: those kept from channels read
  in the last 30 days (C4) and new ones as a channel brings them. Their markers
  are round with a gold ring. A post's popup says "By Alice (@alice), on
  SubEtha" and offers View, **Channel** (its thread), Save to map, Hide and
  Mute. They join the Media panel's list ("channel post"), its filters (a
  handle's key is `@alice`, as for map items) and the viewer's Previous and
  Next, under their message ids so they never clash with the map's items.
  Channels with a kept post in view are asked for newer posts once per page,
  a second after the map settles (at most 10 at a time, each costing its owner
  one request). A channel this browser has never read is not found this way:
  that needs profiles (C2).
* **Hosted rooms** (later, C6): a user can open one of their topics to other
  publishers, so a group shares one thread instead of a merge.

### C4. Offline and the Pedway (built)

Built in `src/channel-store.js` (IndexedDB database `pedway-channels`) and the
channel view, without SubEtha's SDK:

* **Outbox.** Every post goes into the outbox first and is sent from there,
  oldest first, with `Idempotency-Key: pedway-<item id>`, so a retry after a lost
  answer returns the post SubEtha already has. A post waiting shows in its
  channel, dashed, as "Waiting to send from this device", and the status bar
  says "1 post waiting to send" with **Send now**. What happens after a send
  (`sendOutcome`): taken, it leaves the outbox; offline, rate limited, out of
  funds or a relay error, it waits, and is tried again when the browser comes
  back online and every minute while connected; a credential the frame lost
  needs a click (**Send now** or **Connect**); refused for good (too large,
  forbidden, a bad topic), it stays as "Not sent: …" with **Discard**. Waiting
  posts outlast a reload. Files in posts wait for HashBin publishing (C3).
* **Connecting.** The frame's credential outlives the page, but each page asks
  for it again. Posting does that within the click, so a browser that connected
  before needs no new approval; only posts that wait without a connection show
  **Connect**.
* **Reading offline.** Every post that arrives is kept, up to 30 days (by the
  time SubEtha took it) and 5 MB, newest kept first. A channel shows what is kept
  at once, then asks SubEtha only for what is newer (`since=` the newest kept id
  per topic). With no answer at all it says "Offline: showing the posts kept on
  this device."
* **Files the viewer opened.** A HashBin file shown once (in a popup, the viewer
  or a channel) is kept, already checked against its CID, within 50 MB, least
  recently used going first, and no single file over a quarter of that. It shows
  again with no connection, and an item naming the same CID needs no download.
* About's privacy section says what is kept and for how long.
* Later: SubEtha's edge transports (Bluetooth, LAN gossip) could hop posts
  between phones in the Pedway until one reaches the surface. Not in C.

### C5. Viewer-side moderation (built)

Built (`src/moderation.js`, `src/moderation-view.js`, **More → Moderation** and
linked from **People you follow**): **Mute** a handle and **Hide** a channel
post or map media item (kept on this device, up to 1,000 each), **Unmute** and
reset controls, **Hide media kinds** (applies across channels, channel posts on
the map, unread counts and map media without changing shared links), and
**Export / Import lists** as `.json` with a review step offering **Merge** or
**Replace** (never applied automatically).

* **Mute** a handle (hides all its posts everywhere), **Hide** one post or item,
  **Unfollow**, and a setting to hide a kind (for example all video).
* Mute and hide lists can be exported and imported as a file, so a viewer can
  share theirs, but nothing applies them automatically.
* Text in posts is untrusted: rendered through the existing markdown sanitiser,
  with the same link rules as pin notes.

### C6. Hosted rooms (built with console-step fallback)

Built (`src/channels.js`, `src/channel-view.js`, `src/channel-list.js`): **Host
a shared room here** in any channel builds the SubEtha topic policy JSON with
`allowed_publishers` (with **Copy** and a link to the SubEtha console until
SubEtha and Fragment Kit expose `allowed_publishers` to app devices) and a
shareable `#room=@owner/pedway_…` link. Opening a room link (or typing its
topic in **Channels**) reads and streams that single topic directly, honors
SubEtha's outer `envelope.publisher` handle (never `body.by.handle`), offers
**Join / Leave this room** (listed under **Hosted rooms** in **Channels**) and
**Follow `@handle`** on posts. Room owners can post directly; posting as an
invited guest publisher waits on cross-account room posting in SubEtha/DBA.

### C7. Archives beyond 30 days (built)

Built (`src/archive.js`, `src/channel-list.js`, `src/person-view.js`,
`src/media-panel.js`): **Archive my posts to HashBin** (and **Download post
archive (.json)**) in **Channels → Your profile** builds a normalized Pedway map
document from the user's kept posts (deduped, up to 200 items), publishes it to
HashBin, records its CID in `pedway_profile` (`archive`), and displays **Open
archive map** on their person profile dialog. In the **Media** panel, **Save N
posts to map** copies the currently filtered set of channel posts into
`map.media` as M items.

## S: scheduling with cronly

### S1. Setup

* The user links DBA to their cronly account once, on cronly. The app asks the
  frame for `cronly:read`, `cronly:run`, `cronly:change` on `job:pedway--*` and
  `action:pedway--*` with a monthly cap.
* Actions an app saves may not use cronly secrets, and SubEtha needs a
  credential to publish. So setup has one guided manual step: the user creates a
  SubEtha token scoped `publish:@<handle>/pedway_*` with a cap, and in the cronly
  console an HTTP action `pedway--publish` that POSTs `{{input.body}}` to
  `https://subetha.us/{{input.topic}}` with that token as a secret. The app
  shows the exact action to paste and tests it with `POST /api/actions/…/test`.
  (A direct cronly–SubEtha link would remove this step; see below.)

### S2. Scheduled posts

* **Post later** in the compose box picks a time (Chicago time; cronly handles
  DST). Media uploads to HashBin happen when scheduling, so the post itself is a
  small message.
* The app saves a job `pedway--s-<id>` on the `pedway--publish` action with the
  topic and post as input, quoted first with `?dry_run=1` so the price shows
  before saving.
* **Repeat** (every Thursday at noon) is a cron expression on the same job.
* **Scheduled** in More lists the user's jobs (`GET /api/jobs?prefix=pedway--`),
  their last runs and failures, with edit, pause, run now and cancel.
* A scheduled post's HashBin file is public from the moment it is uploaded,
  though nobody knows its CID until the post goes out. The dialog says so.

### S3. Reminders

* **Remind me** on any place, post or map item, or on its own ("pick up order at
  Macy's, 5:30 pm"), saves a cronly job that publishes to the private
  `@<handle>/pedway_reminders` topic.
* With `subetha:notify`, the app registers this browser for Web Push on that
  topic, so the reminder arrives with the app closed. Tapping it opens the map
  at the place. iOS delivers Web Push only to the app added to the home screen;
  the setup says so.
* Location-triggered reminders ("when I am near Macy's") cannot run in cronly
  and are not planned.

## Changes in other repositories

All four services are ours; these make the plan simpler or possible:

| Repository | Change | Needed by |
| --- | --- | --- |
| hashbin.org | Register the Pedway client ID and callback URL (`https://curtcox.github.io/pedway/`). | M3 |
| hashbin.org | `Range` support on 256t.us (optional: the app works around it). | M3 |
| subetha | Let a DBA app device set `public_read`, `retention_s` and caps on topics in its own namespace (today policies need an admin credential). Without it, setup sends the user to the console once per channel. | C1 |
| subetha | The same for `allowed_publishers` on its own topics. | C6 |
| subetha | Confirm `content_type: application/json` messages pass through to ntfy clients unchanged. | C3 |
| cronly | One-shot schedules (run once at a time, then finish). Today a one-time post is a cron expression that would fire again a year later. | S2, S3 |
| cronly | A first-class "publish to SubEtha" action that uses the user's linked DBA account, removing the manual token step. | S1 |
| devicebasedauth.org | `subetha:notify` in the subetha.us catalog (already on SubEtha's list). | S3 |

## Hosts, About and the self-contained build

* New hosts in `src/deployment.js` and About (as built: `subetha.us`,
  `devicebasedauth.org` and, with the client ID, `hashbin.org`; the page's
  policy gains `connect-src https://subetha.us` and `frame-src
  https://devicebasedauth.org`): `hashbin.org` (uploads),
  `256t.us` (now also media), `subetha.us` (channels),
  `devicebasedauth.org` (the sign-in frame), `cronly.org` (scheduling), and any
  other host only when the viewer taps a link to it.
* About's privacy section says what each one sees: HashBin sees uploads and who
  downloads them, SubEtha sees what a viewer subscribes to, the poster's
  accounts are billed for their readers.
* The self-contained build hides Add media upload, channels and scheduling; media
  items already in a link show as cards with their text, time and place.
* Offline precache: the new code and the vendored HashBin and SubEtha SDKs. The
  DBA frame cannot be precached; connecting needs a connection.

## Tests

* Unit: media item `normalize()`, channel and topic naming, filter logic
  (time zones, DST, "time of day"), GeoJSON round trip, post encoding under
  4,096 bytes, EXIF stripping, the location-atom check.
* Browser (Playwright, as today with network mocked): add, filter and view media;
  HashBin publish and callback; channel read, post, outbox replay after offline;
  mute and hide; scheduling list and dry-run quotes; axe on every new dialog and
  panel; the self-contained build.
* Integration, by hand or nightly: HashBin, SubEtha and cronly each have a local
  mode (`npm run dev:local`, `wrangler dev`), so a run can go end to end without
  real money.

## Risks

* **Friction.** Posting needs DBA, SubEtha and HashBin accounts with balances,
  and scheduling a cronly account too. Reading needs nothing. If too few people
  set this up, channels stay quiet; a shared operator account remains the
  fallback and fits the same topic names.
* **Readers cost the publisher.** A popular public topic bills its owner for
  reads. Caps bound it; when a cap is hit, the channel stops serving until the
  next day or month.
* **No global view.** Without a directory, "everyone at Macy's" is only the
  people a viewer follows. Community lists are the answer the plan offers.
* **Photos of people** in a public place. The dialog asks posters to respect
  people in frame; there is no review.
* **Video size.** 5 MiB per browser upload keeps HashBin video to short clips.

## Still open

1. HashBin client ID (`^hashbin-client` in TASKS.md), left empty for now; when set,
   files and maps over 1 MiB (up to 5 MiB) use HashBin's own publish window.
2. ~~Whether to offer a per-upload retention picker (1, 3 or 12 months) and
   renewal UI for media on HashBin.~~ **Built:** media popups, the media viewer
   and Share offer a 1-, 3- or 12-month retention picker (default 3 months),
   record expiry dates in `pedway-media`, warn when expiring within 14 days or
   expired, and offer **Renew on HashBin**.
