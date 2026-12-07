# Runtime contracts

Fragment Kit runs as native ES modules, without a build step. Import
`vendor/fragment-kit-v0.4.0/src/index.js`; include `src/ui/kit.css` separately.
Node 22.12+ can also `require()` these modules. Execution engines, editor setup,
document validation and sandbox isolation remain application responsibilities.

## URL identity

`createUrlState({config, type})` exposes `parse`, `build`, `write`, `cancel`,
`scrub`, `link`, `commit`, and `documents`. `parse(href)` returns an intent with `kind`,
`run`, `view`, `settings` and a `doc`, `cid`, `id` or callback `hash` as applicable.
Invalid explicit URLs throw: consumers display the error and keep the current
document. They must not silently open defaults or drafts.

Precedence: publish callback, CID, versioned fragment, registered legacy fragment,
`src=`/`h1=`, percent-encoded source/document, `doc` query, `compressed` query,
example, default. A consumer resolves examples and then replaces the URL with
`build(doc).href`. `write` debounces `history.replaceState` for 300 ms; call
`cancel` before navigation. Loads and edits must share a consumer revision guard.

Consumers still deploying readers across the fleet pass `legacyWriter(doc,
{url,run,view,compress,documents})` to `createUrlState`. It returns the app's
existing share URL and must include all state and presentation flags. Remove it
only after every consumer has shipped v1 read support for at least a minor release.
The URL passed to this hook has stale source/settings removed.

New links use `#v1.<lz-string URI payload>`. The payload is a version-1
`hashbin-diagram` envelope, or a JSON string containing source if `type.isDefault(doc)` guarantees
all other fields are defaults. Small `run=0` and `view` flags remain in the query.
`build` returns `{href, plain, qrCandidate, long, fallback}`. `scrub` removes old
source/example/OAuth parameters and declared settings, preserving unrelated
query parameters. Passing `{run:false, view, url}` controls presentation/base.
A draft for 0.7.0 adds an optional P2PMFA signature after CID and `v1.` fragments; see
"Signed links" under Services, Slice C.

## DocumentType

Provide `type`, `normalize(value)`, `isDefault(value)`, `settingsKeys`, `fileName`
and `contentType`. `normalize` must preserve and validate every app-owned field
and return a document with text `src`. `format`, `version` and `type` are envelope
metadata; place language/format choices within your app-specific object.

Optional `parseLegacy(text)` handles old schemas. `legacyEnvelopeTypes` explicitly
lists legacy `format:type` pairs that overlap the shared envelope (for example
`hashbin-diagram:graphviz`). Unknown types and versions are rejected otherwise.
`legacyReaders` on `createUrlState` are functions `(URL, {documents,decompress,
settings}) => doc | null`; use them for Sheets project snapshots or Manim's
`modlpos` query. Query settings are returned separately; the adapter or consumer
decides how they affect a document. Do not copy wire-test adapters into production:
they intentionally do not contain consumer validation.

All decoded text and envelope serialization default to 5 MiB of UTF-8. The
bounded decoder stops before unbounded expansion; stream reads enforce byte
limits before collecting the response. CID loads verify the six-byte size prefix
and inline bytes (up to 64 bytes) or SHA-512 digest.

## HashBin

Construct `new HashBinStore({config,type})`. `init()` loads the vendored SDK
(v0.6.0 by default; v0.4.0 stays vendored for an explicit `loadSDK`);
an empty client ID disables saving with “HashBin saving needs a registered client
ID.” Never invent a client ID. Transactions use app-prefixed session storage;
credential persistence is disabled. Token APIs are not part of the kit contract.
An explicitly supplied `legacyStorage` is used solely by `retireLegacyTokens()`
to revoke old credentials before removing them.

Prepare a snapshot and call `init()` before the approval button is enabled.
Inside the subsequent click, call `publish(payload,snapshot)` synchronously.
Do not await anything before that call. The SDK opens its popup in that stack;
blocked popups use its redirect/file handoff. A verified CID is recorded only
when the editor fingerprint still matches the saved snapshot. Redirect callbacks
return the snapshot on cancellation as well as success. Original transaction bytes are bounded before decoding and verified against the returned CID; normalized document equality permits older envelope JSON key ordering while rejecting substituted snapshots.

`HashBinPanel` supplies these controls. Its options are `store`, `urlState`,
`getSnapshot`, `getFingerprint`, `onLoad`, `onSaved`, `container`. Call
`cancelLoad()` on edits/navigation. Explicit loads must never ask to replace a
draft. `published(hash)` handles the redirect restoration.

HashBin names (`@name`, `https://256t.us/@name`, `https://256t.us/a/@name`; `alias(input)`
returns the lowercase name or null) are mutable. `store.resolve(input)` returns the CID for a
CID, saved link or name; a name is resolved anonymously at
`https://hashbin.org/api/aliases/<name>/resolve` (credentials omitted, response bounded to
4 KiB), so only global names resolve there. The panel then loads, verifies and links the
document by that CID, never by the name. Expired (410), suspended (451) and unknown names fail
visibly.

## QR and sharing

`encodeQr(text)` retains the upstream default behavior; optional `{version:1..40,
ecc:'L'|'M'|'Q'|'H'}` supports conformance tests. `qrSvg`, `qrPng`, `qrNotes`
export images/guidance. Dense codes (>20) and oversized links offer HashBin.

`QrScanner.fromCamera(video,{onResult,onError,signal,continuous?})` asks for camera
permission only when called, throttles to roughly 8 fps, and stops tracks on
success/abort (`continuous:true` keeps scanning unique frames until `onResult`
returns `true` or `signal` aborts). `fromImage(blob)` decodes upload/paste/drop
input. Native BarcodeDetector is used when supported; jsQR is the offline fallback.
Decoded same-app origin **and path** loads in place; sibling links require an
explicit “Open in …” action; `FKQR1:` frames return `{kind:'qr-frame',frame}`;
other data is displayed as text with copy. Arbitrary scanned URLs never auto-navigate.

`encodeQrSequence(input,{preset,maxChunkChars,ecc,compress,maxBytes})` encodes
bounded text or bytes into CID-verified `FKQR1:<cid>:<index>/<total>:<z|u>:<chunk>`
frames (`easy`, `balanced`, `dense` presets, max 500 frames) using bounded
`deflate-raw` compression when smaller. `parseQrFrame` parses individual frames;
`createQrSequenceReceiver({maxBytes})` reassembles frames in any order, bounds
encoded and inflated bytes before decoding, and verifies `cid` on `assemble()`.
`createQrSequencePlayer` renders an animated/steppable player with FPS, density,
and SVG/PNG frame export that starts paused under `prefers-reduced-motion`.

`ShareClient` is the original is.gd-via-AllOrigins client, including its messages,
deadline, cancellation and original-link fallback. `createShareDialog` snapshots
on open and includes copy, shorten, run-on-open and HashBin actions.

## Drafts, storage and rendering

`createStorage({prefix,storage?,kind?})` adds `prefix:` to every key. Reads fail
to null; writes surface quota/permission failures. Pass this facade and a relative
key to `LocalDrafts`, or use the old raw-storage/prefixed-key contract. Do not
double-prefix existing keys during migration. `opened()` marks an explicit URL
load. `save(value,true)` records an edit and keeps prior drafts; `attempt` reports
storage failures. Draft recovery is always an explicit user action.

`RenderScheduler` accepts the template `{detect,render,detectionDelay,renderDelay}`
or asynchronous `{render,onResult,onStatus,delay}` contract. Every edit cancels
timers, increments a revision and aborts prior work. Consumer engines still need
their own worker termination/deadline rules.

## Local library

`await openLibrary({config,type,backend?,describe?,now?,id?,channel?,fetchSource?})`
keeps named documents and their explicit-save history in IndexedDB
`<storagePrefix>:library` and broadcasts changes on a same-named
BroadcastChannel. When IndexedDB is missing or cannot open it throws
`unavailable`: surface the error and keep drafts working; there is no
localStorage fallback. Node tests pass `memoryBackend()`. Consumers own
`describe(doc) => text` previews (default `doc.src`).

`saveAs({doc,name?,description?})` creates an entry with its first revision;
`save({doc,entry,expectedHead?,parent?})` appends one, is a no-op on identical
content, and throws `conflict` when `expectedHead` moved (the consumer offers
Save anyway or Save as). `entries`, `entry`, `history`, `load` (also returns
the stored `text` for byte-exact publishes), `update` (name/description, no
new revision), `remove`, `removeRevision`, `usage`, `persist`, `subscribe` and
`close` round out the data API. Names are optional, NFC-normalized and unique
case-insensitively per app; autogenerated names derive from the first nonempty
preview line. Names and descriptions never enter URLs, drafts, share links,
QR codes, AI prompts, logs or reports.

Every revision `cid` is `computeCID` of its serialized envelope — the identity
HashBin returns — so publication state is a CID comparison through
`publishedAt`/`markPublished`. Blobs deduplicate by CID, verify on every read
and are collected when unreferenced. `record(doc,{kind,cid})` logs explicit
URL/CID opens into a capped, clearable `recent` list; `match` reports when
loaded content equals a saved revision. Neither may block or delay a load.

`load(revisionId)` resolves referenced revisions through `loadContent` when
their bytes were published but are absent locally; `fetchMissing` downloads
them all. `exportCatalog({mode,entries?,omitUnpublished?})` builds a bounded
`fragment-kit-library` catalog (`self-contained`, `compact` or `references`),
fails visibly with a per-document breakdown when oversize and lists
unpublished revisions for reference-only exports. `previewImport` strictly
validates the catalog — fields, version, adapter `type`, counts, cycles,
CID-verified blobs — and classifies each entry `new`, `same` or `conflict`;
`commitImport` applies per-entry decisions (`import`, `skip`, `merge-local`,
`merge-imported`, `copy`) in one transaction. `envelope.parse` rejects catalog
payloads so an export link can never open as document source.

`createLibraryPanel({library,store?,urlState,getSnapshot,getFingerprint?,
onLoad,shell?,container?,drafts?,maxBytes?,fetchSource?})` supplies the
controls: Save, Save as…, the library browser, export and import dialogs and
the bound-entry status. The consumer calls `changed()` on edits,
`cancelLoad()` on navigation and `opened(doc,{kind,source})` after explicit
loads (`{record:false}` for draft/example restores); loading a past revision
is explicit, uses the consumer's `onLoad` revision guard and replaces the URL
with `urlState.build(doc)`. Detached publishes arm a second click so the SDK
popup stays inside a user gesture; pass `HashBinPanel`'s `onDetached` result
to `panel.published(result)`. With an empty `store.clientId` the panel offers
file export only.

## Offline and UI

Generate `offline-assets.js` from an app allowlist with
`node …/tools/offline-assets.mjs --config offline.config.json`. The config needs
`prefix`, `files`, optional pinned `remote` URLs and `cdnFallbacks`. The worker is:

```js
importScripts('offline-assets.js', 'vendor/fragment-kit-v0.4.0/src/offline/sw-core.js');
```

The manifest must load first. Atomic staging downloads and verifies every file
before committing. Every cached response is verified on read. Status counts only
the manifest; app package/voice caches remain separate. Optional
`self.FragmentKitOfflineConfig = {extraCaches,preserveCache,downloadConcurrency,cdnFallbacks,onMessage}` can preserve
extra named caches and handle app messages. `preserveCache(name)` can retain app-owned cache families. Downloads use at most six concurrent requests by default; `downloadConcurrency` accepts 1–16. Manifest config `metadata` carries consumer fields and cannot override reserved kit fields. Metadata participates in the content version, and generated manifests also support Node CommonJS readers. Every cache name must be prefixed.
`OfflineClient` exposes `init`, `status`, `repair`, `update`, `activateUpdate`.
The app decides when a waiting worker activates and when to reload.

`createShell` renders a compact header containing resources, document actions and
status, plus a More dialog. On phones, status moves into More to keep the
workspace available; concise primary run/error feedback remains visible in the
header. Mark a consumer message with `data-fk-primary-status`; legacy `#status`
is also recognized. Resource links stay in More and also appear on wide screens. `compactShell({header,toolbar,status})` moves existing
consumer bars into that layout without replacing their controls or listeners.
The empty domain-notice slot is retained for compatibility; notices are owned by
hashbin.org and must not be injected as overlays on working editors.

`mountMobileTabs` uses real tab/tabpanel semantics and arrow/Home/End keys. Its
existing behavior switches below 768 px and tracks visualViewport height.
Opt into `desktop:true` to show the same controls at every width, including a
Split tab. `select(index)` shows one panel; `select('split')` shows all panels;
`getView()` returns that index or `'split'`. `onChange` receives the panel index,
or `-1` for split, including viewport changes. Initial view is split on desktop
and the first panel on phones; explicit selections survive resizing. Consumers
must reconcile app-owned URL/view state and resize their editors/renderers.
Shared panels expose `data-fk-view="single|split"` on their parent for layout.
Include viewport-fit=cover in the app's HTML.

Dialogs keep their title and Close button above a separately scrolling body.
More uses a compact grid; phone dialogs use the available viewport with safe
areas. Use paired `--fk-text`/`--fk-panel` theme variables for readable controls;
respect reduced motion and 44 px targets.

## AI (opt-in, unreleased)

Import `src/ai/index.js` explicitly; the ordinary kit entry never imports AI.
Without `config.ai`, no AI controls, frame, download or request are created.
`ai.deployments` maps exact HTTPS deployment bases (HTTP loopback for development)
to `{connection:'direct'}`, `{connection:'host',host}` or
`{connection:'gateway',url}`. The longest matching origin/path wins; unmatched
deployments have paste only. Invalid configuration throws. There is no automatic
fallback between connection modes.

`await createAi({config,type,href?,getAuthorization?,fetchSource?,models?,budget?})`
exposes `models`, `generate`, `decide`, `connect`, `disconnect`, `consent`,
`estimate`, `budget`, and `destroy`. Creation does no network work. Models have
`ref`, `capabilities`, `destination`, `pinned`, and `prices` (USD per million
input/output tokens, or null). Lists are local unless `models({refresh:true})`
is explicitly requested. Requests require explicit per-destination consent.
`connect(route,key)` retains a key only in a closure, and never returns it.
No key is allowed in configuration, URLs, documents, drafts, reports, logs or
app-origin storage. Gateway authorization is a per-call hook, never persisted.

`generate({model,messages,schema?,maxTokens,signal?,onText?,confirmedCost?})`
returns `{text,json,usage,cost,finish,timing,model,provider}`. Text and JSON are
bounded, and provider errors never echo response bodies or authorization.
Every call reserves a conservative estimate against total/day/month caps before
sending. Unknown prices require a user-confirmed maximum (`confirmedCost`).
Unsettled/aborted calls retain their reservation. The ledger is a guard, not a
provider billing guarantee. A persistent ledger must use prefixed kit storage.

`decide({model,state,questions,maxTokens?,signal?})` returns typed `answers` and
`source:'native'|'emulated'`. Questions are named Jev `choice`, `score`, `noul`,
or `box` data. Emulated answers always have `probabilities:null`. Model replies
cannot invent option IDs or native probabilities. `chooseSample` sends card
metadata only; it returns options and never navigates. Text search is available
without a model.

`createChangeRequests({ai,type,getSnapshot,getFingerprint,onApply,urlState?})`
exposes `propose`, `prepare`, `review`, `apply`, `undo`, `cancel`. Prepare supports
paste handoff without a connection. Proposals capture a normalized snapshot and
versioned prompt hash. `type.ai.describe`, `output:'edits'|'full'`, `maxBytes`,
`paths` (JSON pointers, default `['/src']`), `settingsKeys`, and optional
`validate(doc)` define the application boundary. Edit `find` strings must be
nonempty and match exactly once. Prototype paths and undeclared paths fail.
Validation runs on both proposals and stale edit rebases. Full replacements
cannot rebase. Only explicit `apply` calls `onApply`; model output is text, never
HTML or executable code. `onApply` is synchronous and follows the ordinary edit
path. Undo refuses to overwrite subsequent edits. `cancel()` on navigation
aborts generation and invalidates pending paste sessions and late responses.
Typing may leave a proposal stale but does not cancel it.

`urlState.commit(doc,{previous?,...buildOptions})` cancels pending writes and
pushes one history entry. Supplying `previous` first replaces the current entry
with the pre-acceptance document, preserving even edits awaiting the debounce.
Ordinary typing continues to use `write`/replaceState.

Model manifests, evaluation suites and reports are bounded, versioned data,
never scripts. CID loads enforce declared sizes before decoding and verify all
bytes. Model shards default to at most 64 MiB, verify before cache writes and
on every read, and resume only at verified shard boundaries. Download requires
explicit consent showing size, licence, source, memory and mirrors. Linked models
are suggestions only. Engines must be pinned, vendored and allowlisted by kit
code, and execute in workers with no unverified weight/network path.

Host protocol v1 uses a dedicated MessagePort, validates exact parent origins,
and supports bounded request IDs, streaming and abort. Connection/consent occurs
on the host origin; no key message is sent to an app. Frame creation is lazy;
host errors stay visible. Host stage output includes an exact `frame-ancestors`
header policy and immutable content hashes; staging does not deploy anything.
Gateway v1 uses `GET /v1/models`, `POST /v1/generate` (SSE text and result
events), `POST /v1/decide`; results require usage and cost. Servers must implement
authentication, exact origin policy, spending limits and request cancellation.

Evaluation uses the same validation and proposal path as real changes. Suites
reference app checks by name, carry no code, and require passing good/failing bad
references. Results are local unless explicitly exported/published; private user
cases are excluded by default. Costs, latency, success N and Wilson intervals
are separate metrics, with no composite score or unsupported winner. Reports
allowlist fields and never include keys/account data. No paid/live calls run in
CI. Live evidence names browsers actually run and records spend separately.

## Services (opt-in, unreleased)

The plan is `todo/services_plan.md` (Slice A); the frame protocol is
devicebasedauth.org's `spec/frame.md` (protocol v1, release 1.2). The kit follows the
main branches of cronly, subetha and hashbin.org and is tested against fakes of them;
a site that has not deployed its main branch yet may refuse the newer requests.

Import `src/connect/index.js` explicitly; the ordinary kit entry never imports it.
Without `config.services`, no services controls, frame, popup, notification prompt,
push subscription or request are created. Loading a link never contacts
devicebasedauth.org (DBA), cronly, subetha or hashbin.org, and never schedules, runs,
sends, uploads or subscribes. A document may carry a job definition or message draft; only an
explicit user action applies it (`jobsPanel.load(definition)` fills the editor only).

`config.services` is validated by `validateServicesConfig`; invalid configuration
throws `ServiceError` code `config`. `dba.frame` must be exactly
`https://devicebasedauth.org/frame/v1.2/` (the default), `/frame/v1.1/` (same protocol),
or an HTTP loopback URL for development.
An explicitly configured `/frame/v1/` remains supported with its original grants-only consent;
it has no combined budget monitor. There is no silent fallback between frame releases.
`cronly` and `subetha` each take `routes` (only `['dba']` in this version),
`namespaces`, `wholeAccount`, `actions` and an optional `budget:{month}` share (at most
`services.budget.month`). cronly actions are a subset of `read`, `run`, `change`,
`account:read`; `prose` and `secrets:write` are refused. subetha actions are a
subset of `publish`, `subscribe`, `notify`, `account:read`; `notify` needs `subscribe` and
`subetha.push` (`{notification:'generic'|'text'}`, default `generic`). DBA applies a
grant's resources to every action in it and a manifest holds one grant per site, so
`account:read` needs `wholeAccount:true`; a whole-account subetha grant that holds it
names no resources and reaches every topic the account can.
`hashbin` takes `routes`, `actions` (a subset of `content:write`, `aliases:read`,
`aliases:write`, `aliases:purchase`, `account:read`; `aliases:purchase` needs
`aliases:read`), `retentionMonths` (1–120, default 1) and `budget`. HashBin ignores grant
resources, so its grant always covers the whole HashBin account and it takes no
namespaces; the consent dialog says so. At least one of the three services is required.
`deployments` maps exact HTTPS deployment bases to `{dba?:boolean}` with the same
longest-match rule as AI; unmatched deployments get no services. `dba` defaults to
`false` on the frame's shared hosts (`SHARED_HOSTS`: github.io, gitlab.io, codeberg.page,
bitbucket.io, srht.site, sharepoint.com, googleusercontent.com and their subdomains) and
`true` elsewhere. `budget` takes `day` and `month` USD caps with at most six decimals
(DBA budgets are exact micro-dollars); a site's share, else the month cap, is its grant's
`spend_usd_per_month`.
`services.purpose` optionally supplies 1–1,000 plain-text characters for composite consent.
Modern connections send one `dba_app:1` manifest: the app name, actual deployment origin, purpose,
the declared per-site grants and monthly shares, and `budget.month` as the combined limit.
The frame binds the manifest to its real parent origin; the app never handles a credential.
DBA approval can lower all budgets. It defaults to daily paid checks of per-credential totals,
with hourly optional, and revokes or pauses confirmation when the combined limit is reached.
The combined limit can lag by 24 hours with daily checks or during upstream failures. Hard
per-site caps and the kit's local day/month guard still apply independently. Monitoring costs
are separate: DBA charges its published check price plus each site's normal read fee.
DBA shows link status/balances and these costs at approval; joined sharing must be enabled first.
`describe().manifest` is the exact manifest that will be sent (at most 8 KiB, else code
`config`); creation and description stay network-free. `servicesManifest` exports the same pure conversion for tooling.
There is no fallback between routes; a failed route shows its error.

Namespaces default to `[config.slug]` and match
`^[a-z0-9]+(-[a-z0-9]+)*$` (no `_`, no `--`, no leading or trailing hyphen); a
slug that does not match requires explicit `namespaces`. `'*'` means the whole
account and needs `wholeAccount:true`. Names an app passes are short names in
the same grammar, `name` for the first namespace or `namespace:name`. The client
maps them, and refuses any name outside a declared namespace before sending
(code `namespace`); items a server returns outside them are dropped:

| Service | Full name | Grant resources |
| --- | --- | --- |
| cronly job / action | `<ns>--<name>` (cronly names are `[a-z0-9-]{1,64}`) | `job:<ns>--*`, `action:<ns>--*` |
| subetha topic | `@<handle>/<ns>_<name>` (`<handle>` from subetha `GET /v1/whoami`) | `@me/<ns>_*` (subetha resolves `@me/`) |

Separators that never occur inside a namespace keep `pages` from matching
`pages-pro`. Servers enforce the same grants; the client check only fails earlier.

`await createServices({config,type,href?,budget?,storage?})` exposes `available`,
`reason`, `describe`, `status`, `connect`, `disconnect`, `forget`, `quote`,
`balances`, `balance`, `budget`, `cronly`, `subetha`, `hashbin`, `push`, `destroy`.
`status().connected` is true while the frame reports `active` or `gate_pending` (it accepts
requests while DBA waits for a gate decision); `forget()` resolves with state `revoked`.
The owner may approve fewer sites than asked; a request to a site the credential does not
name fails before sending with code `not_granted`. Creation does no network work
and creates no frame; `status()` never creates one. The frame is created on the
first `connect({consented:true})`, which must follow the consent dialog from a
user action. `describe()` gives what that dialog lists: exact service origins,
the namespaces, the actions, the budget, which balances may be read and that requests go
through DBA.
Recovery deployments show why services are unavailable; an app that enables DBA
there gets the shared-origin warning. `createConnectPanel`, `createJobsPanel` and
`createMessagesPanel` (with `src/connect/ui/connect.css`) are the text-only UI.

Credentials, DPoP proofs and device keys never reach the app origin: the frame
holds them and makes requests on the app's behalf over a MessagePort (frame
protocol v1). The client posts the port only to the exact frame origin, requires
`ready.embedder` to equal its own origin, bounds message sizes and in-flight
requests, and never puts service data in URLs, documents, drafts, the library,
reports or logs except non-secret ids (job names, run ids, topic names, message
ids, the push endpoint id). An unlinked service account yields a typed
`not_linked` error naming the service, with `linkUrl`; the UI opens that
service's page from a click and never automates linking. subetha's
`GET /v1/whoami` returns `{handle}` (one charged request, recorded in the
ledger); the client caches the handle after the first success. `{handle:null}`
yields a typed `no_handle` error with `linkUrl`, and the UI opens subetha.us
from a click so the user can choose one; null is not cached.

`services.cronly` exposes `jobs.list()` (`GET /api/jobs?prefix=<ns>--`, items with
`runtime {nextFire, paused, lastOutcome}`), `jobs.get(name)`,
`jobs.save(name,definition,{confirmedCost})`, `jobs.pause|resume|remove(name,{confirmedCost})`,
`actions.get(name)`, `actions.save(name,httpAction,{confirmedCost})`,
`run(name,input,{confirmedCost})`, `runs.list({job?,status?,cursor?})` (→
`{items, nextCursor, summary}`), `runs.get(id)` (cronly's documented `result`: output type,
text, content type, truncation, console, error), `triggers.list(name)`,
`triggers.create(name,{rate?,verify?},{confirmedCost})`, `triggers.revoke(name,id,{confirmedCost})`
and `explainCron(text,{timezone?})`. A job definition is cronly's (`action`, `cron`,
`timezone`, `overlap`, `missed`, `retries`, `enabled`, `budget` in USD, sent as integer
micro-dollars) and names a namespaced action; actions are HTTPS `http` actions only, with
cronly's body, header and status-range limits checked first; `{{var.}}`/`{{secret.}}`
need whole-account access. Scheduled runs are bound to the credential that saved the job.
A new trigger's URL and verification secret are returned once, shown once, never stored.
`services.subetha` exposes `send(name,{title?,message,priority?,tags?},{confirmedCost})`
(→ `{id, duplicate}`), `subscribe(names,{since?,tags?,tagsAny?,priority?,signal,onMessage})`
(NDJSON over fetch through the frame), `poll(names,{since?,…filters})`, `get(name,id)`
(`?id=`, null when gone) and `ack(name,id,{via?})` (`{acked:false}` when the message has
expired). Encrypted messages arrive with `encrypted:true` and no text. A topic subetha
has not seen yet answers 404: polls treat it as empty and a live subscription joins it
once it exists (checked every minute). The last seen message id per topic is kept in
prefixed localStorage so opening the app catches up.

`services.hashbin` uploads at most 1 MiB through the frame (larger documents use
`HashBinStore`): `publish(bytesOrText,{contentType?,retentionMonths?,confirmedCost})` →
`{cid, size, expiresAt, cost, extended}`. The CID is computed locally first and HashBin's
answer must match it (else `invalid_response`). Uploading bytes HashBin already holds extends
their retention and is charged again (`extended:true`). `aliases.list()` (personal aliases,
`changesLeft`, `monthlyPrice`), `aliases.resolve(name)` (→ `{cid, source}`),
`aliases.create(name,cid,{months?,confirmedCost})` (12 months by default, with a fresh
`request_id`) and `aliases.point(name,cid)` (free, but counted toward HashBin's 100 changes
a day). Alias names follow HashBin's grammar and are refused before sending otherwise.

`services.balances()` returns the last balance each site reported on an ordinary reply
(`X-Balance-Microdollars` or `balance_microdollars`; free, possibly stale or absent).
`services.balance(service)` reads that site's DBA account summary (one metered request,
needs that site's `account:read`) → `{balance, held, spentToday, spentMonth, caps, status, asOf}`.

Every paid call (cronly saves, pause, resume, remove, run and trigger changes; subetha
send; HashBin publish and alias purchase) is quoted first with
`services.quote(operation,...args)`. cronly and subetha quote by sending the same request
as a dry run (cronly `?dry_run=1`, subetha `X-Dry-Run: 1`) and return the J8
`price_microdollars`, `sufficient` and balance. HashBin has no dry run (a `dry_run` query
would upload and charge), so its publish quote comes from its public calculator
(`POST /api/payments/calculate`; 64 bytes or less is inline and free) and every upload
carries the confirmed price as `max_cost_cents`, which HashBin enforces before charging
(409 `max_cost_exceeded`); alias quotes come from the alias list's monthly price. Paid cronly
and subetha requests carry an `Idempotency-Key`; HashBin's preflight allows neither that nor
`X-Dry-Run`, and neither is sent. Turning on push has no per-call charge; its quote reads
subetha's public price table and shows the ongoing per-message and per-day prices. The call needs a `confirmedCost` of at least that quote for the
same operation and arguments (one confirmation per quote, valid ten minutes,
else code `quote_required`), and reserves it against the kit budget (the
`src/ai/budget.js` ledger, key `<prefix>:services:budget`) before sending (else
code `budget`). Reads are not quoted; a cost they report is recorded. The ledger
is a guard; the DBA grant's `spend_usd_per_month` and the services' own caps
enforce. A 402 (or HashBin's 400 `insufficient_balance`) is code `payment_required` with
`depositUrl` (each site's fixed deposit page, never taken from a response) and `required`.
Responses are bounded before decoding (4 MiB, 64 KiB per NDJSON line, 64 KiB of run
result text). Job results, messages and push payloads are untrusted
text: rendered as text, never HTML, never run, never navigated to, and applied
to a document only by explicit action. Errors never echo response bodies.

`services.push` exposes `status()`, `quote(names)` (also
`services.quote('subetha.push.enable',names)`), `enable({names,confirmedCost})`,
`disable()`, `refresh()` and `onOpen(callback)`. `enable` must be called synchronously in a
click: it requests notification permission and reserves the budget before any
await, then reads subetha's VAPID key, subscribes the app's own service worker,
and registers a `webpush` endpoint and its topics in one `POST /v1/endpoints` through the
frame (`subetha:notify`); deselected topics are unsubscribed, and an endpoint subetha reused
is never deleted. Only the endpoint id and topic names are stored, in prefixed localStorage.
`disable` unsubscribes and deletes the endpoint (404 counts as done); `refresh` reconciles
the stored topics with subetha's list. Apps import `src/offline/sw-push.js` after `sw-core.js`, optionally
setting `self.FragmentKitPushConfig = {notification, appName}`. It holds no
credentials and never contacts the frame. It shows text-only notifications (no
icon, image, actions or message URLs; `generic` shows only the topic, as does any
encrypted message), and on click focuses or opens the app at its scope root. On that click
it also acknowledges delivery: if the payload's `ack_url` is exactly
`https://subetha.us/v1/hooks/webpush/ack` with that message's topic and id and a 22-character
token, the worker sends one credential-free `no-cors` POST to it (no referrer, no cookies,
`keepalive`); any other URL is ignored. It and hands over only
`{topic, id}` by `postMessage` (queued until the page asks), never in a URL.
`onOpen` receives `{name, id}`; the page then fetches and acks the message.
iOS delivers Web Push only to installed web apps.

## Services, Slice C: P2PMFA and notjustme.us (draft for 0.7.0, not implemented)

**Draft.** Nothing in this section exists in any release or on `main`'s runtime; 0.6.0 does
not contain it. The plan, with the owner's decisions N1–N5, is `todo/p2pmfa_notjustme_plan.md`.
Names and limits here may change until 0.7.0 is released; after that, this section is the
contract. Parts marked *needs* depend on work in another repository that is not done.

Everything in the Services section above still applies. In addition:

- Loading a link never contacts P2PMFA, notjustme.us or DBA, opens no handoff and verifies
  nothing, including a link that carries a P2PMFA signature.
- The kit never holds, uses or verifies P2PMFA pair keys or signatures, never approves a vault
  request, and never shows "verified" for anything it did not verify itself.
- Gates are enforced by DBA or by the vault. The kit offers no client-side gate for local
  actions.

### Configuration

`validateServicesConfig` accepts two new members; anything else stays as in 0.6.0.

```json
"services": {
  "notjustme": { "routes": ["dba"], "actions": ["request"], "reveal": false, "budget": { "month": 0.1 } }
},
"p2pmfa": { "check": true, "signedLinks": true }
```

- `services.notjustme.actions` is exactly `['request']`; `approve` and `manage` are refused
  (code `config`), because approvals are device-signed on notjustme.us. `routes` is `['dba']`.
  `reveal` defaults to `false`; `true` needs a deployment whose `dba` is enabled and is refused
  on shared hosts (`SHARED_HOSTS`). The audience is exactly `https://notjustme.us` (loopback
  for development); `staging.notjustme.us` only with an explicit development flag.
- The DBA grant for `notjustme:request` names the secrets the user picks at consent as
  resources `secret:<id>` (*needs* notjustme.us to honour them). The kit refuses a secret id
  outside the granted resources before sending (code `not_granted`).
- `p2pmfa` is outside `services`: it makes no requests and needs no consent. `check` and
  `signedLinks` default to `false`. The only origin it opens is `https://app.p2pmfa.org`.

### Pending operations (gated calls)

A paid request through the frame may be held by a DBA gate: a P2PMFA circle (DBA B19) or a
vault procedure answered through a DBA `webhook` gate (N2). The caller's promise then
resolves with `{pending: id}` instead of a result; it does not reject.

`services.pending` exposes `list()`, `get(id)`, `resume(id, body)`, `cancel(id)` and
`onChange(callback)` (returns an unsubscribe function). An item is
`{id, service, operation, name, digest, state, notBefore, expiresAt, missing, cost}`:

| `state` | Meaning |
| --- | --- |
| `waiting` | The gate has not allowed the request yet. `missing` is DBA's plain-text summary (bounded to 200 characters), rendered as text |
| `ready` | The gate allows it; `resume` may send it |
| `done` | Sent and answered; the original promise's result is available once from `get` |
| `denied`, `vetoed`, `expired`, `cancelled` | Finished without sending; the reservation is released |
| `uncertain` | Sent, but the reply was lost. Only a read-only check is offered; it is never resent |

- `digest` is SHA-256 over the service, method, path and body bytes. The kit stores only
  `{id, service, operation, name, digest, idempotencyKey, gateRequestId, state, notBefore,
  expiresAt, cost}` in prefixed localStorage (`<prefix>:services:pending`), at most 20 items,
  dropping the oldest finished ones first. It never stores a body.
- `resume(id, body)` must be called from a click. The app supplies the body again (from its
  document or draft); a body whose digest differs fails with code `digest_mismatch` and sends
  nothing. Only one tab resumes an item at a time (a storage-event lock); others get code
  `busy`. The resent request reuses the original idempotency key.
- The kit-budget reservation made by the original click stays held while the item is
  `waiting` or `ready` and is released when it finishes without sending. A `done` item records
  the reported cost.
- *Needs* DBA frame 1.4 (durable gate requests that can be resumed and cancelled by id).
  With frame 1.2 or 1.3 the kit keeps today's behaviour: the frame waits five minutes, then the
  call fails with `gate_timeout`; no item is created.
- With frame 1.3 or later and a known gate, `services.quote` adds
  `gate: {quorum, minimumWaitSeconds}` from the capped `dba:circles:read` policy read; that
  read is itself quoted. Without it, a quote may say only that the account can require others'
  approval.

### `services.notjustme`

- `requests.open(secretId, {purpose}, {confirmedCost})` → `{digest, state}`. `purpose` is
  1–280 plain-text characters; the vault shows it, the requester and the app origin to the
  approvers (*needs* notjustme.us). Quoted first like every paid call; while the vault
  publishes no price, the quote is zero and any cost a reply reports is recorded.
- `requests.get(secretId, digest)` and `requests.list(secretId)` → bounded
  `{digest, state, openedAt, expiresAt, missing}` items, with `state` one of the vault's
  `open`, `ready`, `released`, `rehearsed`, `cancelled`, `vetoed`, `denied`, `expired`.
  Reads are not quoted.
- `requests.cancel(secretId, digest)`.
- `requests.watch(secretId, digest, {signal, onState})` polls while the page is visible,
  at most once a minute, and stops at a final state. There is no push in this version.
- `handoff.approve(secretId, digest)` opens the request's page on `https://notjustme.us` in a
  new tab, from a click, with `noopener` and no other data.
- `reveal(secretId, digest, onValue)` exists only when `reveal:true` (N1) and *needs*
  notjustme.us's embeddable requester frame (V-5); without it, it fails with code
  `unavailable`. It must be called from a click. The vault frame, not the kit, makes the
  ephemeral key, gathers the shares, rebuilds the value and re-keys the secret, and then posts
  the value once to the exact embedder origin. The kit calls `onValue(string)` once
  (at most 4 KiB of text) and keeps no reference. The value is never written to storage,
  URLs, documents, drafts, the library, reports or logs. Before connecting, the consent dialog
  says that this app's origin will see the value. This is the one exception to "credentials
  and keys never reach the app origin"; AGENTS.md changes together with the implementation.

### P2PMFA handoffs

`createP2pmfaHandoffs({config})` exposes `check(cid)`, `sign(cid)`, `verify(cid, token)` and
`pasteToken(text)`. Each is a no-op unless its config flag is set, and each opens a new tab
on `https://app.p2pmfa.org` from a click (*needs* P2PMFA's inbound routes, P-1 and P-2):

| Call | Opens | Carries |
| --- | --- | --- |
| `check(cid)` | `#/check` | the CID |
| `sign(cid)` | `#/sign-link` | the CID; the tab keeps an opener so it can return the token |
| `verify(cid, token)` | `#/verify-link` | the CID and the token |

Nothing else is ever put in these URLs: no name, code, document text or setting. Results stay
on app.p2pmfa.org; the kit never receives or shows a verification result.

`sign` resolves with a token when the P2PMFA tab posts
`{source: 'p2pmfa', type: 'link-token', cid, token}` from exactly `https://app.p2pmfa.org`
for the same CID, or when the user pastes one (`pasteToken`). Anything else is ignored. The
promise rejects with code `aborted` when the tab closes without a token.

### Signed links (reader in 0.7.0; writer later)

A link may carry one P2PMFA token after its document part:

```
#<CID>~P2PMFA-LINK1.<base64url>
#v1.<payload>~P2PMFA-LINK1.<base64url>
```

The token matches `^P2PMFA-LINK1\.[A-Za-z0-9_-]{16,1024}$` and is checked before anything is
decoded. `parse` returns the usual intent plus `signature: {scheme: 'p2pmfa-link-1', token}`;
`~` occurs in neither a CID nor the lz-string URI alphabet, so after those two forms the
split is unambiguous. There, a `~` followed by anything but one valid token fails visibly (the
URL identity rule) and the document is not opened. In every other fragment form (legacy
readers, `src=`, `h1=`, percent-encoded source) `~` stays ordinary text and no signature is
recognised. The signature never
changes the document, its CID or its drafts, and `build` drops it unless the caller passes it.

Readers older than 0.7.0 misread these links: a CID followed by `~…` falls through to the
percent-encoded source branch and opens the wrong document. **No kit writes signed links**
until every fleet consumer has shipped a 0.7.0 or later reader for at least one minor release
(see Versions). Until then `build({signature})` throws.

## Bug reports and feature requests

`format:'fragment-kit-report'`, `version:1` is a single self-contained, bounded
(5 MiB default), CID-verified JSON bundle carrying report kind (`bug` or `feature`),
title, summary, notes, structured details, app/kit version info, sanitized
environment/deployment metadata, optional document snapshot/CID, bounded console
and error logs, validated PNG/JPEG/WebP screenshots, clarifying Q&A, optional app
diagnostics, and auto-redaction metadata. `envelope.parse` rejects report bundles
so a report CID or JSON can never open as document source. `redactSensitive`
strips common credentials, Bearer tokens, PEM blocks, and secret URL parameters;
`sanitizeUrl` drops query strings, fragments, and credentials.

`createDiagnosticsCollector` records console output, uncaught errors, unhandled
rejections, and breadcrumbs in a bounded, redacted ring buffer and restores the
original console methods on `destroy()`. `collectEnvironment` gathers version and
runtime info. `processScreenshotBlob`, `captureDisplayScreenshot` (`getDisplayMedia`),
and `captureAppScreenshot` (app hook) downscale and compress screenshots within
byte limits.

`serializeReport` computes the exact 256t CID (`computeCID`) shared identically
across all export paths: detached HashBin Publish (`kind:'report'`, two-step
click-armed synchronous publish with redirect handoff via `HashBinPanel`'s
`onDetached` -> `feedback.published(result)`), copy/paste JSON and Markdown,
visible `FKQR1` QR code sequences (with an opt-in screenshots toggle), pre-filled
GitHub Issue links (`githubIssueUrl`, using `config.repo`), local `.fk-report.json`
download, Web Share API (`shareReport`), `mailto:` handoff, and optional Subetha
notifications (`quoteSubethaReport` + confirmed `sendSubethaReport`).

`createFeedbackPanel` provides the standard UI and mounts `createReportViewer` to
load and verify reports from 256t CIDs, pasted JSON, files, or scanned QR code
sequences, render them strictly as text and validated images, optionally open the
captured document in the app, or publish a QR-received bundle to 256t.
`node tools/unpack-report.mjs <cid-or-url-or-file> [--out <dir>]` fetches/reads a
bundle, verifies its CID and schema, and extracts `report.md`, `report.json`,
`console.log`, `document.json`, and decoded `screenshots/*`.

Opt-in AI assistance (`createFeedbackAssistant` in `src/ai/index.js` only; never
imported by `src/index.js`) sends redacted text-only report summaries and
screenshot metadata (never raw image bytes) through `ai.generate` with explicit
destination consent, cost reservation, `maxTokens`, and paste-handoff support.
`analyze` returns clarifying questions and privacy warnings; `optimize` proposes
title/summary/details, validated in-bounds `keepLogIndices` pruning, and redaction
suggestions that are previewed and applied only on explicit user action (with undo).

## Versions

Pin exact runtime versions; upgrades are explicit. Major changes cover URL,
envelope, storage or API breaks. Roll out readers across the fleet before
switching writers. Release tags never move. Reusable major workflow aliases need
an explicit repository release policy; exact immutable version tags work as well.

## Consumer contract fixtures

A testing adapter may provide source(text), returning a valid program containing that text. All source identity, draft, Publish, QR and sharing fixtures use this factory for both writes and expected reads. It defaults to the original text. Structured formats can keep their production validator strict, for example source: text => '# apptron snapshot v1\n-- main.sh --\necho '+JSON.stringify(text)+'\n'. The hook supplies test data only; runtime adapters still validate it normally.
