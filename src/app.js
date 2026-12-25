import { createShell, createQrDialog, HashBinStore, element, download, openLibrary, createLibraryPanel, recordStep, showFailure } from './kit.js';
import { config, type, urlState } from './state.js';
import { CHICAGO_BOUNDS, MIN_ZOOM, MAX_ZOOM, TILE_URL, TILE_ATTRIBUTION, LOOP_CENTER, DEFAULT_ZOOM } from './map-defaults.js';
import { examples } from './examples.js';
import { createPinLayer } from './pins.js';
import { createMediaLayer, autoLoadControl } from './media-layer.js';
import { createMediaEditor } from './media-editor.js';
import { createMediaPanel } from './media-panel.js';
import { createMediaViewer } from './media-viewer.js';
import { createChannelView, setupView } from './channel-view.js';
import { openServices } from './services.js';
import { placeChannel, areaChannel, spotChannel, channelOf, parseChannel, parseRoomTopic, parseShareFragment, channelLabel, parseTopic, topicName } from './channels.js';
import { HANDLE, SHARED, REMINDERS } from './identifiers.js';
import { createProfiles } from './profiles.js';
import { createPersonView } from './person-view.js';
import { createChannelList } from './channel-list.js';
import { createModerationView } from './moderation-view.js';
import { buildArchiveDoc } from './archive.js';
import { setMentionHandlers } from './mentions.js';
import { locateChannel, channelSuggestions, personSuggestions } from './channel-places.js';
import { openChannelStore } from './channel-store.js';
import { createPostLayer } from './post-layer.js';
import { createUnreadLayer } from './unread-layer.js';
import { createSharedPins, sharedPinsToShow } from './shared-pins.js';
import { createSharePost } from './share-post.js';
import { createEventLayer } from './events-layer.js';
import { createEventEditor } from './event-editor.js';
import { SHARE_NOTE } from './shares.js';
import { createScheduler } from './scheduler.js';
import { createRemindDialog, createPostLaterDialog, createScheduledPanel } from './schedule-dialogs.js';
import { onceCron, reminderContent, decodeReminder } from './reminders.js';
import { unreadCounts, watchedChannels, totalUnread } from './unread.js';
import { filterMedia, isFiltering, matches } from './media-filter.js';
import { openMediaStore } from './media-store.js';
import { createMediaPublisher, fetchMediaFile, autoLoadable, formatRetention } from './hashbin-media.js';
import { newMediaId, fromChicagoWall, toChicagoWall, KIND_NAMES } from './media.js';
import { createPinEditor } from './pin-editor.js';
import { createShare } from './share.js';
import { pinAt, pinLocation, mediaLocation, inChicago, LIMITS, LAYERS, OVERLAYS, LEVELS, BASES } from './doc.js';
import { encodeGeohash } from './geo/geohash.js';
import { createDataLayers, createPanes, POI_KINDS } from './layers.js';
import { parseDataParam, fetchSnapshotIndex, snapshotLink } from './data-snapshot.js';
import { accessDisplayName } from './access-enrichment.js';
import { createDiagramView } from './diagram-view.js';
import { routeLatLngs, formatDistance } from './routing.js';
import { tileInsideBox } from './base-map.js';
import { SELF_CONTAINED } from './deployment.js';
import { createOverlays } from './overlays/overlays.js';
import { createReadout } from './overlays/readout.js';
import { createCorners, drawCornerLabels } from './overlays/corners.js';
import { createGps } from './gps.js';
import { createSearch } from './search.js';
import { locationView } from './location-view.js';
import { externalLinks } from './external.js';
import { getLayerDefaults, setLayerDefaults, getFormat, getAutoLoad, getFollows, setFollows, getChannels, getHandle, setHandle, getMutes, setMutes, getHidden, setHidden, getHiddenItems, setHiddenItems, getHiddenKinds, getOnlyFollowing, setOnlyFollowing, getPublisher, setProfileArchive, getLastRead, markRead, getSpotNames, setSpotName } from './viewer-settings.js';
import { mergeMedia } from './files.js';
import { createFileActions } from './file-actions.js';
import { startOffline } from './offline.js';
import { createAbout } from './about.js';

const L = globalThis.L;
// Keep popups clear of the search box and status bar when they auto-pan into view.
L.Popup.mergeOptions({ autoPanPaddingTopLeft: L.point(10, 110), autoPanPaddingBottomRight: L.point(10, 30) });
const status = document.getElementById('app-status');
const title = element('input', null, { id: 'map-title', type: 'text', placeholder: 'Untitled map', 'aria-label': 'Map title', maxlength: 120, autocomplete: 'off' });

let current = type.normalize({ src: '' });
let loadRevision = 0, lastNavigationEvent = location.href, lastPopstateHref = null;
const fingerprint = doc => JSON.stringify(doc);
let written = fingerprint(current);
let libraryPanel = null;   // set once the library opens; null where IndexedDB is unavailable

// Reports need the open map to leave its words out of an error's message.
const shell = createShell({ config, feedback: { getSnapshot: () => snapshot() }, actions: [
  { label: 'Add pin', id: 'pin-add', primary: true, onClick: () => placing ? stopPlacing() : startPlacing() },
  { label: 'Add media', id: 'media-add', primary: true, extra: true, onClick: () => { stopPlacing(); mediaEditor.open(); } },
  { label: 'Add event', id: 'event-add', primary: true, extra: true, onClick: () => { stopPlacing(); addEvent(); } },
  { label: 'Share', id: 'share-open', primary: true, onClick: () => share.open() },
  { label: 'QR code', id: 'qr-open', primary: true, extra: true, onClick: () => qr.open(urlState.build(snapshot()).href) },
  { label: 'Loop', id: 'recenter', primary: true, onClick: () => recenter() },
] });
shell.toolbar.prepend(title);
// The kit's bar stays one slim line; the map's title and buttons have the row below it.
const actionBar = element('div', null, { className: 'fk-compact action-bar' });
shell.toolbar.hidden = false;
actionBar.append(shell.toolbar);
shell.header.after(actionBar);
// Buttons that live only in the More menu.
function menuButton(label, id, onClick) {
  const button = element('button', label, { type: 'button', id });
  button.onclick = () => { shell.drawer.dialog.close(); onClick(); };
  shell.drawer.body.append(button);
  return button;
}

const [[south, west], [north, east]] = CHICAGO_BOUNDS;
// Viewers who ask the system for less motion get a map that jumps instead of gliding.
const still = matchMedia('(prefers-reduced-motion: reduce)').matches, motion = still ? { animate: false } : {};
const map = L.map('map', { center: LOOP_CENTER, zoom: DEFAULT_ZOOM, minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM, maxBounds: CHICAGO_BOUNDS, maxBoundsViscosity: 0.8, zoomControl: false,
  zoomAnimation: !still, fadeAnimation: !still, markerZoomAnimation: !still, inertia: !still });
// Scrolled Leaflet popups need tabindex="0" so keyboard users can scroll them (WCAG 2.1 AA).
map.on('popupopen', event => {
  const content = event.popup?._contentNode;
  if (!content) return;
  if (content.classList.contains('leaflet-popup-scrolled')) content.tabIndex = 0;
  else content.removeAttribute('tabindex');
});
// Search first so it sits at the top left, above zoom and "my location".
const search = createSearch(L, map, { places: () => searchPlaces(), onPick: place => showSearchHit(place), addressLookup: !SELF_CONTAINED,
  snapCorner: (label, lat, lon) => corners.snap(label, lat, lon) });
L.control.zoom({ position: 'topleft' }).addTo(map);
// CORS tiles can be kept by the offline worker without the quota cost of opaque responses.
// With the downtown map on, tiles wholly inside its box are never fetched (options.skipInsideBox).
const MaskedTiles = L.TileLayer.extend({
  _isValidTile(coords) {
    if (this.options.skipInsideBox && tileInsideBox(L, this._map, coords, this.getTileSize().x)) return false;
    return L.TileLayer.prototype._isValidTile.call(this, coords);
  },
});
// The data layers add the tiles when the map's base needs them. A self-contained copy has none.
const tiles = SELF_CONTAINED ? null : new MaskedTiles(TILE_URL, { maxZoom: MAX_ZOOM, attribution: TILE_ATTRIBUTION, crossOrigin: true });
map.attributionControl.addAttribution(TILE_ATTRIBUTION);
L.control.scale({ imperial: true, metric: true }).addTo(map);
// Remind me (E2) from any popup. The dialog needs the services, which open later, so the
// layers ask canRemind() each time a popup opens and call remindAbout once it exists.
let remindAbout = null;
const canRemind = () => Boolean(remindAbout);
const pins = createPinLayer(L, map, {
  canRemind,
  onEdit: id => { const pin = findPin(id); if (pin) { pins.close(); editor.open(pin); } },
  onMove: (id, lat, lon) => setPins(current.map.pins.map(p => p.id === id ? pinAt(lat, lon, p) : p)),
  // A pin's channel opens; a pin without one gets a spot channel, kept in the map (C8).
  onChannel: SELF_CONTAINED ? null : id => {
    const pin = findPin(id);
    if (!pin) return;
    let channel = pin.ch;
    if (!channel) {
      const [lat, lon] = pinLocation(pin);
      channel = spotChannel(encodeGeohash(lat, lon, 9));
      setPins(current.map.pins.map(p => p.id === id ? { ...p, ch: channel } : p));
    }
    if (pin.label && parseChannel(channel)?.kind === 'spot' && setSpotName(channel, pin.label)) void channels?.publishProfile({ click: Boolean(getHandle()) }).catch(() => {});
    pins.close();
    void openChannel(channel);
  },
  onRemind: SELF_CONTAINED ? null : id => {
    const pin = findPin(id);
    if (!pin) return;
    pins.close();
    remindAbout?.({ text: pin.label || 'Pin', at: pin.at });
  },
  onShare: SELF_CONTAINED ? null : id => {
    const pin = findPin(id);
    if (!pin) return;
    pins.close();
    const { id: _, ...rest } = pin;
    // The map's link goes along only when the note is cut, so the rest can be read there.
    const link = [...pin.md].length > SHARE_NOTE ? { link: mapFragment() } : {};
    void sharePost?.open({ share: { kind: 'pin', id: newMediaId(), pin: rest, ...link }, context: { pin } });
  },
});
createPanes(map);
const latlonFormat = () => getFormat() === 'dms' ? 'dms' : 'decimal';
// Street corners from the intersections data, once it has loaded (data is created below).
const corners = createCorners(() => data.features.get('intersections') ?? []);
const overlays = createOverlays(L, map, { latlonFormat, extras: { grid: group => drawCornerLabels(L, map, group, () => data.features.get('intersections') ?? []) } });
const readout = createReadout(L, map, { latlonFormat, corner: (lat, lon) => corners.describe(lat, lon) });
// Optional ?data=<id> query parameter to view a historical data snapshot (docs/data-history.md).
const dataParam = parseDataParam(location.search);
const DATA_BASE_URL = new URL('../data/', import.meta.url);
// A data file that failed to load (or a historical snapshot notice) stays said after navigation clears status.
let dataProblem = dataParam.error ?? '';
let dataNotice = '';
let dataNoticeAction = null;
function latestDataButton(id = 'data-use-latest') {
  const button = element('button', 'Use latest data', { type: 'button', id });
  button.onclick = () => { location.href = snapshotLink(location.href, null); };
  return button;
}
if (dataParam.error) dataNoticeAction = () => latestDataButton();
const data = createDataLayers(L, map, { tiles, overlays, readout, snapshotId: dataParam.id,
  onChange: ({ layers, level, gps: offer, overlays: on, base }) => setLayers(layers, level, offer, on, base),
  onError: () => {
    dataProblem = dataParam.id
      ? `Data snapshot ${dataParam.id} could not be loaded. Pins still work.`
      : 'Some map data could not be loaded. Pins still work.';
    if (dataParam.id) dataNoticeAction = () => latestDataButton();
    setStatus(dataProblem, ...(dataNoticeAction ? [' ', dataNoticeAction()] : []));
  },
  // A self-contained copy contacts no other server, so it has nothing to load automatically.
  panelExtras: SELF_CONTAINED ? {} : { media: autoLoadControl() },
  // Channels need SubEtha, so a self-contained copy has none.
  onChannel: SELF_CONTAINED ? null : place => { map.closePopup(); channels.open({ ...place, channel: placeChannel(place.place) }); },
  onRemind: SELF_CONTAINED ? null : place => { map.closePopup(); remindAbout?.({ text: place.title, at: encodeGeohash(place.lat, place.lon, 9) }); },
  onDiagram: () => diagramView.open(),
  canRemind });
const mapCentre = () => { const { lat, lng } = map.getCenter(); return [lat, lng]; };
// Files added here are kept in this browser. It opens in the background, so the map
// never waits for it; it resolves null where it cannot open.
const mediaStore = openMediaStore().catch(() => null);
const store = new HashBinStore({ config, type });
// SubEtha, cronly and HashBin through Fragment Kit's services (docs/services-plan.md, D).
// Creating them contacts nothing; devicebasedauth.org loads only when the person connects.
const services = SELF_CONTAINED ? null : await openServices({ config, type }).catch(() => null);
const confirmHashbin = async (cost, info) => globalThis.confirm(
  `Publishing to HashBin (${formatRetention(info?.retentionMonths)}) costs $${cost.toFixed(4)}. Go ahead?`
);
// Publishing uses HashBin's window when a client ID is set (up to 5 MiB), or DBA HashBin (up to 1 MiB).
const publisher = createMediaPublisher({ hashbin: store, store: mediaStore, enabled: Boolean(config.hashbinClientId) && !SELF_CONTAINED, services, confirm: confirmHashbin });
// Channel posts and the HashBin files the viewer opened, kept for reading offline (C4).
const channelStore = SELF_CONTAINED ? Promise.resolve(null) : openChannelStore().catch(() => null);
// A HashBin file opened once comes from this device after that: it was checked against its
// CID when it arrived, and the CID names those bytes for good.
async function fetchKeptFile(item, options) {
  const kept = await (await channelStore)?.file(item.src.cid).catch(() => null);
  if (kept) return kept;
  const blob = await fetchMediaFile(item, options);
  void (async () => (await channelStore)?.keepFile(item.src.cid, blob))().catch(() => {});
  return blob;
}
// How media files are found, loaded and published, for popups and the viewer alike.
const mediaFiles = {
  localFile: async cid => (await mediaStore)?.file(cid) ?? null,
  fetchFile: SELF_CONTAINED ? null : fetchKeptFile, autoLoad: item => autoLoadable(item) ? getAutoLoad() : 'never',
  asked: { answer: null },   // Ask each time's answer, for as long as this page is open
  publisher, onPublish: (item, blob, options) => publisher.publish(item, blob, snapshot(), options),
};
const mediaPlaceName = async id => {
  const feature = await data.feature(id).catch(() => null);
  if (!feature?.properties) return null;
  return feature.properties.name ?? (feature.properties.building ? accessDisplayName(feature.properties) : null);
};
const canFollowHandle = handle => !SELF_CONTAINED && handle !== getHandle() && !getFollows().includes(handle);
function followHandle(handle) {
  if (SELF_CONTAINED || !HANDLE.test(handle) || getFollows().includes(handle)) return;
  setFollows([...getFollows(), handle]);
  setMutes(getMutes().filter(value => value !== handle));
  channelSettings();
  setStatus(`Following @${handle}. Their posts show in channels and on the map.`);
}
const media = createMediaLayer(L, map, data.groups.get('media'), {
  placeName: mediaPlaceName, files: mediaFiles,
  onRemove: id => { map.closePopup(); setMedia(current.map.media.filter(item => item.id !== id)); },
  onHide: id => { map.closePopup(); setHiddenItems([...getHiddenItems(), id]); showMedia(); setStatus('Hidden on this device. See More → Moderation to show it again.'); },
  onFollow: SELF_CONTAINED ? null : followHandle, canFollow: canFollowHandle,
  onPostChannel: SELF_CONTAINED ? null : item => void sharePost?.open({ media: item, context: { media: item } }),
  onView: id => viewer.open(viewable(), id),
  onRemind: SELF_CONTAINED ? null : item => void remindItem(item), canRemind,
});
const mediaPanel = createMediaPanel(L, map, { container: document.getElementById('app'),
  placeName: mediaPlaceName,
  mapCentre: () => { const { lat, lng } = map.getCenter(); return [lat, lng]; },
  onFilter: filter => setFilter(filter),
  onOnlyFollowing: SELF_CONTAINED ? null : on => { setOnlyFollowing(on); showMedia(); },
  onSavePosts: SELF_CONTAINED ? null : list => saveFilteredPosts(list),
  onOpen: () => diagramView?.close(),
  onPick: id => showMediaOnMap(id) });
function showDiagramPlace(place) {
  whenSettled(() => {
    map.setView([place.lat, place.lon], Math.max(map.getZoom(), 17), { animate: false });
    if (place.id && data.openFeature(place.id)) return;
    const body = element('div', null, { className: 'data-popup' });
    body.append(element('h3', place.title));
    if (place.detail) body.append(element('p', place.detail));
    if (place.id && channels) {
      const ch = element('button', 'Channel', { type: 'button', className: 'data-channel', 'aria-label': `Channel: posts about ${place.title}` });
      ch.onclick = () => { map.closePopup(); channels.open({ place: place.id, title: place.title, lat: place.lat, lon: place.lon, channel: placeChannel(place.id) }); };
      body.append(ch);
    }
    body.append(locationView(place.lat, place.lon), externalLinks(place.lat, place.lon, place.title));
    L.popup({ maxWidth: 260 }).setLatLng([place.lat, place.lon]).setContent(body).openOn(map);
  });
}
const pedwayRouteLayer = L.layerGroup().addTo(map);
let showingRouteStatus = false;
function showPedwayRoute(route, graph) {
  pedwayRouteLayer.clearLayers();
  if (!route?.reachable || !route.edges?.length) {
    if (showingRouteStatus) { showingRouteStatus = false; setStatus(''); }
    return;
  }
  const segments = routeLatLngs(route, graph);
  const allPoints = [];
  for (const seg of segments) {
    allPoints.push(...seg.latlngs);
    L.polyline(seg.latlngs, { color: '#ffffff', weight: seg.gap ? 7 : 9, opacity: 0.9, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(pedwayRouteLayer);
    L.polyline(seg.latlngs, { color: '#d81b60', weight: seg.gap ? 4 : 5, opacity: 0.95, interactive: false, lineCap: 'round', lineJoin: 'round', ...(seg.gap ? { dashArray: '6 8' } : {}) }).addTo(pedwayRouteLayer);
  }
  if (allPoints.length) {
    whenSettled(() => map.fitBounds(L.latLngBounds(allPoints), { padding: [50, 50], maxZoom: 18, ...motion }));
  }
  const clear = element('button', 'Clear route', { type: 'button', id: 'route-clear-status' });
  clear.onclick = () => diagramView.clearRoute();
  showingRouteStatus = true;
  setStatus(`Pedway route: ${route.fromName} → ${route.toName} (${formatDistance(route.totalM)}, ~${route.walkMin} min). `, clear);
}
const diagramView = createDiagramView(map, {
  container: document.getElementById('app'),
  loadData: () => data.schematicData(),
  onOpen: () => mediaPanel.close(),
  onPick: place => showDiagramPlace(place),
  onRoute: (route, graph) => showPedwayRoute(route, graph),
});
// Viewer-side filters (C5 hidden kinds, hidden map items, and "only people I follow"): never in links.
const visibleMapMedia = () => {
  const hiddenIds = new Set(getHiddenItems()), masked = new Set(getHiddenKinds());
  return current.map.media.filter(item => !hiddenIds.has(item.id) && !masked.has(item.kind));
};
const filterContext = () => ({ inView: null, onlyFollowing: !SELF_CONTAINED && getOnlyFollowing(), follows: getFollows(), handle: getHandle() });
// The viewer steps through the items the map shows, channel posts with them, in the filter's order (oldest first).
const viewable = () => filterMedia([...visibleMapMedia(), ...(posts?.items() ?? [])], current.map.filter ?? {}, filterContext());
const isPost = id => Boolean(posts?.post(id));
const moderationView = createModerationView({ selfContained: SELF_CONTAINED, onChange: () => { posts?.refilter(); channels?.refresh(); showMedia(); showUnread(); showSharedPins(); } });
// Place channels on SubEtha (C): reading needs nothing; posting goes through devicebasedauth.org's frame.
// The row of actions says when posts wait to be sent (C4): the kit keeps its status under More.
const outboxStatus = element('span', '', { id: 'outbox-status', hidden: '' });
actionBar.append(outboxStatus);
function showOutbox({ waiting, failed }) {
  outboxStatus.hidden = !waiting && !failed;
  const send = element('button', waiting ? 'Send now' : 'Show', { type: 'button', id: 'outbox-send' });
  send.onclick = () => channels.sendWaiting();
  const parts = [waiting && `${waiting} post${waiting === 1 ? '' : 's'} waiting to send`, failed && `${failed} not sent`].filter(Boolean);
  outboxStatus.replaceChildren(`${parts.join(', ')} `, send);
}
// Profiles (C2): what the people this viewer follows post to and follow.
const profiles = SELF_CONTAINED ? null : createProfiles({ store: channelStore });
let unread = new Map();   // channel → unread posts (showUnread)
let postsReady = false;   // true once kept posts and profiles have loaded on startup
// Follows, mutes and followed channels changed somewhere: everything that shows them follows,
// and the profile is sent again if its channels changed (from a click, so it can connect).
function channelSettings({ from = null } = {}) {
  posts?.refilter();
  if (from !== 'channel') channels?.refresh();
  channelList?.refresh();
  moderationView.refresh();
  showMedia();
  void posts?.refreshFollowed();
  showUnread(); watchUnread();
  if (from !== 'channel') void channels?.publishProfile({ click: Boolean(getHandle()) }).catch(() => {});
}
const channels = SELF_CONTAINED ? null : createChannelView({ services, store: channelStore, onOutbox: showOutbox, files: mediaFiles,
  // Puts the people this viewer follows into the map, for whoever opens its link.
  onSuggest: handles => { current = type.normalize({ ...current, src: title.value, map: { ...current.map, follow: handles } }); changed(); },
  onSave: item => savePost(item),
  onKept: envelopes => posts.add(envelopes), onSettings: () => channelSettings({ from: 'channel' }),
  onOpenMap: link => openSharedMap(link), onAddPin: pin => addSharedPin(pin), onAddEvent: event => addSharedEvent(event),
  onPostLater: SELF_CONTAINED || !services ? null : post => postLaterFor(post),
  onModeration: () => moderationView.open(),
  onOpenRoom: topic => void openRoom(topic),
  onRead: (channel, id) => { if ((getLastRead()[channel] ?? '') < id) { markRead(channel, id); showUnread(); } },
  onProfile: value => channelList?.profileStatus(value), onSentProfile: (handle, envelope) => profiles.sent(handle, envelope),
  complete: async (kind, query, place) => {
    if (kind === 'person') return personSuggestions(query, [...getFollows(), ...(posts?.items() ?? []).map(item => item.by?.handle).filter(Boolean)]);
    const followed = getChannels();
    const names = new Map(await Promise.all(followed.map(async channel => [channel, await channelName(channel)])));
    return channelSuggestions(query, { features: await data.places(), near: place?.lat != null ? [place.lat, place.lon] : mapCentre(), followed, names });
  } });
// Where a channel is and what it is called, from the map's data.
// A spot has no name in the data: this map's pin or event, this viewer's own name for it, or a followed profile's.
function spotName(channel) {
  return current.map.pins.find(pin => pin.ch === channel && pin.label)?.label
    ?? (current.map.events ?? []).find(event => event.ch === channel && event.title)?.title
    ?? getSpotNames()[channel] ?? profiles?.spotName(channel, getFollows()) ?? null;
}
const channelName = async channel => parseChannel(channel)?.kind === 'spot' ? spotName(channel)
  : (await locateChannel(channel, id => data.feature(id).catch(() => null)).catch(() => null))?.name ?? null;
const locate = async channel => { const found = await locateChannel(channel, id => data.feature(id).catch(() => null)); return found ? [found.lat, found.lon] : null; };
/** Opens a hosted room (C6) at '@owner/pedway_<channel>'. */
async function openRoom(topic, { move = false } = {}) {
  const parsed = parseRoomTopic(topic);
  if (!parsed || !channels) return;
  await data.loaded.catch(() => {});
  const found = await locateChannel(parsed.channel, id => data.feature(id).catch(() => null)).catch(() => null);
  const [lat, lon] = found ? [found.lat, found.lon] : mapCentre();
  const title = parsed.kind === 'topic' ? channelLabel(parsed.channel) : parsed.kind === 'spot' ? spotName(parsed.channel) ?? `Spot ${parsed.key}`
    : found?.name ?? (parsed.kind === 'area' ? `Area ${parsed.key}` : channelLabel(parsed.channel).slice(1));
  personView?.close(); channelList?.close(); map.closePopup();
  if (move && found) whenSettled(() => map.setView([lat, lon], Math.max(map.getZoom(), 17), { animate: false }));
  channels.open({ channel: parsed.channel, title, place: parsed.kind === 'place' ? parsed.key : null, lat, lon, room: parsed.topic, owner: parsed.owner });
}
/** Opens a HashBin archive map (C7) as a new history entry. */
function openArchiveCid(cid) { openSharedMap(`#${cid}`); }
/** Builds this viewer's post archive (C7): downloads a map file or publishes to HashBin and updates their profile. */
async function archiveMyPosts({ publish }) {
  const handle = getHandle();
  if (!handle) throw new Error('Connect in a channel first so Pedway knows your SubEtha handle.');
  const kept = [...(posts?.envelopes() ?? []), ...(await (await channelStore)?.allPosts().catch(() => []) ?? [])];
  const { doc, count, dropped } = buildArchiveDoc({ envelopes: kept, handle, name: getPublisher() });
  if (!count) throw new Error(`No posts by @${handle} are kept on this device yet.`);
  const serialized = urlState.documents.serialize(doc);
  const suffix = dropped ? ` (${dropped} older posts left out under the ${LIMITS.media}-item limit.)` : '';
  if (!publish) {
    download(new Blob([serialized], { type: 'application/json' }), `pedway-archive-${handle}.json`);
    return `Downloaded ${count} post${count === 1 ? '' : 's'} as a map file.${suffix}`;
  }
  const result = await publisher.publishRaw(serialized, { contentType: 'application/json', fileName: `pedway-archive-${handle}.json`, snapshot: snapshot() });
  if (result.redirected) return 'Opening HashBin to publish your archive…';
  setProfileArchive(result.cid);
  await channels.publishProfile({ click: true, force: true });
  return `Archived ${count} post${count === 1 ? '' : 's'} to HashBin and updated your profile.${suffix}`;
}
/** Opens any channel by name: a place's (named from the data), an area's or a topic's. move: centre the map on it. */
async function openChannel(channel, { move = false } = {}) {
  if (channel === SHARED && channels) {
    personView?.close(); channelList?.close(); map.closePopup();
    const [lat, lon] = mapCentre();
    return channels.open({ channel: SHARED, title: 'Shared with you', place: null, lat, lon });
  }
  const parsed = parseChannel(channel);
  if (!parsed || !channels) return;
  await data.loaded.catch(() => {});
  const found = await locateChannel(channel, id => data.feature(id).catch(() => null)).catch(() => null);
  const [lat, lon] = found ? [found.lat, found.lon] : mapCentre();
  const title = parsed.kind === 'topic' ? channelLabel(channel) : parsed.kind === 'spot' ? spotName(channel) ?? `Spot ${parsed.key}`
    : found?.name ?? (parsed.kind === 'area' ? `Area ${parsed.key}` : channelLabel(channel).slice(1));
  personView?.close(); channelList?.close(); map.closePopup();
  if (move && found) whenSettled(() => map.setView([lat, lon], Math.max(map.getZoom(), 17), { animate: false }));
  channels.open({ channel, title, place: parsed.kind === 'place' ? parsed.key : null, lat, lon });
}
const personView = SELF_CONTAINED ? null : createPersonView({ profiles, onSettings: () => channelSettings(), onOpenArchive: openArchiveCid });
const channelList = SELF_CONTAINED ? null : createChannelList({
  onOpen: channel => openChannel(channel),
  onOpenRoom: topic => openRoom(topic),
  onOpenArea: () => { const [lat, lon] = mapCentre(); void openChannel(areaChannel(encodeGeohash(lat, lon, 7))); },
  nameOf: channelName, unreadOf: channel => unread.get(channel) ?? 0,
  onShared: () => openChannel(SHARED),
  onArchive: archiveMyPosts, canArchivePublish: () => publisher.enabled, onOpenArchive: openArchiveCid,
  publish: () => channels.publishProfile({ click: true, force: true }), setupView, onSettings: () => channelSettings(),
});
// @people and #channels in any text open here; elsewhere they are ordinary links.
if (!SELF_CONTAINED) setMentionHandlers({ person: handle => { channelList.close(); personView.open(handle); }, channel: channel => void openChannel(channel), name: channelName });
function savePost(item) {
  if (current.map.media.some(value => value.id === item.id)) return false;
  if (current.map.media.length >= LIMITS.media) { setStatus(`A map can have at most ${LIMITS.media} media items.`); return false; }
  setMedia([...current.map.media, item]);
  return true;
}
/** Saves a filtered set of channel posts into the map as media items (C7). */
function saveFilteredPosts(list) {
  const raw = list.map(entry => posts?.post(entry.id)?.item ?? entry);
  const merged = mergeMedia(current.map.media, raw);
  if (merged.added) setMedia(merged.media);
  if (!merged.added && !merged.dropped) return `All ${raw.length} post${raw.length === 1 ? '' : 's'} already on this map.`;
  const parts = [merged.added && `Saved ${merged.added} post${merged.added === 1 ? '' : 's'} to this map`,
    merged.dropped && `${merged.dropped} did not fit under the ${LIMITS.media}-item limit`].filter(Boolean);
  return `${parts.join('; ')}.`;
}
// Channel posts from the people this viewer follows, on the map beside its own media (C3).
const posts = SELF_CONTAINED ? null : createPostLayer(L, map, data.groups.get('posts'), {
  store: channelStore, placeName: mediaPlaceName, files: mediaFiles, onSave: item => savePost(item), profiles, locate,
  onView: id => viewer.open(viewable(), id), onChannel: place => channels.open(place), onChange: () => { showMedia(); showUnread(); showSharedPins(); },
  onRemind: item => void remindItem(item), canRemind });
// Pins shared with followers or in channels (SH), beside channel posts and switched with them.
const sharedPins = SELF_CONTAINED ? null : createSharedPins(L, map, data.groups.get('posts'), {
  onAdd: pin => addSharedPin(pin), onOpenMap: link => openSharedMap(link),
  onHide: id => { setHidden([...getHidden(), id]); showSharedPins(); showUnread(); } });
function showSharedPins() {
  sharedPins?.render(sharedPinsToShow(posts.envelopes(), { follows: getFollows(), mutes: getMutes(), hidden: getHidden(), handle: getHandle() }));
}
/** A shared pin becomes this map's own; false when the map has it already. */
function addSharedPin(shared) {
  if (current.map.pins.some(pin => pin.at === shared.at && pin.label === shared.label)) return false;
  if (current.map.pins.length >= LIMITS.pins) { setStatus(`A map can have at most ${LIMITS.pins} pins.`); return false; }
  setPins([...current.map.pins, { ...shared, id: nextId() }]);
  return true;
}
/** A shared map opens as a new history entry, as opening a file does. */
function openSharedMap(link) {
  const href = new URL(link, location.href).href;
  // The map open now keeps its latest state in its history entry, so Back returns to it.
  urlState.cancel();
  history.replaceState(null, '', urlState.build(snapshot()).href);
  history.pushState(null, '', href);
  lastNavigationEvent = href;
  lastPopstateHref = null;
  void navigate(href);
}
// Reminders and scheduled posts on cronly (E2, E3).
const scheduler = SELF_CONTAINED || !services ? null : createScheduler({ services, storagePrefix: config.storagePrefix });
const confirmCost = async cost => globalThis.confirm(`This costs $${cost.toFixed(4)} on cronly. Go ahead?`);
/** This viewer's SubEtha handle, asking the frame when it is not known yet (from a click). */
async function ensureHandle() {
  await scheduler.connect();
  if (getHandle()) return getHandle();
  const handle = await services.whoami();
  if (!HANDLE.test(handle ?? '')) throw new Error('Link devicebasedauth.org to your SubEtha account first: open a channel and Connect to post.');
  setHandle(handle);
  return handle;
}
const remindDialog = scheduler ? createRemindDialog({
  async onSave({ text, due, fire, at, link, place }) {
    const handle = await ensureHandle();
    const { readable, ...content } = reminderContent({ text, due, at, link, place });
    await scheduler.save({ kind: 'r', id: newMediaId(), topic: topicName(handle, REMINDERS), content, cron: onceCron(fire), once: true, label: text, at: fire }, { confirm: confirmCost });
    setStatus(`Reminder saved: ${readable}.`);
  },
}) : null;
remindAbout = remindDialog ? options => remindDialog.open(options) : null;
/** Remind me on a media item or post: its note's first line, at its spot, at its time when that is still ahead. */
async function remindItem(item) {
  const text = (item.text ?? '').split('\n').find(line => line.trim())?.replace(/[#*_`>[\]]/g, '').trim().slice(0, 120) || KIND_NAMES[item.kind];
  const time = Date.parse(item.time);
  const place = item.place ? await mediaPlaceName(item.place) : null;
  remindAbout?.({ text, at: item.at, place, ...(time > Date.now() + 3600e3 ? { due: time } : {}) });
}
let laterPost = null;   // the post Post later is scheduling: { post, resolve }
const postLater = scheduler ? createPostLaterDialog({
  explain: cron => services.cronly.explainCron(cron, { timezone: 'America/Chicago' }),
  async onSave({ once, at, repeat, cron }) {
    const { post } = laterPost;
    await ensureHandle();
    await scheduler.save({ kind: 'p', id: post.id, topic: post.topic, content: post.content, cron: once ? onceCron(at) : cron, once, label: post.label,
      ...(once ? { at } : { repeat }) }, { confirm: confirmCost });
    const done = laterPost; laterPost = null; done.resolve(true);
  },
}) : null;
postLater?.dialog.addEventListener('close', () => { if (laterPost) { const done = laterPost; laterPost = null; done.resolve(false); } });
function postLaterFor(post) {
  return new Promise(resolve => { laterPost = { post, resolve }; postLater.open({ label: post.label }); });
}
const scheduledPanel = scheduler ? createScheduledPanel({ scheduler, push: services.push ?? null, confirm: confirmCost }) : null;
if (scheduledPanel) scheduledPanel.onRemind = () => remindDialog.open({});
/** A reminder that arrived: said in the status bar, with Show to fly to its place or open its map. */
function showReminder(reminder) {
  if (!reminder || reminder.stale) return;
  const when = new Date(reminder.due).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const show = element('button', 'Show', { type: 'button', id: 'reminder-show' });
  show.onclick = () => {
    if (reminder.link) return openSharedMap(reminder.link);
    if (reminder.at) { const [lat, lon] = pinLocation({ at: reminder.at }); map.setView([lat, lon], Math.max(map.getZoom(), 17), motion); }
  };
  setStatus(`Reminder: ${reminder.text}${reminder.place ? ` at ${reminder.place}` : ''}, ${when}. `, ...(reminder.link || reminder.at ? [show] : []));
}
/** Reminders sent since this browser last looked, where it has connected before (no new question). */
async function checkReminders() {
  if (!scheduler || !getHandle() || !services.subetha) return;
  try {
    if (!(await scheduler.reconnect())) return;
    const messages = await services.subetha.poll([REMINDERS]);
    for (const message of messages) showReminder(decodeReminder(message));
  } catch { /* offline or not linked: they wait on SubEtha */ }
}
// A tapped notification hands over the topic and id; the page reads the message itself.
services?.push?.onOpen(async ({ name, id }) => {
  if (name !== REMINDERS) return;
  try {
    await scheduler.reconnect();
    showReminder(decodeReminder(await services.subetha.get(name, id)));
    await services.subetha.ack(name, id, { via: 'webpush' }).catch(() => {});
  } catch (error) { setStatus(`Could not read the reminder: ${error.message}`); }
});

/** Publishes a map document to HashBin (DBA up to 1 MiB, or popup window with client ID). */
async function publishMapToHashbin(doc = snapshot(), options = {}) {
  const serialized = urlState.documents.serialize(doc);
  const result = await publisher.publishRaw(serialized, { kind: 'map', contentType: 'application/json', fileName: 'pedway-map.json', snapshot: doc, ...options });
  if (result.redirected) return { redirected: true };
  return { ...result, href: new URL('#' + result.cid, urlState.build(doc).href).href };
}
// Where a map, pin or media item can be posted: its own channel and area, then the channels followed.
const sharePost = SELF_CONTAINED ? null : createSharePost({
  async choices({ pin = null, media: item = null }) {
    const [lat, lon] = pin ? pinLocation(pin) : item ? mediaLocation(item) : mapCentre();
    let itemChannel = null;
    if (item) { try { itemChannel = channelOf(item); } catch { /* rough area */ } }
    const near = [...(pin?.ch ? [pin.ch] : []), ...(itemChannel ? [itemChannel] : []), areaChannel(encodeGeohash(lat, lon, 7))];
    return Promise.all([...near, ...getChannels().filter(channel => channel !== SHARED)].map(async channel => ({ channel, label: channelLabel(channel, await channelName(channel)) })));
  },
  onPublishMap: publisher.enabled ? () => publishMapToHashbin() : null,
  async onPost(channel, comment, shared) {
    await openChannel(channel);
    await channels.share({ ...shared, ...(comment ? { comment } : {}) });
  },
  async onPostMedia(channel, item) {
    await openChannel(channel);
    await channels.postMedia(item);
  },
});
// Unread posts in channels (U): a count at each channel's place, on the Channels button and on
// the app's icon. Read means shown in the channel's dialog (src/channel-view.js onRead).
const unreadLayer = SELF_CONTAINED ? null : createUnreadLayer(L, map, data.groups.get('unread'), { locate, nameOf: channelName, onOpen: channel => void openChannel(channel) });
let unreadTotal = -1;
function showUnread() {
  if (!posts) return;
  unread = unreadCounts(posts.envelopes(), { lastRead: getLastRead(), follows: getFollows(), mutes: getMutes(), hidden: getHidden(), hiddenKinds: getHiddenKinds(), handle: getHandle() });
  void unreadLayer.render(unread);
  const total = totalUnread(unread);
  const button = document.getElementById('channels-open');
  if (button) {
    button.replaceChildren('Channels', ...(total ? [element('span', String(total), { className: 'menu-count', 'aria-hidden': 'true' })] : []));
    if (total) button.setAttribute('aria-label', `Channels, ${total} unread`); else button.removeAttribute('aria-label');
  }
  if (total === unreadTotal) return;
  unreadTotal = total;
  if (total) void navigator.setAppBadge?.(total)?.catch(() => {}); else void navigator.clearAppBadge?.()?.catch(() => {});
}
// Which channels to keep live: those this map's pins and events name, those followed, then those with kept posts.
function watchUnread() {
  if (!posts) return;
  const kept = posts.envelopes().slice().sort((a, b) => (a.id < b.id ? 1 : -1)).map(envelope => parseTopic(envelope.topic)?.channel).filter(Boolean);
  const named = [...current.map.pins, ...(current.map.events ?? [])].map(item => item.ch).filter(Boolean);
  void posts.watch([...watchedChannels({ named, followed: getChannels(), kept }), SHARED]);
}
const viewer = createMediaViewer({ placeName: mediaPlaceName, files: mediaFiles, isPost, onShowOnMap: id => showMediaOnMap(id),
  onFollow: SELF_CONTAINED ? null : followHandle, canFollow: canFollowHandle });
function showMediaOnMap(id) {
  const key = isPost(id) ? 'posts' : 'media', layer = key === 'posts' ? posts : media;
  if (!current.map.layers[key]) setLayers({ ...current.map.layers, [key]: true }, current.map.level);
  whenSettled(() => { map.setView(layer.location(id), Math.max(map.getZoom(), 17), motion); layer.open(id); });
}
const gps = createGps(L, map, { setStatus: (...args) => setStatus(...args), onDropPin: (lat, lon) => { gps.stop(); addPin(lat, lon); },
  accessPoints: () => data.features.get('access') });
// Named places the search box can find without the network.
function searchPlaces() {
  const named = (key, detail) => (data.features.get(key) ?? []).filter(f => f.properties.name)
    .map(f => ({ name: f.properties.name, detail: detail(f.properties), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }));
  return [
    ...current.map.pins.filter(pin => pin.label).map(pin => { const [lat, lon] = pinLocation(pin); return { name: pin.label, detail: 'Pin on this map', lat, lon }; }),
    ...named('cta', p => `CTA ${p.lines?.join(', ') ?? ''}`.trim()),
    ...named('metra', p => `Metra ${p.lines?.join(', ') ?? ''}`.trim()),
    ...(data.features.get('access') ?? []).filter(f => f.properties.name || f.properties.building).map(f => ({
      name: accessDisplayName(f.properties),
      detail: { elevator: 'Pedway elevator', station: 'Station entrance' }[f.properties.kind] ?? 'Pedway entrance',
      lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
    })),
    ...named('poi', p => `${POI_KINDS[p.kind] ?? p.kind}${p.pedway ? ', on the Pedway' : ''}`),
  ];
}
const searchMarker = L.circleMarker([0, 0], { radius: 10, color: '#d81b60', weight: 3, fillOpacity: 0.15, className: 'search-marker' });
function showSearchHit(place) {
  stopPlacing();
  const body = element('div', null, { className: 'search-hit' });
  const drop = element('button', 'Drop pin here', { type: 'button', id: 'search-drop' });
  drop.onclick = () => { searchMarker.remove(); addPin(place.lat, place.lon); };
  body.append(element('h3', place.name), locationView(place.lat, place.lon), drop, externalLinks(place.lat, place.lon, place.name));
  searchMarker.setLatLng([place.lat, place.lon]).bindPopup(body, { maxWidth: 280 }).addTo(map);
  whenSettled(() => {
    const zoom = Math.max(map.getZoom(), 18), target = L.latLng(place.lat, place.lon);
    if (map.getCenter().distanceTo(target) < 1 && map.getZoom() === zoom) return searchMarker.openPopup();
    // Open the popup once the map has arrived, so it does not shift under the user's finger.
    map.once('moveend', () => searchMarker.openPopup());
    map.setView(target, zoom, motion);
  });
}
const mediaEditor = createMediaEditor({
  mapCentre: () => { const { lat, lng } = map.getCenter(); return [lat, lng]; },
  gpsFix: () => gps.fix, places: () => data.places(), store: mediaStore, canPublish: publisher.enabled,
  existingIds: () => new Set(current.map.media.map(item => item.id)),
  onAdd: item => {
    if (current.map.media.length >= LIMITS.media) return setStatus(`A map can have at most ${LIMITS.media} media items.`);
    // A new item the filter would hide clears the filter, so it shows where it was put.
    const { filter = {} } = current.map;
    if (isFiltering(filter) && !matches(item, filter, { inView: null })) {
      current = type.normalize({ ...current, map: without(current.map, 'filter') });
      setStatus('The media filters were cleared to show what you added.');
    }
    setMedia([...current.map.media, item]);
    // Show the new item where it is, and the layer if it was off.
    if (!current.map.layers.media) setLayers({ ...current.map.layers, media: true }, current.map.level);
    whenSettled(() => { map.setView(media.location(item.id), Math.max(map.getZoom(), 17), { animate: false }); media.open(item.id); });
  },
});
// Events (E1): on the map in their own layer, edited in their own dialog.
const findEvent = id => (current.map.events ?? []).find(event => event.id === id);
function setEvents(list) {
  current = type.normalize({ ...current, src: title.value, map: { ...current.map, events: list } });
  eventLayer.render(current.map.events ?? []);
  if (postsReady) watchUnread();
  changed();
}
const eventLayer = createEventLayer(L, map, data.groups.get('events'), {
  placeName: id => mediaPlaceName(id), link: () => urlState.build(snapshot()).href,
  onEdit: id => { const event = findEvent(id); if (event) eventEditor.open(event); },
  onMove: (id, lat, lon) => setEvents(current.map.events.map(event => event.id === id ? { ...event, at: encodeGeohash(lat, lon, 9) } : event)),
  onChannel: SELF_CONTAINED ? null : id => {
    const event = findEvent(id);
    if (!event) return;
    let channel = event.ch ?? (event.place ? placeChannel(event.place) : null);
    if (!channel) {
      const [lat, lon] = pinLocation(event);
      channel = spotChannel(encodeGeohash(lat, lon, 9));
      setEvents(current.map.events.map(value => value.id === id ? { ...value, ch: channel } : value));
      if (setSpotName(channel, event.title)) void channels?.publishProfile({ click: Boolean(getHandle()) }).catch(() => {});
    }
    void openChannel(channel);
  },
  canRemind,
  onRemind: SELF_CONTAINED ? null : async id => {
    const event = findEvent(id);
    if (!event) return;
    const link = mapFragment();
    remindAbout?.({ text: event.title, due: Date.parse(event.start), at: event.at, place: event.place ? await mediaPlaceName(event.place) : null,
      ...(link.length <= 2000 ? { link } : {}) });
  },
  onShare: SELF_CONTAINED ? null : id => {
    const event = findEvent(id);
    if (!event) return;
    const { id: _, ...rest } = event;
    const link = [...event.md].length > SHARE_NOTE ? { link: mapFragment() } : {};
    void sharePost?.open({ share: { kind: 'event', id: newMediaId(), event: rest, ...link }, context: { pin: event } });
  },
});
const eventEditor = createEventEditor({
  onSave: event => {
    const list = current.map.events ?? [];
    setEvents(list.some(value => value.id === event.id) ? list.map(value => value.id === event.id ? event : value) : [...list, event]);
    if (!current.map.layers.events) setLayers({ ...current.map.layers, events: true }, current.map.level);
    whenSettled(() => eventLayer.open(event.id));
  },
  onDelete: id => setEvents((current.map.events ?? []).filter(event => event.id !== id)),
});
function nextEventId() {
  const ids = new Set((current.map.events ?? []).map(event => event.id));
  let n = ids.size + 1;
  while (ids.has('e' + n)) n++;
  return 'e' + n;
}
/** A new event at the map's centre, starting at the next whole hour. */
function addEvent() {
  if ((current.map.events ?? []).length >= LIMITS.events) return setStatus(`A map can have at most ${LIMITS.events} events.`);
  const [lat, lon] = mapCentre();
  const start = fromChicagoWall(toChicagoWall(Math.ceil(Date.now() / 3600e3) * 3600e3));
  eventEditor.open({ id: nextEventId(), title: '', start, at: encodeGeohash(lat, lon, 9), md: '' }, { isNew: true });
}
/** An event shared over SubEtha becomes this map's own; false when the map has it already. */
function addSharedEvent(shared) {
  const list = current.map.events ?? [];
  if (list.some(event => event.title === shared.title && event.start === shared.start && event.at === shared.at)) return false;
  if (list.length >= LIMITS.events) { setStatus(`A map can have at most ${LIMITS.events} events.`); return false; }
  setEvents([...list, { ...shared, id: nextEventId() }]);
  return true;
}

const editor = createPinEditor({
  onSave: pin => { setPins(current.map.pins.map(p => p.id === pin.id ? pin : p)); pins.open(pin.id); },
  onDelete: id => setPins(current.map.pins.filter(p => p.id !== id)),
});

const without = (record, key) => Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
/** This map's fragment (#v1.…), for a share or reminder that opens it. */
const mapFragment = () => new URL(urlState.build(snapshot()).href).hash;
function snapshot() {
  const center = map.getCenter();
  return type.normalize({ src: title.value, map: { ...current.map,
    view: { c: [clamp(center.lat, south, north), clamp(center.lng, west, east)], z: clamp(Math.round(map.getZoom()), MIN_ZOOM, MAX_ZOOM) } } });
}
function setStatus(message, ...extra) {
  if (!message) {
    const fallback = dataProblem || dataNotice;
    if (fallback && dataNoticeAction) {
      status.replaceChildren(fallback, ' ', dataNoticeAction());
      status.hidden = false;
      return;
    }
    message = fallback;
  }
  status.replaceChildren(message, ...extra);
  status.hidden = !message;
}
/** Shows an error, with "Report this problem" when it may be a defect. The app's own messages, plain Errors, say what to do. */
function failed(error, doing) {
  showFailure(status, error, { doing, instructions: true });
  status.hidden = false;
}

// Pins: every change replaces the list, redraws, and writes the URL.
const findPin = id => current.map.pins.find(pin => pin.id === id);
function setPins(list) {
  recordStep('changed the pins', { pins: list.length });
  current = type.normalize({ ...current, src: title.value, map: { ...current.map, pins: list } });
  pins.render(current.map.pins);
  if (postsReady) watchUnread();
  changed();
}
function setMedia(list) {
  current = type.normalize({ ...current, src: title.value, map: { ...current.map, media: list } });
  showMedia();
  changed();
}
// The filter (M5) decides which markers show; the panel lists those in its scope.
function setFilter(filter) {
  current = type.normalize({ ...current, src: title.value, map: { ...current.map, filter } });
  showMedia();
  changed();
}
function showMedia() {
  const items = visibleMapMedia(), { filter = {} } = current.map, postItems = posts?.items() ?? [];
  const ctx = filterContext();
  const shown = list => isFiltering(filter) || ctx.onlyFollowing ? filterMedia(list, filter, ctx) : list;
  media.render(shown(items));
  posts?.render(shown(postItems));
  mediaPanel.update([...items, ...postItems], filter, { isPost, onlyFollowing: ctx.onlyFollowing, follows: ctx.follows, handle: ctx.handle });
}
// Layer, overlay and view choices go into the link and become this viewer's default for new maps.
function setLayers(layers, level, offer = current.map.gps, on = current.map.overlays, base = current.map.base) {
  current = type.normalize({ ...current, src: title.value, map: { ...current.map, layers, level, gps: offer, overlays: on, base } });
  data.show(current.map);
  setLayerDefaults({ layers: current.map.layers, level: current.map.level, overlays: current.map.overlays, base: current.map.base });
  changed();
}
function blankMap() {
  const { layers, level, overlays: on, base } = getLayerDefaults();
  const known = (record, defaults) => Object.fromEntries(Object.keys(defaults).filter(key => typeof record?.[key] === 'boolean').map(key => [key, record[key]]));
  return { src: '', map: { layers: known(layers, LAYERS), overlays: known(on, OVERLAYS), level: LEVELS.includes(level) ? level : 'both',
    base: BASES.includes(base) ? base : 'both' } };
}
function nextId() {
  const ids = new Set(current.map.pins.map(pin => pin.id));
  let n = current.map.pins.length + 1;
  while (ids.has('p' + n)) n++;
  return 'p' + n;
}
function addPin(lat, lon) {
  stopPlacing();
  if (!inChicago(lat, lon)) return setStatus('Pins must be in the Chicago area.');
  if (current.map.pins.length >= LIMITS.pins) return setStatus(`A map can have at most ${LIMITS.pins} pins.`);
  const pin = pinAt(lat, lon, { id: nextId() });
  setPins([...current.map.pins, pin]);
  editor.open(findPin(pin.id));
}

// "Add pin" waits for a tap on the map; the status bar offers the map centre for keyboard users.
let placing = false;
const placeHere = element('button', 'Place at map centre', { type: 'button', id: 'pin-place-centre' });
const stopButton = element('button', 'Cancel', { type: 'button', id: 'pin-place-cancel' });
placeHere.onclick = () => { const { lat, lng } = map.getCenter(); addPin(lat, lng); };
stopButton.onclick = () => stopPlacing();
function startPlacing() {
  placing = true; map.getContainer().classList.add('placing');
  document.getElementById('pin-add').setAttribute('aria-pressed', 'true');
  setStatus('Tap the map where the pin should go. ', placeHere, stopButton);
}
function stopPlacing() {
  if (!placing) return;
  placing = false; map.getContainer().classList.remove('placing');
  document.getElementById('pin-add').setAttribute('aria-pressed', 'false');
  setStatus('');
}
map.on('click', event => { if (placing) addPin(event.latlng.lat, event.latlng.lng); });
// Right-click, or a long press on touch screens, drops a pin directly.
map.on('contextmenu', event => addPin(event.latlng.lat, event.latlng.lng));
document.addEventListener('keydown', event => { if (event.key === 'Escape' && placing) stopPlacing(); });

// Leaflet 1.9 drops a setView made while a zoom animation is running: the
// animation's end restores its own target. Wait for it to finish first.
function whenSettled(work) { if (map._animatingZoom) map.once('zoomend', work); else work(); }
function recenter() { whenSettled(() => map.setView(LOOP_CENTER, DEFAULT_ZOOM, motion)); }

let applied = false, applying = false;
function apply(doc) {
  applied = true;
  current = type.normalize(doc);
  title.value = current.src;
  document.title = current.src ? `${current.src} — Pedway Tools` : 'Pedway Tools — Chicago Pedway maps';
  pins.render(current.map.pins);
  eventLayer.render(current.map.events ?? []);
  showMedia();
  data.show(current.map);
  if (postsReady) watchUnread();
  // Set written before setView so its synchronous moveend never wipes lastNavigationEvent
  // or schedules a redundant URL write; applying also protects against 1-pixel rounding.
  written = fingerprint(current);
  whenSettled(() => {
    const wasApplying = applying;
    applying = true;
    try { map.setView(current.map.view.c, current.map.view.z, { animate: false }); }
    finally { applying = wasApplying; }
  });
}

// Map moves and title edits update the URL (debounced by Fragment Kit).
function changed() {
  ++loadRevision;
  const doc = snapshot();
  document.title = doc.src ? `${doc.src} — Pedway Tools` : 'Pedway Tools — Chicago Pedway maps';
  libraryPanel?.changed();
  if (fingerprint(doc) === written) return;
  if (!applying) lastNavigationEvent = null;
  written = fingerprint(doc); current = doc;
  urlState.write(doc);
}
map.on('moveend', changed);
title.addEventListener('input', changed);

async function navigate(href = location.href) {
  const revision = ++loadRevision; urlState.cancel(); setStatus(''); libraryPanel?.cancelLoad();
  try {
    // A link that shares people and channels (C2) opens them over the map already here.
    const shared = parseShareFragment(new URL(href).hash);
    if (shared) {
      if (!channels) throw new Error('This copy of Pedway Tools contacts no other server, so it has no channels. Open the link on curtcox.github.io/pedway instead.');
      if (!applied) apply(blankMap());
      history.replaceState(null, '', urlState.build(snapshot()).href);
      lastNavigationEvent = location.href;
      if (shared.room) await openRoom(shared.room, { move: true });
      else if (shared.people.length === 1 && !shared.channels.length && !shared.title) personView.open(shared.people[0]);
      else if (shared.channels.length === 1 && !shared.people.length && !shared.title) await openChannel(shared.channels[0].channel, { move: true });
      else channelList.open(shared);
      return;
    }
    const intent = urlState.parse(href);
    let doc, published = null;
    if (intent.kind === 'source') doc = intent.doc;
    else if (intent.kind === 'example') {
      const example = examples.find(value => value.id === intent.id);
      if (!example) throw new Error(`There is no example map called “${intent.id}”.`);
      doc = example.document;
    } else if (intent.kind === 'cid') {
      if (SELF_CONTAINED) throw new Error('This copy of Pedway Tools contacts no other server, so it cannot open maps saved to HashBin. Open the link on curtcox.github.io/pedway instead.');
      setStatus('Loading saved map…');
      doc = await store.load(intent.cid);
    } else if (intent.kind === 'publish') {
      // HashBin answered by redirect, because the browser blocked its window.
      if (!publisher.popupEnabled) throw new Error('Saving to HashBin is not set up for Pedway Tools yet.');
      published = await publisher.callback(intent.hash);
      if (!published.snapshot) throw new Error(published.error);
      doc = published.snapshot;
    }
    else doc = blankMap();
    if (revision !== loadRevision) return;
    apply(doc); setStatus('');
    recordStep('opened a map', { from: intent.kind, pins: current.map.pins.length, media: current.map.media.length });
    // Links and CIDs are logged in the library's Recent list; examples and blank maps are not.
    const record = intent.kind === 'source' || intent.kind === 'cid';
    void libraryPanel?.opened(current, record ? { kind: intent.kind === 'cid' ? 'cid' : 'link', source: intent.cid } : { record: false });
    // Never ask for location on load: a map can only offer the button.
    if (current.map.gps && !gps.active) {
      const show = element('button', 'Show my location', { type: 'button', id: 'gps-offer' });
      show.onclick = () => gps.start();
      setStatus('This map suggests showing where you are. ', show);
    }
    // A community list (C2): the map suggests people to follow on its channels.
    const suggested = channels ? (current.map.follow ?? []).filter(handle => !getFollows().includes(handle)) : [];
    if (suggested.length && !published) {
      const follow = element('button', 'Follow them', { type: 'button', id: 'follow-offer' });
      follow.onclick = () => { setFollows([...getFollows(), ...suggested]); setStatus(`Following ${suggested.length === 1 ? '@' + suggested[0] : suggested.length + ' people'}. Their posts show in place channels.`); };
      const names = suggested.slice(0, 3).map(handle => '@' + handle).join(', ') + (suggested.length > 3 ? ` and ${suggested.length - 3} more` : '');
      setStatus(`This map suggests following ${names} on its place channels. `, follow);
    }
    if (published) {
      if (published.kind === 'map' && !published.error) {
        setStatus('Saved map to HashBin.');
        share.open({ cid: published.cid, message: 'Short link ready.' });
      } else {
        setStatus(published.error ?? 'Published to HashBin. Anyone with this map can now open the file.');
        const item = current.map.media.find(value => value.src?.cid && value.src.cid === published.cid);
        if (item && current.map.layers.media) media.open(item.id);
      }
    }
    if (intent.kind === 'example' || intent.kind === 'publish') history.replaceState(null, '', urlState.build(current).href);
    else if (href !== location.href) {
      const incoming = new URL(href), here = new URL(location.href);
      here.search = incoming.search; here.hash = incoming.hash;
      history.replaceState(null, '', here.href);
    }
  } catch (error) {
    // Keep the current map; never silently fall back to a default.
    if (revision === loadRevision) failed(error, 'Opening a map');
  } finally {
    // How many addresses this page has finished opening: tests wait for it after a hash-only navigation.
    // (Every open counts: applying a map moves it, which bumps loadRevision.)
    document.body.dataset.opens = String(Number(document.body.dataset.opens ?? 0) + 1);
  }
}

const share = createShare({ urlState, getSnapshot: snapshot, onQr: href => qr.open(href),
  onSaveHashbin: SELF_CONTAINED || !publisher.enabled ? null : (doc, options) => publishMapToHashbin(doc, options),
  showRetention: !publisher.popupEnabled,
  onPost: SELF_CONTAINED ? null : href => void sharePost.open({ share: { kind: 'map', id: newMediaId(), title: current.src, link: new URL(href).hash }, context: {} }) });
const qr = createQrDialog({ config, urlState,
  onLoad: outcome => outcome.kind === 'cid' ? navigate(new URL('#' + outcome.cid, location.href).href) : navigate(outcome.href) });

function navigateFromEvent(event) {
  // WebKit fires both popstate and hashchange for one fragment navigation, often ~50 ms apart.
  if (event.type === 'hashchange') {
    if (event.newURL !== location.href) return;
    if (lastPopstateHref === location.href) { lastPopstateHref = null; return; }
  } else if (event.type === 'popstate') {
    lastPopstateHref = location.href;
  }
  if (lastNavigationEvent === location.href) return;
  lastNavigationEvent = location.href;
  void navigate();
}
window.addEventListener('hashchange', navigateFromEvent);
window.addEventListener('popstate', navigateFromEvent);

// Opens a map from a file or the library as a new history entry, so Back returns to the previous map.
function openDoc(doc) {
  ++loadRevision; urlState.cancel(); stopPlacing();
  apply(doc);
  history.pushState(null, '', urlState.build(current).href);
  lastNavigationEvent = location.href;
  lastPopstateHref = null;
}

// Library: named maps with history, kept in this browser (IndexedDB).
try {
  const library = await openLibrary({ config, type, describe: doc => doc.src || `Untitled map with ${doc.map.pins.length} pin${doc.map.pins.length === 1 ? '' : 's'}` });
  libraryPanel = createLibraryPanel({ library, store, urlState, getSnapshot: snapshot, shell, container: shell.toolbar,
    onLoad: async doc => { openDoc(doc); setStatus(''); } });
  // Save and Library sit in the toolbar, and in More on phones so the toolbar keeps to one row.
  // Save as… is always in More.
  const { saveButton, saveAsButton, openButton, statusEl } = libraryPanel;
  saveButton.title = 'Save this map in this browser’s library';
  saveButton.classList.add('fk-mobile-extra'); openButton.classList.add('fk-mobile-extra');
  menuButton('Save', 'library-save-menu', () => saveButton.click()).classList.add('mobile-only');
  shell.drawer.body.append(saveAsButton);
  menuButton('Library', 'library-open-menu', () => openButton.click());
  saveAsButton.addEventListener('click', () => shell.drawer.dialog.close(), { capture: true });
  // The header shows this status on phones, where the status bar moves into More.
  statusEl.setAttribute('data-fk-primary-status', '');
  shell.status.prepend(statusEl);
} catch (error) {
  shell.draftStatus.textContent = 'Library unavailable: ' + error.message;
}

const files = createFileActions({ urlState, getSnapshot: snapshot, getPins: () => current.map.pins, getMedia: () => current.map.media, blankMap, setPins, setMedia, setStatus, onError: failed,
  getEvents: () => current.map.events ?? [], setEvents: list => setEvents(list),
  // A file is a new map: unbind it from any library entry unless it matches a saved one.
  openDoc: doc => { openDoc(doc); void libraryPanel?.opened(current, { record: false }); },
  dropTarget: map.getContainer(),
  onLibraryFile: () => {
    if (!libraryPanel) return setStatus('That is a library export, and the library is not available in this browser.');
    libraryPanel.openLibraryDialog(); libraryPanel.openImport();
  } });
menuButton('Open file…', 'file-open', () => files.pick());
menuButton('Export…', 'export-open', () => files.openExport());

const offline = startOffline({ shell, setStatus, menuButton });
const about = createAbout({ publishing: publisher.enabled, problemReports: Boolean(config.feedback?.problemReports) });
void Promise.all([data.loaded, fetchSnapshotIndex(DATA_BASE_URL)]).then(([, snapshots]) => {
  about.setData(data.snapshot, {
    requestedId: dataParam.id,
    snapshots,
    onSelectSnapshot: id => { location.href = snapshotLink(location.href, id); },
  });
  if (dataParam.id && data.snapshot && (!snapshots || dataParam.id !== snapshots.current)) {
    dataNotice = `Viewing historical data snapshot ${data.snapshot.id}.`;
    dataNoticeAction = () => latestDataButton();
    if (!dataProblem && status.hidden) setStatus('');
  }
  // Corner labels and the nearest corner need the intersections data.
  overlays.redraw('grid'); readout.update();
});
if (channelList) menuButton('Channels', 'channels-open', () => channelList.open());
if (scheduledPanel) menuButton('Scheduled', 'scheduled-open', () => void scheduledPanel.open());
menuButton('Moderation', 'moderation-open', () => moderationView.open());
menuButton('About', 'about-open', () => about.open());
await navigate();

// Channel posts this browser kept show at once; channels with posts in view are then asked
// for newer ones, after each move (once per channel per page), while the layer is on.
if (posts) {
  let refreshing = 0;
  const refresh = () => {
    clearTimeout(refreshing);
    refreshing = setTimeout(() => { if (current.map.layers.posts) void posts.refreshInView(); }, 1000);
  };
  // The profiles of the people followed say which channels they post to (C2).
  void posts.load().then(async () => {
    refresh();
    await profiles.readAll(getFollows());
    await posts.refreshFollowed();
    refresh();
    showUnread();
    postsReady = true;
    watchUnread();
    void checkReminders();
  });
  map.on('moveend', refresh);
  addEventListener('online', refresh);
}

// Exposed for browser tests and debugging.
globalThis.pedway = { services, map, shell, urlState, snapshot, examples, pins, events: eventLayer, media, posts, mediaPanel, diagram: diagramView, viewer, channels, profiles, personView, channelList, moderationView, mediaStore, mediaEditor, publisher, data, overlays, readout, gps, search, files, offline, get library() { return libraryPanel; } };
document.body.dataset.ready = 'true';
document.documentElement.dataset.ready = 'true';
