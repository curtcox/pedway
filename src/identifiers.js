// The grammar of every identifier Pedway reads from a link, a file or another server: the
// one place these patterns are written. Import them; never copy them (AGENTS.md).
// It imports nothing, so the document, the channels and the scripts can all use it.

// Building blocks, for patterns that hold one of these inside something longer.
const HANDLE_TEXT = '[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?';
const OSM_TEXT = '[nwr][1-9][0-9]{0,12}';
const GEOHASH_CHAR = '[0-9b-hjkmnp-z]';   // base 32 without a, i, l and o
const AREA_TEXT = `g-${GEOHASH_CHAR}{7}`, SPOT_TEXT = `s-${GEOHASH_CHAR}{9}`;
const exactly = source => new RegExp(`^(?:${source})$`);

/** Pedway's topics on SubEtha are named pedway_<channel>. */
export const NAMESPACE = 'pedway';
export const TOPIC_PREFIX = `${NAMESPACE}_`;
/** SubEtha's topic names are at most this long (its spec/schema/message.schema.json). */
const TOPIC_NAME_MAX = 64;
/** The longest topic slug that still fits, after 'pedway_t-'. */
export const SLUG_MAX = TOPIC_NAME_MAX - TOPIC_PREFIX.length - 2;
// What slugify() in channels.js makes: lower-case words joined by single hyphens.
const SLUG_TEXT = `(?=[a-z0-9-]{1,${SLUG_MAX}}$)[a-z0-9]+(?:-[a-z0-9]+)*`;

/** A SubEtha handle: 'alice'. */
export const HANDLE = exactly(HANDLE_TEXT);
/** A SubEtha message id (a ULID). */
export const MESSAGE_ID = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
/** An OpenStreetMap node, way or relation, as the data snapshot writes it: w114824291 is Macy's. */
export const OSM_ID = exactly(OSM_TEXT);
/** A geohash of any precision, one precise enough to place something (about 5 km), and those of an area and a spot. */
export const GEOHASH = exactly(`${GEOHASH_CHAR}{1,12}`);
export const PLACED_GEOHASH = exactly(`${GEOHASH_CHAR}{5,12}`);
export const AREA_GEOHASH = exactly(`${GEOHASH_CHAR}{7}`);
export const SPOT_GEOHASH = exactly(`${GEOHASH_CHAR}{9}`);
/** The id of a pin or event in a map, and of a media item or share. */
export const MAP_ID_MAX = 16, ITEM_ID_MAX = 32;
export const MAP_ID = exactly(`[A-Za-z0-9_-]{1,${MAP_ID_MAX}}`);
export const ITEM_ID = exactly(`[A-Za-z0-9_-]{1,${ITEM_ID_MAX}}`);

// Channels: p- a place, g- an area, s- a spot, t- a topic, and 'shared' (channels.js says what each is).
const LOCATED_TEXT = `p-${OSM_TEXT}|${AREA_TEXT}|${SPOT_TEXT}`;
const CHANNEL_TEXT = `${LOCATED_TEXT}|t-${SLUG_TEXT}`;
/** Topics that are not about a place or subject: what is shared with followers, a profile, and reminders. */
export const SHARED = 'shared', PROFILE = 'profile', REMINDERS = 'reminders';
/** A channel with a location, which a pin or event can name. */
export const LOCATED_CHANNEL = exactly(LOCATED_TEXT);
export const SPOT_CHANNEL = exactly(SPOT_TEXT);
/** Any channel a viewer can follow or read. */
export const CHANNEL = exactly(`${SHARED}|${CHANNEL_TEXT}`);
/** Any SubEtha topic, as [, handle, name]. */
export const TOPIC = new RegExp(`^@(${HANDLE_TEXT})/([A-Za-z0-9_-]{1,${TOPIC_NAME_MAX}})$`);
/** A Pedway topic that can be a hosted room, and one a post can come from. */
export const ROOM_TOPIC = exactly(`@${HANDLE_TEXT}/${TOPIC_PREFIX}(?:${CHANNEL_TEXT})`);
export const POST_TOPIC = exactly(`@${HANDLE_TEXT}/${TOPIC_PREFIX}(?:${SHARED}|${CHANNEL_TEXT})`);

// Inside running text (channels.js, parseMentions): people type capitals, so these take either case.
export const HANDLE_IN_TEXT = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?';
export const WORD_IN_TEXT = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?';
/** What follows '~' in #macys~w114824291 or #area~g-dp3wmbx. */
export const PLACE_REF = `(?:${AREA_TEXT}|${SPOT_TEXT}|${OSM_TEXT})`;
