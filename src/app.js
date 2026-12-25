import { createShell, createQrDialog, HashBinStore, element, download, openLibrary, createLibraryPanel, recordStep, showFailure } from './kit.js';
import { config, type, urlState } from './state.js';
import { CHICAGO_BOUNDS, MIN_ZOOM, MAX_ZOOM, TILE_URL, TILE_ATTRIBUTION, LOOP_CENTER, DEFAULT_ZOOM } from './map-defaults.js';
import { examples } from './examples.js';
import { createPinLayer } from './pins.js';
import { createMediaLayer, autoLoadControl } from './media-layer.js';
import { createMediaEditor } from './media-editor.js';
import { createMediaPanel } from './media-panel.js';
import { createMediaViewer } from './media-viewer.js';
import { createChannelView } from './channel-view.js';
import { setupView } from './channel-room.js';
import { createChannelOpener } from './channel-opener.js';
import { follow } from './channel-people.js';
import { openServices } from './services.js';
import { placeChannel, areaChannel, spotChannel, channelOf, parseChannel, parseShareFragment, channelLabel, parseTopic } from './channels.js';
import { HANDLE, SHARED } from './identifiers.js';
import { createProfiles } from './profiles.js';
import { createPersonView } from './person-view.js';
import { createChannelList } from './channel-list.js';
import { createModerationView } from './moderation-view.js';
import { postArchive } from './archive.js';
import { setMentionHandlers } from './mentions.js';
import { channelSuggestions, personSuggestions } from './channel-places.js';
import { openChannelStore } from './channel-store.js';
import { createPostLayer } from './post-layer.js';
import { createUnreadLayer, createUnreadCount } from './unread-layer.js';
import { createSharedPins, sharedPinsToShow } from './shared-pins.js';
import { createSharePost } from './share-post.js';
import { createEventLayer } from './events-layer.js';
import { createEventEditor } from './event-editor.js';
import { SHARE_NOTE } from './shares.js';
import { createSchedule } from './schedule.js';
import { reminderFor } from './reminders.js';
import { unreadCounts, watchedChannels, totalUnread } from './unread.js';
import { filterMedia, isFiltering, matches } from './media-filter.js';
import { openMediaStore } from './media-store.js';
import { createMediaPublisher, fetchMediaFile, autoLoadable, formatRetention } from './hashbin-media.js';
import { newMediaId } from './media.js';
import { fromChicagoWall, toChicagoWall } from './chicago-time.js';
import { counted, usd } from './text.js';
import { createPinEditor } from './pin-editor.js';
import { createShare } from './share.js';
import { pinAt, pinLocation, mediaLocation, inChicago, limitMessage, LAYERS, OVERLAYS, LEVELS, BASES } from './doc.js';
import { encodeGeohash } from './geo/geohash.js';
import { createDataLayers, createPanes } from './layers.js';
import { parseDataParam, fetchSnapshotIndex, snapshotLink } from './data-snapshot.js';
import { accessDisplayName } from './access-enrichment.js';
import { createDiagramView } from './diagram-view.js';
import { routeLatLngs, formatDistance } from './routing.js';
import { tileInsideBox } from './base-map.js';
import { CAPABILITIES, ifCan } from './deployment.js';
import { createOverlays } from './overlays/overlays.js';
import { createReadout } from './overlays/readout.js';
import { createCorners, drawCornerLabels } from './overlays/corners.js';
import { createGps } from './gps.js';
import { createSearch } from './search.js';
import { searchPlaces } from './search-places.js';
import { locationView } from './location-view.js';
import { externalLinks } from './external.js';
import { getLayerDefaults, setLayerDefaults, getFormat, getAutoLoad, getFollows, setFollows, getChannels, getHandle, getMutes, getHidden, setHidden, getHiddenItems, setHiddenItems, getHiddenKinds, getOnlyFollowing, setOnlyFollowing, getPublisher, setProfileArchive, getLastRead, markRead, getSpotNames, setSpotName } from './viewer-settings.js';
import { mergeMedia } from './files.js';
import { nextId, isFull, withAdded, savedPostsText, channelsNamed, spotNameIn } from './map-items.js';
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
const search = createSearch(L, map, { places: () => searchPlaces(current.map.pins, key => data.features.get(key)), onPick: place => showSearchHit(place), addressLookup: CAPABILITIES.addressLookup,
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
const tiles = ifCan('tiles', () => new MaskedTiles(TILE_URL, { maxZoom: MAX_ZOOM, attribution: TILE_ATTRIBUTION, crossOrigin: true }));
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
  ...ifCan('channels', () => ({
    // A pin's channel opens; a pin without one gets a spot channel, kept in the map (C8).
    onChannel: id => {
      const pin = findPin(id);
      if (!pin) return;
      const channel = pin.ch ?? newSpotChannel(pin, ch => setPins(current.map.pins.map(p => p.id === id ? { ...p, ch } : p)));
      if (pin.label && parseChannel(channel)?.kind === 'spot') nameSpot(channel, pin.label);
      pins.close();
      void openChannel(channel);
    },
    onRemind: id => {
      const pin = findPin(id);
      if (!pin) return;
      pins.close();
      remindAbout?.({ text: pin.label || 'Pin', at: pin.at });
    },
    onShare: id => {
      const pin = findPin(id);
      if (!pin) return;
      pins.close();
      shareItem('pin', pin);
    },
  })),
});
createPanes(map);
const latlonFormat = () => getFormat() === 'dms' ? 'dms' : 'decimal';
// Street corners from the intersections data, once it has loaded (data is created below).
const corners = createCorners(() => data.corners());
const overlays = createOverlays(L, map, { latlonFormat, extras: { grid: group => drawCornerLabels(L, map, group, () => data.corners()) } });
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
  panelExtras: ifCan('hashbin', () => ({ media: autoLoadControl() })) ?? {},
  ...ifCan('channels', () => ({
    onChannel: place => { map.closePopup(); channels.open({ ...place, channel: placeChannel(place.place) }); },
    onRemind: place => { map.closePopup(); remindAbout?.({ text: place.title, at: encodeGeohash(place.lat, place.lon, 9) }); },
  })),
  onDiagram: () => diagramView.open(),
  canRemind });
const mapCentre = () => { const { lat, lng } = map.getCenter(); return [lat, lng]; };
// Files added here are kept in this browser. It opens in the background, so the map
// never waits for it; it resolves null where it cannot open.
const mediaStore = openMediaStore().catch(() => null);
const store = new HashBinStore({ config, type });
// SubEtha, cronly and HashBin through Fragment Kit's services (docs/services-plan.md, D).
// Creating them contacts nothing; devicebasedauth.org loads only when the person connects.
const services = await ifCan('services', () => openServices({ config, type }).catch(() => null));
const confirmHashbin = async (cost, info) => globalThis.confirm(
  `Publishing to HashBin (${formatRetention(info?.retentionMonths)}) costs ${usd(cost)}. Go ahead?`
);
// Publishing uses HashBin's window when a client ID is set (up to 5 MiB), or DBA HashBin (up to 1 MiB).
const publisher = createMediaPublisher({ hashbin: store, store: mediaStore, enabled: Boolean(config.hashbinClientId) && CAPABILITIES.hashbin, services, confirm: confirmHashbin });
// Channel posts and the HashBin files the viewer opened, kept for reading offline (C4).
const channelStore = Promise.resolve(ifCan('channels', () => openChannelStore().catch(() => null)));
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
  fetchFile: ifCan('hashbin', () => fetchKeptFile), autoLoad: item => autoLoadable(item) ? getAutoLoad() : 'never',
  asked: { answer: null },   // Ask each time's answer, for as long as this page is open
  publisher, onPublish: (item, blob, options) => publisher.publish(item, blob, snapshot(), options),
};
const mediaPlaceName = async id => {
  const feature = await data.feature(id).catch(() => null);
  if (!feature?.properties) return null;
  return feature.properties.name ?? (feature.properties.building ? accessDisplayName(feature.properties) : null);
};
const canFollowHandle = handle => CAPABILITIES.channels && handle !== getHandle() && !getFollows().includes(handle);
function followHandle(handle) {
  if (!HANDLE.test(handle) || getFollows().includes(handle)) return;
  follow(handle);
  channelSettings();
  setStatus(`Following @${handle}. Their posts show in channels and on the map.`);
}
const media = createMediaLayer(L, map, data.groups.get('media'), {
  placeName: mediaPlaceName, files: mediaFiles,
  onRemove: id => { map.closePopup(); setMedia(current.map.media.filter(item => item.id !== id)); },
  onHide: id => { map.closePopup(); setHiddenItems([...getHiddenItems(), id]); showMedia(); setStatus('Hidden on this device. See More → Moderation to show it again.'); },
  ...ifCan('channels', () => ({ onFollow: followHandle, onRemind: item => void remindItem(item),
    onPostChannel: item => void sharePost.open({ media: item, context: { media: item } }) })),
  canFollow: canFollowHandle, canRemind,
  onView: id => viewer.open(viewable(), id),
});
const mediaPanel = createMediaPanel(L, map, { container: document.getElementById('app'),
  placeName: mediaPlaceName,
  mapCentre,
  onFilter: filter => setFilter(filter),
  ...ifCan('channels', () => ({ onOnlyFollowing: on => { setOnlyFollowing(on); showMedia(); }, onSavePosts: list => saveFilteredPosts(list) })),
  onOpen: () => diagramView?.close(),
  onPick: id => showMediaOnMap(id) });
function showDiagramPlace(place) {
  goTo([place.lat, place.lon], { animate: false, then: () => {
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
  } });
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
const filterContext = () => ({ inView: null, onlyFollowing: CAPABILITIES.channels && getOnlyFollowing(), follows: getFollows(), handle: getHandle() });
// The viewer steps through the items the map shows, channel posts with them, in the filter's order (oldest first).
const viewable = () => filterMedia([...visibleMapMedia(), ...(posts?.items() ?? [])], current.map.filter ?? {}, filterContext());
const isPost = id => Boolean(posts?.post(id));
const moderationView = createModerationView({ channels: CAPABILITIES.channels, onChange: () => { posts?.refilter(); channels?.refresh(); showMedia(); showUnread(); showSharedPins(); } });
// Place channels on SubEtha (C): reading needs nothing; posting goes through devicebasedauth.org's frame.
// The row of actions says when posts wait to be sent (C4): the kit keeps its status under More.
const outboxStatus = element('span', '', { id: 'outbox-status', hidden: '' });
actionBar.append(outboxStatus);
function showOutbox({ waiting, failed }) {
  outboxStatus.hidden = !waiting && !failed;
  const send = element('button', waiting ? 'Send now' : 'Show', { type: 'button', id: 'outbox-send' });
  send.onclick = () => channels.sendWaiting();
  const parts = [waiting && `${counted(waiting, 'post')} waiting to send`, failed && `${failed} not sent`].filter(Boolean);
  outboxStatus.replaceChildren(`${parts.join(', ')} `, send);
}
// Profiles (C2): what the people this viewer follows post to and follow.
const profiles = ifCan('channels', () => createProfiles({ store: channelStore }));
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
  if (from !== 'channel') sendProfile();
}
const channels = ifCan('channels', () => createChannelView({ services, store: channelStore, onOutbox: showOutbox, files: mediaFiles,
  // Puts the people this viewer follows into the map, for whoever opens its link.
  onSuggest: handles => { edit({ follow: handles }); changed(); },
  onSave: item => addToMap('media', item),
  onKept: envelopes => posts.add(envelopes), onSettings: () => channelSettings({ from: 'channel' }),
  onOpenMap: link => openSharedMap(link), onAddPin: pin => addToMap('pins', pin), onAddEvent: event => addToMap('events', event),
  onPostLater: services ? post => schedule.postLater(post) : null,
  onModeration: () => moderationView.open(),
  onOpenRoom: topic => void openRoom(topic),
  onRead: (channel, id) => { if ((getLastRead()[channel] ?? '') < id) { markRead(channel, id); showUnread(); } },
  onProfile: value => channelList?.profileStatus(value), onSentProfile: (handle, envelope) => profiles.sent(handle, envelope),
  complete: async (kind, query, place) => {
    if (kind === 'person') return personSuggestions(query, [...getFollows(), ...(posts?.items() ?? []).map(item => item.by?.handle).filter(Boolean)]);
    const followed = getChannels();
    const names = new Map(await Promise.all(followed.map(async channel => [channel, await channelName(channel)])));
    return channelSuggestions(query, { features: await data.places(), near: place?.lat != null ? [place.lat, place.lon] : mapCentre(), followed, names });
  } }));
// Where a channel is and what it is called, from the map's data.
// A spot has no name in the data: this map's pin or event, this viewer's own name for it, or a followed profile's.
function spotName(channel) {
  return spotNameIn(current.map, channel) ?? getSpotNames()[channel] ?? profiles?.spotName(channel, getFollows()) ?? null;
}
/** Sends this viewer's profile again if its channels or spot names changed. From a click, so it can connect. */
function sendProfile() { void channels?.publishProfile({ click: Boolean(getHandle()) }).catch(() => {}); }
/** A new spot channel where a pin or event is; keep(channel) writes it into the map. */
function newSpotChannel(item, keep) {
  const channel = spotChannel(encodeGeohash(...pinLocation(item), 9));
  keep(channel);
  return channel;
}
/** The name others see for a spot channel goes out in this viewer's profile (C8). */
function nameSpot(channel, name) { if (setSpotName(channel, name)) sendProfile(); }
/** Offers to post a pin or event. The map's link goes along only when the note is cut, so the rest can be read there. */
function shareItem(kind, { id: _, ...item }) {
  const link = [...item.md].length > SHARE_NOTE ? { link: mapFragment() } : {};
  void sharePost.open({ share: { kind, id: newMediaId(), [kind]: item, ...link }, context: { pin: item } });
}
function closePanels() { personView?.close(); channelList?.close(); map.closePopup(); }
const { openChannel, openRoom, locate, channelName } = createChannelOpener({ channels, data, spotName, centre: mapCentre,
  goTo: at => goTo(at, { animate: false }), onOpening: closePanels });
/** Opens a HashBin archive map (C7) as a new history entry. */
function openArchiveCid(cid) { openSharedMap(`#${cid}`); }
/** Builds this viewer's post archive (C7): downloads a map file or publishes to HashBin and updates their profile. */
async function archiveMyPosts({ publish }) {
  const handle = getHandle();
  if (!handle) throw new Error('Connect in a channel first so Pedway knows your SubEtha handle.');
  const kept = [...(posts?.envelopes() ?? []), ...(await (await channelStore)?.allPosts().catch(() => []) ?? [])];
  const { doc, fileName, saved, left } = postArchive({ envelopes: kept, handle, name: getPublisher() });
  const serialized = urlState.documents.serialize(doc);
  if (!publish) {
    download(new Blob([serialized], { type: 'application/json' }), fileName);
    return `Downloaded ${saved} as a map file.${left}`;
  }
  const result = await publisher.publishRaw(serialized, { contentType: 'application/json', fileName, snapshot: snapshot() });
  if (result.redirected) return 'Opening HashBin to publish your archive…';
  setProfileArchive(result.cid);
  await channels.publishProfile({ click: true, force: true });
  return `Archived ${saved} to HashBin and updated your profile.${left}`;
}
const personView = ifCan('channels', () => createPersonView({ profiles, onSettings: () => channelSettings(), onOpenArchive: openArchiveCid }));
const channelList = ifCan('channels', () => createChannelList({
  onOpen: channel => openChannel(channel),
  onOpenRoom: topic => openRoom(topic),
  onOpenArea: () => { const [lat, lon] = mapCentre(); void openChannel(areaChannel(encodeGeohash(lat, lon, 7))); },
  nameOf: channelName, unreadOf: channel => unread.get(channel) ?? 0,
  onShared: () => openChannel(SHARED),
  onArchive: archiveMyPosts, canArchivePublish: () => publisher.enabled, onOpenArchive: openArchiveCid,
  publish: () => channels.publishProfile({ click: true, force: true }), setupView, onSettings: () => channelSettings(),
}));
// @people and #channels in any text open here; elsewhere they are ordinary links.
ifCan('channels', () => setMentionHandlers({ person: handle => { channelList.close(); personView.open(handle); }, channel: channel => void openChannel(channel), name: channelName }));
/** Adds something posted or shared to this map; false when the map has it already or is full, which is said. */
function addToMap(key, item) {
  const { list, full } = withAdded(current.map, key, item);
  if (full) setStatus(limitMessage(key));
  if (list) ({ pins: setPins, events: setEvents, media: setMedia })[key](list);
  return Boolean(list);
}
/** Saves a filtered set of channel posts into the map as media items (C7). */
function saveFilteredPosts(list) {
  const raw = list.map(entry => posts?.post(entry.id)?.item ?? entry);
  const merged = mergeMedia(current.map.media, raw);
  if (merged.added) setMedia(merged.media);
  return savedPostsText({ total: raw.length, ...merged });
}
// Channel posts from the people this viewer follows, on the map beside its own media (C3).
const posts = ifCan('channels', () => createPostLayer(L, map, data.groups.get('posts'), {
  store: channelStore, placeName: mediaPlaceName, files: mediaFiles, onSave: item => addToMap('media', item), profiles, locate,
  onView: id => viewer.open(viewable(), id), onChannel: place => channels.open(place), onChange: () => { showMedia(); showUnread(); showSharedPins(); },
  onRemind: item => void remindItem(item), canRemind }));
// Pins shared with followers or in channels (SH), beside channel posts and switched with them.
const sharedPins = ifCan('channels', () => createSharedPins(L, map, data.groups.get('posts'), {
  onAdd: pin => addToMap('pins', pin), onOpenMap: link => openSharedMap(link),
  onHide: id => { setHidden([...getHidden(), id]); showSharedPins(); showUnread(); } }));
function showSharedPins() {
  sharedPins?.render(sharedPinsToShow(posts.envelopes(), { follows: getFollows(), mutes: getMutes(), hidden: getHidden(), handle: getHandle() }));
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
const schedule = services ? createSchedule({ services, storagePrefix: config.storagePrefix, say: setStatus,
  onShow: ({ link, at }) => { if (link) openSharedMap(link); else if (at) goTo(pinLocation({ at })); } }) : null;
remindAbout = schedule?.remind ?? null;
/** Remind me on a media item or post. */
async function remindItem(item) {
  remindAbout?.({ ...reminderFor(item), place: item.place ? await mediaPlaceName(item.place) : null });
}

/** Publishes a map document to HashBin (DBA up to 1 MiB, or popup window with client ID). */
async function publishMapToHashbin(doc = snapshot(), options = {}) {
  const serialized = urlState.documents.serialize(doc);
  const result = await publisher.publishRaw(serialized, { kind: 'map', contentType: 'application/json', fileName: 'pedway-map.json', snapshot: doc, ...options });
  if (result.redirected) return { redirected: true };
  return { ...result, href: new URL('#' + result.cid, urlState.build(doc).href).href };
}
// Where a map, pin or media item can be posted: its own channel and area, then the channels followed.
const sharePost = ifCan('channels', () => createSharePost({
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
}));
// Unread posts in channels (U): a count at each channel's place, on the Channels button and on
// the app's icon. Read means shown in the channel's dialog (src/channel-view.js onRead).
const unreadLayer = ifCan('channels', () => createUnreadLayer(L, map, data.groups.get('unread'), { locate, nameOf: channelName, onOpen: channel => void openChannel(channel) }));
const unreadCount = createUnreadCount();
function showUnread() {
  if (!posts) return;
  unread = unreadCounts(posts.envelopes(), { lastRead: getLastRead(), follows: getFollows(), mutes: getMutes(), hidden: getHidden(), hiddenKinds: getHiddenKinds(), handle: getHandle() });
  void unreadLayer.render(unread);
  unreadCount.show(totalUnread(unread), document.getElementById('channels-open'));
}
// Which channels to keep live: those this map's pins and events name, those followed, then those with kept posts.
function watchUnread() {
  if (!posts) return;
  const kept = posts.envelopes().slice().sort((a, b) => (a.id < b.id ? 1 : -1)).map(envelope => parseTopic(envelope.topic)?.channel).filter(Boolean);
  void posts.watch([...watchedChannels({ named: channelsNamed(current.map), followed: getChannels(), kept }), SHARED]);
}
const viewer = createMediaViewer({ placeName: mediaPlaceName, files: mediaFiles, isPost, onShowOnMap: id => showMediaOnMap(id),
  onFollow: ifCan('channels', () => followHandle), canFollow: canFollowHandle });
function showMediaOnMap(id) {
  const key = isPost(id) ? 'posts' : 'media', layer = key === 'posts' ? posts : media;
  showLayer(key);
  goTo(layer.location(id), { ...motion, then: () => layer.open(id) });
}
const gps = createGps(L, map, { setStatus: (...args) => setStatus(...args), onDropPin: (lat, lon) => { gps.stop(); addPin(lat, lon); },
  accessPoints: () => data.entrances() });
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
  mapCentre,
  gpsFix: () => gps.fix, places: () => data.places(), store: mediaStore, canPublish: publisher.enabled,
  existingIds: () => new Set(current.map.media.map(item => item.id)),
  onAdd: item => {
    if (!hasRoom('media')) return;
    // A new item the filter would hide clears the filter, so it shows where it was put.
    const { filter = {} } = current.map;
    if (isFiltering(filter) && !matches(item, filter, { inView: null })) {
      current = type.normalize({ ...current, map: without(current.map, 'filter') });
      setStatus('The media filters were cleared to show what you added.');
    }
    setMedia([...current.map.media, item]);
    // Show the new item where it is, and the layer if it was off.
    showLayer('media');
    goTo(media.location(item.id), { animate: false, then: () => media.open(item.id) });
  },
});
// Events (E1): on the map in their own layer, edited in their own dialog.
const findEvent = id => (current.map.events ?? []).find(event => event.id === id);
function setEvents(list) {
  edit({ events: list });
  eventLayer.render(current.map.events ?? []);
  if (postsReady) watchUnread();
  changed();
}
const eventLayer = createEventLayer(L, map, data.groups.get('events'), {
  placeName: id => mediaPlaceName(id), link: () => urlState.build(snapshot()).href,
  onEdit: id => { const event = findEvent(id); if (event) eventEditor.open(event); },
  onMove: (id, lat, lon) => setEvents(current.map.events.map(event => event.id === id ? { ...event, at: encodeGeohash(lat, lon, 9) } : event)),
  canRemind,
  ...ifCan('channels', () => ({
    onChannel: id => {
      const event = findEvent(id);
      if (!event) return;
      let channel = event.ch ?? (event.place ? placeChannel(event.place) : null);
      if (!channel) {
        channel = newSpotChannel(event, ch => setEvents(current.map.events.map(value => value.id === id ? { ...value, ch } : value)));
        nameSpot(channel, event.title);
      }
      void openChannel(channel);
    },
    onRemind: async id => {
      const event = findEvent(id);
      if (!event) return;
      const link = mapFragment();
      remindAbout?.({ text: event.title, due: Date.parse(event.start), at: event.at, place: event.place ? await mediaPlaceName(event.place) : null,
        ...(link.length <= 2000 ? { link } : {}) });
    },
    onShare: id => { const event = findEvent(id); if (event) shareItem('event', event); },
  })),
});
const eventEditor = createEventEditor({
  onSave: event => {
    const list = current.map.events ?? [];
    setEvents(list.some(value => value.id === event.id) ? list.map(value => value.id === event.id ? event : value) : [...list, event]);
    showLayer('events');
    whenSettled(() => eventLayer.open(event.id));
  },
  onDelete: id => setEvents((current.map.events ?? []).filter(event => event.id !== id)),
});
/** A new event at the map's centre, starting at the next whole hour. */
function addEvent() {
  if (!hasRoom('events')) return;
  const [lat, lon] = mapCentre();
  const start = fromChicagoWall(toChicagoWall(Math.ceil(Date.now() / 3600e3) * 3600e3));
  eventEditor.open({ id: nextId(current.map, 'events'), title: '', start, at: encodeGeohash(lat, lon, 9), md: '' }, { isNew: true });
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

/** Changes fields of the map, checked like any document. The caller redraws, then calls changed(). */
function edit(fields) { current = type.normalize({ ...current, src: title.value, map: { ...current.map, ...fields } }); }
/** Whether the map has room for one more of 'pins', 'media' or 'events'; says so when it has none. */
function hasRoom(key) {
  if (!isFull(current.map, key)) return true;
  setStatus(limitMessage(key));
  return false;
}
/** Turns a layer on, for something just put in it. */
function showLayer(key) { if (!current.map.layers[key]) setLayers({ ...current.map.layers, [key]: true }, current.map.level); }

// Pins: every change replaces the list, redraws, and writes the URL.
const findPin = id => current.map.pins.find(pin => pin.id === id);
function setPins(list) {
  recordStep('changed the pins', { pins: list.length });
  edit({ pins: list });
  pins.render(current.map.pins);
  if (postsReady) watchUnread();
  changed();
}
function setMedia(list) {
  edit({ media: list });
  showMedia();
  changed();
}
// The filter (M5) decides which markers show; the panel lists those in its scope.
function setFilter(filter) {
  edit({ filter });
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
  edit({ layers, level, gps: offer, overlays: on, base });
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
function addPin(lat, lon) {
  stopPlacing();
  if (!inChicago(lat, lon)) return setStatus('Pins must be in the Chicago area.');
  if (!hasRoom('pins')) return;
  const pin = pinAt(lat, lon, { id: nextId(current.map, 'pins') });
  setPins([...current.map.pins, pin]);
  editor.open(findPin(pin.id));
}

// "Add pin" waits for a tap on the map; the status bar offers the map centre for keyboard users.
let placing = false;
const placeHere = element('button', 'Place at map centre', { type: 'button', id: 'pin-place-centre' });
const stopButton = element('button', 'Cancel', { type: 'button', id: 'pin-place-cancel' });
placeHere.onclick = () => addPin(...mapCentre());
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
/** Centres the map on a place, zoomed in to at least street level, then runs then(). */
function goTo(at, { then = null, ...options } = motion) {
  whenSettled(() => { map.setView(at, Math.max(map.getZoom(), 17), options); then?.(); });
}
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
      if (!CAPABILITIES.hashbin) throw new Error('This copy of Pedway Tools contacts no other server, so it cannot open maps saved to HashBin. Open the link on curtcox.github.io/pedway instead.');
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
  onSaveHashbin: publisher.enabled ? (doc, options) => publishMapToHashbin(doc, options) : null,
  showRetention: !publisher.popupEnabled,
  onPost: ifCan('channels', () => href => void sharePost.open({ share: { kind: 'map', id: newMediaId(), title: current.src, link: new URL(href).hash }, context: {} })) });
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
  const library = await openLibrary({ config, type, describe: doc => doc.src || `Untitled map with ${counted(doc.map.pins.length, 'pin')}` });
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
if (schedule) menuButton('Scheduled', 'scheduled-open', () => void schedule.open());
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
    void schedule?.check();
  });
  map.on('moveend', refresh);
  addEventListener('online', refresh);
}

// Exposed for browser tests and debugging.
globalThis.pedway = { services, map, shell, urlState, snapshot, examples, pins, events: eventLayer, media, posts, mediaPanel, diagram: diagramView, viewer, channels, profiles, personView, channelList, moderationView, mediaStore, mediaEditor, publisher, data, overlays, readout, gps, search, files, offline, get library() { return libraryPanel; } };
document.body.dataset.ready = 'true';
document.documentElement.dataset.ready = 'true';
