// About: what the app is, where its data comes from, what it sends where, and keyboard use.
import { createDialog, element } from './kit.js';
import { SELF_CONTAINED, EXTERNAL_HOSTS } from './deployment.js';

const link = (text, href) => element('a', text, { href, target: '_blank', rel: 'noopener noreferrer' });
function paragraph(...parts) {
  const p = element('p');
  p.append(...parts);
  return p;
}
function list(items) {
  const ul = element('ul');
  for (const item of items) { const li = element('li'); li.append(...[item].flat()); ul.append(li); }
  return ul;
}

/** publishing: whether files can be published to HashBin (Pedway has a client ID). problemReports: whether this copy's owner takes reports. */
export function createAbout({ publishing = false, problemReports = false } = {}) {
  const ui = createDialog('About Pedway Tools', { id: 'about-dialog' });
  const dataLine = element('p', 'Loading data…', { id: 'about-data' });
  const historyBox = element('div', null, { id: 'about-history', className: 'about-history', hidden: '' });
  ui.body.classList.add('about-body');
  ui.body.append(
    element('p', 'Maps for getting around the Chicago Pedway, the buildings it connects and the stations beside it. Add pins and notes, then share the map as a link: everything on it travels in the link itself.'),
    element('h3', 'Data'),
    paragraph('The Pedway, entrances, stations and places come from ', link('OpenStreetMap', 'https://www.openstreetmap.org/copyright'),
      ' (© OpenStreetMap contributors, Open Database License) and are refreshed monthly after review. Map tiles are © OpenStreetMap contributors. '
      + 'The Pedway has no official map data, so some corridors, doors and hours may be out of date. Building hours decide which passages are open: check signs underground.'),
    dataLine,
    historyBox,
    paragraph('Spotted a mistake? Fix it on ', link('OpenStreetMap', 'https://www.openstreetmap.org/'), ' and it will reach this map at the next refresh.'),
    element('h3', 'Privacy'),
    list([
      'Maps live in their links and, if you save them, in this browser’s library. There is no account and no tracking.',
      'Your location is used only after you tap ◎, and stays on this device.',
      SELF_CONTAINED ? 'Nothing you type is sent anywhere.' : 'Addresses the app cannot work out itself are sent to OpenStreetMap’s Nominatim service, only when you press Go.',
      ...(problemReports ? ['“Report a problem” sends a report to the people who run this site only when you press Send, after showing you all of it. It leaves out the map, your location and any route.'] : []),
      'Pictures in pin notes are shown as links, so opening a shared map loads nothing from other sites.',
      ...(SELF_CONTAINED ? [] : ['Channel posts you read and HashBin files you open are kept in this browser so they work offline: posts for 30 days, within 5 MB, and files within 50 MB. Posts you write wait here until they are sent.',
        'Unread counts are worked out on this device: what you have read is never sent anywhere.',
        'Reminders and scheduled posts are kept by cronly.org until they are sent. Reminders go to a private SubEtha topic only you can read.']),
    ]),
    element('h3', 'Other servers'),
    ...(SELF_CONTAINED
      ? [element('p', 'This copy contacts no server but the one it came from: the downtown map, the data and search all come with it. Map tiles beyond downtown, address lookup and HashBin links are not available.', { id: 'about-servers' })]
      : [element('p', 'Besides the site itself, Pedway Tools may contact:', { id: 'about-servers' }),
        list(EXTERNAL_HOSTS.filter(host => publishing || !host.publishing).map(({ host, use }) => [element('code', host), ` — ${use}`]))]),
    paragraph('Links under “Open in…” go to Google Maps, Apple Maps or OpenStreetMap only when you follow them.'),
    element('h3', 'Keyboard'),
    list([
      'Tab moves between the toolbar, search, map controls, pins and the map. With the map focused, arrow keys pan and + and − zoom.',
      'In search, Down moves into the suggestions and Escape closes them.',
      'Add pin, then Place at map centre, adds a pin without a pointer. Enter on a pin opens its popup.',
      'Escape closes dialogs and the Layers panel.',
    ]),
    paragraph('Source code and the plan: ', link('github.com/curtcox/pedway', 'https://github.com/curtcox/pedway'), '.'),
  );
  /** Names the data snapshot on show, once it has loaded, and offers a switcher when history is served. */
  ui.setData = (manifest, { requestedId = null, snapshots = null, onSelectSnapshot = null } = {}) => {
    const date = text => new Date(text).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
    if (!manifest) {
      dataLine.textContent = requestedId ? `Data snapshot ${requestedId} could not be loaded.` : 'The map data could not be loaded.';
    } else {
      const older = requestedId && (!snapshots || requestedId !== snapshots.current);
      dataLine.textContent = `This map shows ${older ? 'historical ' : ''}data snapshot ${manifest.id}`
        + (manifest.osmBase ? `, from OpenStreetMap as of ${date(manifest.osmBase)}.` : manifest.built ? `, built ${date(manifest.built)}.` : '.');
    }
    historyBox.replaceChildren();
    historyBox.hidden = true;
    const list = snapshots?.snapshots ?? [];
    if (!onSelectSnapshot || (!requestedId && list.length < 2)) return;
    historyBox.hidden = false;
    if (list.length >= 2) {
      const select = element('select', null, { id: 'about-snapshot-select' });
      for (const entry of list) {
        const label = `${entry.id}${entry.id === snapshots.current ? ' (latest)' : ''}`;
        select.append(element('option', label, { value: entry.id }));
      }
      if (manifest?.id && list.some(e => e.id === manifest.id)) select.value = manifest.id;
      const label = element('label', null, { for: 'about-snapshot-select', className: 'about-history-label' });
      label.append(element('span', 'Data snapshot'), select);
      const go = element('button', 'View snapshot', { type: 'button', id: 'about-snapshot-open' });
      go.onclick = () => onSelectSnapshot(select.value === snapshots.current ? null : select.value);
      historyBox.append(label, go);
    }
    if (requestedId && (!snapshots || requestedId !== snapshots.current)) {
      const latest = element('button', 'Use latest data', { type: 'button', id: 'about-snapshot-latest' });
      latest.onclick = () => onSelectSnapshot(null);
      historyBox.append(latest);
    }
  };
  return ui;
}
