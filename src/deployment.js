// How this copy of the site was built. `node scripts/stage.mjs --self-contained`
// rewrites this file in the staged copy, so that copy never contacts another
// server: no map tiles, no address lookup, no HashBin (docs/map-layers.md, "Self-contained build").
export const SELF_CONTAINED = false;

/** What a copy of the site can do. Everything a self-contained copy lacks is here, and nowhere else. */
export const capabilitiesOf = selfContained => Object.freeze({
  tiles: !selfContained,           // OpenStreetMap's map tiles
  addressLookup: !selfContained,   // addresses the app cannot work out itself
  hashbin: !selfContained,         // opening, showing and publishing HashBin files
  services: !selfContained,        // SubEtha, cronly and HashBin accounts, through devicebasedauth.org
  channels: !selfContained,        // channels, sharing, unread posts and reminders
  problemReports: !selfContained,  // "Report a problem", where the site's owner set it up
});
export const CAPABILITIES = capabilitiesOf(SELF_CONTAINED);
/**
 * make()'s result where this copy has the capability, else null. Handlers a copy lacks are
 * left out the same way: ...ifCan('channels', () => ({ onChannel })).
 */
export function ifCan(capability, make, capabilities = CAPABILITIES) {
  if (!(capability in capabilities)) throw new Error(`Unknown capability: ${capability}`);
  return capabilities[capability] ? make() : null;
}

// Every server the full site may contact, and when. Shown in About.
export const EXTERNAL_HOSTS = Object.freeze([
  { host: 'tile.openstreetmap.org', use: 'Map tiles outside downtown, or everywhere with the OpenStreetMap base map.' },
  { host: 'nominatim.openstreetmap.org', use: 'Addresses the app cannot work out itself, only when you press Go.' },
  { host: '256t.us', use: 'Opening a map someone saved to HashBin, and showing a photo, sound or video from HashBin when you press Show here.' },
  // Only once Pedway has a HashBin client ID (src/config.js); About leaves it out until then.
  { host: 'subetha.us', use: 'Channels and sharing: the posts and shares of the people you follow, your own posts, and your reminders. Anyone may read a public channel; your reminders are in a private topic. SubEtha sees what you read.' },
  { host: 'devicebasedauth.org', use: 'Only when you connect to post, share, publish or schedule: it holds this browser’s device key and signs what you send to SubEtha, cronly and HashBin. Nothing loads from it until then.' },
  { host: 'cronly.org', use: 'Reminders and scheduled posts, reached through devicebasedauth.org once you connect. cronly keeps their text and times until it sends them to SubEtha.' },
  { host: 'hashbin.org', use: 'Publishing a file you added to a map or archiving your posts, through devicebasedauth.org (up to 1 MB) or in HashBin’s own window. Paid from your own HashBin balance.', publishing: true },
]);
