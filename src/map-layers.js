// Every layer the map can show, in one list: where its features come from, which
// section of the Layers panel it sits in, which pane it draws in and when it shows.
// See docs/map-layers.md. Shared by the browser and the unit tests.
import { DATA_LAYERS, POI_CATEGORIES } from './data-layers.js';

// The Layers panel's sections, in order.
export const LAYER_GROUPS = Object.freeze([
  { key: 'base', title: 'Base map' },
  { key: 'transit', title: 'Pedway and transit' },
  { key: 'places', title: 'Places' },
  { key: 'map', title: 'On this map' },
  { key: 'coords', title: 'Coordinates' },
]);

// Panes fix the stacking order whichever layers are on. Leaflet's own panes are
// tilePane 200, overlayPane 400 (the data shapes), markerPane 600 and popupPane 700.
export const PANES = Object.freeze([
  // The self-hosted base map, above the raster tiles and below everything else.
  { name: 'base-land', zIndex: 210 },
  { name: 'base-green', zIndex: 220 },
  { name: 'base-water', zIndex: 230 },
  { name: 'base-streets', zIndex: 240 },
  { name: 'base-rail', zIndex: 250 },
  { name: 'base-buildings', zIndex: 260 },
  { name: 'base-labels', zIndex: 350 },
  { name: 'coords-lines', zIndex: 380 },
  { name: 'coords-labels', zIndex: 450 },
]);

// Places crowd the map when zoomed out, so they appear from this zoom in.
export const POI_MIN_ZOOM = 15;
const title = key => DATA_LAYERS.find(layer => layer.key === key).title;

// source.kind: 'snapshot' is a file in the data snapshot (source.file names its
// layer key; source.category picks one place category out of poi); 'document' is
// drawn from the map document itself (source.field), by its own module; 'channels' is
// drawn from SubEtha channel posts this browser holds.
// default: whether the layer is on in a new map. streetHides: the "Streets only"
// view hides it without switching it off.
export const MAP_LAYERS = Object.freeze([
  // The self-hosted base map of downtown (src/base-map.js). Its files load the first time they are shown.
  ...['green', 'water', 'streets', 'rail', 'buildings', 'labels'].map(key => ({ key, group: 'base', title: title(key),
    source: { kind: 'snapshot', file: key }, default: true, pane: `base-${key}` })),
  { key: 'pedway', group: 'transit', title: title('pedway'), source: { kind: 'snapshot', file: 'pedway' }, default: true, streetHides: true },
  { key: 'access', group: 'transit', title: title('access'), source: { kind: 'snapshot', file: 'access' }, default: true, streetHides: true },
  { key: 'cta', group: 'transit', title: title('cta'), source: { kind: 'snapshot', file: 'cta' }, default: true },
  { key: 'metra', group: 'transit', title: title('metra'), source: { kind: 'snapshot', file: 'metra' }, default: true },
  ...POI_CATEGORIES.map(category => ({ key: category.key, group: 'places', title: category.title, color: category.color,
    source: { kind: 'snapshot', file: 'poi', category: category.key }, default: category.key === 'restroom', minZoom: POI_MIN_ZOOM })),
  // Photos, sounds, videos and notes the map holds (src/media-layer.js, docs/media-and-chat.md).
  { key: 'media', group: 'map', title: 'Photos, sound, video and notes', source: { kind: 'document', field: 'media' }, default: true },
  // The map's events (src/events-layer.js, docs/services-plan.md E1).
  { key: 'events', group: 'map', title: 'Events', source: { kind: 'document', field: 'events' }, default: true },
  // Channel posts from the people this viewer follows (src/post-layer.js, docs/media-and-chat.md C3):
  // not part of the map, so a self-contained copy, which has no channels, leaves it out.
  { key: 'posts', group: 'map', title: 'Channel posts from people you follow', source: { kind: 'channels' }, default: true, channels: true },
  // How many posts in each channel this viewer has not read, at the channel's place (src/unread-layer.js, docs/services-plan.md U).
  { key: 'unread', group: 'map', title: 'Unread channel posts', source: { kind: 'channels' }, default: true, channels: true },
].map(Object.freeze));

// The order a map document writes its layers in. It is part of the text of every link and
// saved map, whose CID the library knows it by, so it never changes, however MAP_LAYERS is
// arranged. A new layer needs no entry: it is written after these.
const WRITTEN_ORDER = ['pedway', 'access', 'cta', 'metra', 'restroom', 'food', 'store', 'museum', 'park', 'media', 'events', 'posts', 'unread',
  'green', 'water', 'streets', 'rail', 'buildings', 'labels'];
const written = key => (WRITTEN_ORDER.indexOf(key) + 1) || WRITTEN_ORDER.length + 1;
/** The layer keys a map document holds, with each one's default. */
export const LAYER_DEFAULTS = Object.freeze(Object.fromEntries(MAP_LAYERS.map(layer => [layer.key, layer.default])
  .sort(([a], [b]) => written(a) - written(b))));

// Where the base map comes from: the self-hosted downtown map with OpenStreetMap's
// tiles around it, either one alone, or none (only the data shapes).
export const BASE_MODES = Object.freeze([
  { key: 'both', title: 'Downtown map, OpenStreetMap beyond' },
  { key: 'local', title: 'Downtown map only (no outside servers)' },
  { key: 'osm', title: 'OpenStreetMap tiles' },
  { key: 'none', title: 'None' },
]);

// Coordinate overlays: drawn from code alone (src/overlays/), kept in the document's
// overlays field rather than layers. All are off in a new map.
export const OVERLAYS = Object.freeze([
  { key: 'latlon', title: 'Latitude and longitude', color: '#b91c1c' },
  { key: 'geohash', title: 'Geohash', color: '#0f766e' },
  { key: 'usng', title: 'USNG', color: '#1d4ed8' },
  { key: 'grid', title: 'Address grid and corners', color: '#92400e' },
].map(Object.freeze));
export const OVERLAY_DEFAULTS = Object.freeze(Object.fromEntries(OVERLAYS.map(overlay => [overlay.key, false])));
