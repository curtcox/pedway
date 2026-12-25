// Where channels are and what they are called (docs/media-and-chat.md, C2): a place
// channel's name and centre come from the map's data, an area's from its geohash, and a
// topic has neither. Also what # and @ complete to while a post is written.
import { decodeGeohash } from './geo/geohash.js';
import { parseChannel, channelWord, channelLabel, slugify } from './channels.js';
import { HANDLE } from './identifiers.js';
import { nearbyPlaces } from './media-input.js';

/** A feature's centre as [lat, lon]: a point's own, or the middle of a shape's outer ring. */
export function featureCentre(feature) {
  const geometry = feature?.geometry;
  if (!geometry) return null;
  if (geometry.type === 'Point') return [geometry.coordinates[1], geometry.coordinates[0]];
  const ring = geometry.type === 'Polygon' ? geometry.coordinates[0] : geometry.type === 'MultiPolygon' ? geometry.coordinates[0]?.[0] : null;
  if (!ring?.length) return null;
  const points = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring;
  const sum = points.reduce(([lat, lon], [x, y]) => [lat + y, lon + x], [0, 0]);
  return [sum[0] / points.length, sum[1] / points.length];
}

/**
 * Where a channel is: { name, lat, lon } for a place (from feature(id), which resolves a
 * data feature or null), an area or a spot; null for a topic or a place the data lacks.
 */
export async function locateChannel(channel, feature) {
  const parsed = parseChannel(channel);
  if (parsed?.kind === 'area' || parsed?.kind === 'spot') { const { lat, lon } = decodeGeohash(parsed.key); return { name: null, lat, lon }; }
  if (parsed?.kind !== 'place') return null;
  const found = await feature(parsed.key);
  const centre = featureCentre(found);
  return centre ? { name: found.properties?.name ?? null, lat: centre[0], lon: centre[1] } : null;
}

/** The heading of a channel's dialog: its place's or spot's name where it has one, else what kind it is; a topic is '#lost-and-found'. */
export function channelTitle(channel, name = null) {
  const parsed = parseChannel(channel), label = channelLabel(channel);
  if (parsed?.kind === 'topic') return label;
  return name ?? label.replace(/^#/, '');
}

/**
 * What a '#' word being typed completes to: followed channels whose label matches, then
 * named places nearest [lat, lon] first, then the topic itself. names: channel → name.
 * Each is { text (what goes into the post), label (what the button says) }.
 */
export function channelSuggestions(query, { features = [], near = null, followed = [], names = new Map(), limit = 6 } = {}) {
  const word = slugify(query);
  const matches = label => !word || slugify(label).startsWith(word) || slugify(label).split('-').some(part => part.startsWith(word));
  const out = [], seen = new Set();
  const push = (channel, name, label) => {
    if (seen.has(channel) || out.length >= limit) return;
    seen.add(channel);
    out.push({ text: `#${channelWord(channel, name)}`, label });
  };
  for (const channel of followed.slice().reverse()) {
    const name = names.get(channel) ?? null, parsed = parseChannel(channel);
    if (parsed && matches(parsed.kind === 'topic' ? parsed.key : name ?? '')) push(channel, name, `${channelLabel(channel, name)} (you follow it)`);
  }
  if (near && word) {
    for (const place of nearbyPlaces(features, near[0], near[1], { within: 5000, limit: 2000 })) {
      if (matches(place.name)) push(`p-${place.id}`, place.name, `#${place.name} (${place.distance < 1000 ? `${place.distance} m` : `${(place.distance / 1000).toFixed(1)} km`})`);
    }
  }
  if (word && /[a-z]/.test(word)) push(`t-${word}`, null, `#${word} (topic)`);
  return out;
}

/** What an '@' word being typed completes to, from these handles (people followed, posters seen). */
export function personSuggestions(query, handles, limit = 6) {
  const word = String(query).toLowerCase();
  return [...new Set(handles)].filter(handle => HANDLE.test(handle) && handle.startsWith(word)).slice(0, limit).map(handle => ({ text: `@${handle}`, label: `@${handle}` }));
}
