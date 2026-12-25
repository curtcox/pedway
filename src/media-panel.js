// The Media panel (docs/media-and-chat.md, M5): the map's media items as a list beside
// the map (a sheet on phones), with filters by kind, time, place, level and publisher.
// The filter is part of the map document (map.filter), so a filtered view is shareable.
import { element } from './kit.js';
import { MEDIA_KINDS, FILTER_RADII } from './doc.js';
import { encodeGeohash } from './geo/geohash.js';
import { KIND_NAMES, publisherName } from './media.js';
import { formatTime, fromChicagoWall, toChicagoWall } from './chicago-time.js';
import { filterMedia, matches, publisherKey, timeRange } from './media-filter.js';
import { MEDIA_ICONS } from './media-view.js';
import { counted } from './text.js';

const PHONE = '(max-width: 767px)';
const RADII = [100, 250, 500, 1000, 2000].filter(r => r >= FILTER_RADII.min && r <= FILTER_RADII.max);
const WHEN = { any: 'Any time', hour: 'In the last hour', today: 'Today', week: 'In the last 7 days', range: 'Between…' };
const WHERE = { view: 'In the current view', all: 'Anywhere on this map', place: 'At a place', near: 'Near a point' };
const KIND_PLURALS = { photo: 'Photos', audio: 'Sound', video: 'Video', text: 'Notes', link: 'Links' };
const STEPS = 1000;   // positions along the timeline

const without = (filter, ...keys) => Object.fromEntries(Object.entries(filter).filter(([key]) => !keys.includes(key)));
const pad = value => String(value).padStart(2, '0');

function checkbox(id, label, name) {
  const input = element('input', null, { type: 'checkbox', id, name });
  const wrap = element('label', null, { className: 'media-filter-option', for: id });
  wrap.append(input, element('span', label));
  return { input, wrap };
}
function select(id, label, options) {
  const input = element('select', null, { id });
  for (const [value, text] of Object.entries(options)) input.append(element('option', text, { value }));
  const wrap = element('label', null, { className: 'media-filter-field', for: id });
  wrap.append(element('span', label), input);
  return { input, wrap };
}
function field(id, label, attributes) {
  const input = element('input', null, { id, ...attributes });
  const wrap = element('label', null, { className: 'media-filter-field', for: id });
  wrap.append(element('span', label), input);
  return { input, wrap };
}

/**
 * container: where the panel goes (beside the map). placeName(id) → a promise of the
 * place's name. onFilter(filter) asks the app to store a new filter; onPick(id) to show an
 * item on the map. mapCentre() → [lat, lon] for "Near a point". onOnlyFollowing(on) updates
 * the viewer-side "only people I follow" toggle (never in links); onSavePosts(items) saves
 * the filtered channel posts into the map (C7).
 */
export function createMediaPanel(L, map, { container, placeName, onFilter, onPick, mapCentre, now = () => Date.now(), onOnlyFollowing = null, onSavePosts = null, onOpen = null }) {
  let items = [], filter = {}, rangeMode = false, isPost = () => false, onlyFollowing = false, follows = [], handle = null;
  const names = new Map();   // place id → name, once the data snapshot has answered
  const nameOf = id => names.get(id) ?? null;

  const panel = element('aside', null, { id: 'media-panel', className: 'media-panel', hidden: '', 'aria-labelledby': 'media-panel-title' });
  const head = element('div', null, { className: 'media-panel-head' });
  const count = element('p', '', { id: 'media-count', className: 'media-count', role: 'status', 'aria-live': 'polite' });
  const close = element('button', 'Close', { type: 'button', id: 'media-panel-close', 'aria-label': 'Close the media list' });
  head.append(element('h2', 'Media', { id: 'media-panel-title' }), count, close);

  const filters = element('details', null, { className: 'media-filters', id: 'media-filters' });
  const summary = element('summary', 'Filters');
  filters.append(summary);

  // Kind
  const kinds = element('fieldset', null, { className: 'media-filter-group' });
  kinds.append(element('legend', 'Kind'));
  const kindChecks = element('div', null, { className: 'media-filter-checks' });
  kinds.append(kindChecks);
  const kindBoxes = new Map();
  for (const kind of MEDIA_KINDS) {
    const { input, wrap } = checkbox(`filter-kind-${kind}`, KIND_PLURALS[kind], 'kind');
    input.value = kind;
    input.onchange = () => {
      const chosen = MEDIA_KINDS.filter(value => kindBoxes.get(value).checked);
      if (!chosen.length) { input.checked = true; return; }   // at least one kind stays chosen
      onFilter(chosen.length === MEDIA_KINDS.length ? without(filter, 'kinds') : { ...filter, kinds: chosen });
    };
    kindBoxes.set(kind, input);
    kindChecks.append(wrap);
  }

  // When
  const when = element('fieldset', null, { className: 'media-filter-group' });
  when.append(element('legend', 'When'));
  const whenSelect = select('filter-when', 'Time', WHEN);
  const from = field('filter-from', 'From', { type: 'datetime-local' });
  const to = field('filter-to', 'Until', { type: 'datetime-local' });
  const range = element('div', null, { className: 'media-filter-range' });
  range.append(from.wrap, to.wrap);
  // The timeline: one tick per item, along the span of the map's times, with two handles.
  const timeline = element('div', null, { className: 'media-timeline', id: 'media-timeline' });
  const ticks = element('div', null, { className: 'media-timeline-ticks', 'aria-hidden': 'true' });
  const start = element('input', null, { type: 'range', id: 'filter-start', min: '0', max: String(STEPS), step: '1', 'aria-label': 'Timeline start' });
  const end = element('input', null, { type: 'range', id: 'filter-end', min: '0', max: String(STEPS), step: '1', 'aria-label': 'Timeline end' });
  const span = element('p', '', { className: 'media-timeline-span' });
  timeline.append(ticks, start, end, span);
  const daytime = checkbox('filter-daytime', 'Only at this time of day', 'daytime');
  const dayFrom = field('filter-day-from', 'From', { type: 'time' });
  const dayTo = field('filter-day-to', 'Until', { type: 'time' });
  const dayRange = element('div', null, { className: 'media-filter-range' });
  dayRange.append(dayFrom.wrap, dayTo.wrap);
  when.append(whenSelect.wrap, range, timeline, daytime.wrap, dayRange);

  whenSelect.input.onchange = () => {
    const value = whenSelect.input.value;
    rangeMode = value === 'range';
    const rest = without(filter, 'when', 'from', 'to');
    onFilter(value === 'any' || value === 'range' ? rest : { ...rest, when: value });
  };
  const setRange = (fromTime, toTime) => {
    const next = without(filter, 'when', 'from', 'to');
    if (fromTime) next.from = fromTime;
    if (toTime) next.to = toTime;
    if (fromTime && toTime && Date.parse(fromTime) >= Date.parse(toTime)) return false;
    rangeMode = true;
    onFilter(next);
    return true;
  };
  const wallTime = input => { try { return input.value ? fromChicagoWall(input.value) : null; } catch { return null; } };
  from.input.onchange = () => { if (!setRange(wallTime(from.input), filter.to ?? null)) sync(); };
  to.input.onchange = () => { if (!setRange(filter.from ?? null, wallTime(to.input))) sync(); };
  // A handle's position as an instant, rounded to the minute, outward; at either end, open.
  const timesSpan = () => {
    const times = items.map(item => Date.parse(item.time));
    return [Math.min(...times), Math.max(...times)];
  };
  // The end is exclusive, so it moves a minute on to keep an item at that very minute.
  const handleTime = (value, edge) => {
    if (edge === 'start' ? value <= 0 : value >= STEPS) return null;
    const [low, high] = timesSpan(), ms = low + (high - low) * value / STEPS;
    const minute = edge === 'start' ? Math.floor(ms / 60e3) * 60e3 : (Math.floor(ms / 60e3) + 1) * 60e3;
    return fromChicagoWall(toChicagoWall(minute));
  };
  start.oninput = () => {
    if (Number(start.value) >= Number(end.value)) start.value = String(Math.max(0, Number(end.value) - 1));
    setRange(handleTime(Number(start.value), 'start'), filter.when ? null : filter.to ?? null);
  };
  end.oninput = () => {
    if (Number(end.value) <= Number(start.value)) end.value = String(Math.min(STEPS, Number(start.value) + 1));
    setRange(filter.when ? null : filter.from ?? null, handleTime(Number(end.value), 'end'));
  };
  daytime.input.onchange = () => {
    if (!daytime.input.checked) return onFilter(without(filter, 'daytime'));
    const hour = Number(toChicagoWall(now()).slice(11, 13));
    onFilter({ ...filter, daytime: [`${pad(hour)}:00`, `${pad((hour + 2) % 24)}:00`] });
  };
  const setDaytime = () => {
    const a = dayFrom.input.value, b = dayTo.input.value;
    if (!a || !b || a === b) return sync();
    onFilter({ ...filter, daytime: [a, b] });
  };
  dayFrom.input.onchange = setDaytime;
  dayTo.input.onchange = setDaytime;

  // Where
  const where = element('fieldset', null, { className: 'media-filter-group' });
  where.append(element('legend', 'Where'));
  const whereSelect = select('filter-where', 'Place', WHERE);
  const placeSelect = select('filter-place', 'Which place', {});
  const radius = select('filter-radius', 'Within', Object.fromEntries(RADII.map(r => [r, r < 1000 ? `${r} m` : `${r / 1000} km`])));
  const useCentre = element('button', 'Use the map centre', { type: 'button', id: 'filter-near-centre' });
  const near = element('div', null, { className: 'media-filter-range' });
  near.append(radius.wrap, useCentre);
  const level = select('filter-level', 'Level', { any: 'Any level', pedway: 'In the Pedway', street: 'At street level' });
  where.append(whereSelect.wrap, placeSelect.wrap, near, level.wrap);
  const centreHash = () => { const [lat, lon] = mapCentre(); return encodeGeohash(lat, lon, 7); };
  whereSelect.input.onchange = () => {
    const value = whereSelect.input.value, rest = without(filter, 'where', 'place', 'near', 'r');
    if (value === 'view') return onFilter(rest);
    if (value === 'all') return onFilter({ ...rest, where: 'all' });
    if (value === 'place') {
      const first = placeSelect.input.options[0]?.value;
      if (!first) return sync();
      return onFilter({ ...rest, where: 'place', place: first });
    }
    onFilter({ ...rest, where: 'near', near: centreHash(), r: 250 });
  };
  placeSelect.input.onchange = () => onFilter({ ...filter, where: 'place', place: placeSelect.input.value });
  radius.input.onchange = () => onFilter({ ...filter, r: Number(radius.input.value) });
  useCentre.onclick = () => onFilter({ ...filter, near: centreHash() });
  level.input.onchange = () => onFilter(level.input.value === 'any' ? without(filter, 'level') : { ...filter, level: level.input.value });

  // Publisher
  const people = element('fieldset', null, { className: 'media-filter-group', id: 'filter-people' });
  people.append(element('legend', 'Publisher'));
  const following = onOnlyFollowing ? checkbox('filter-following', 'Only people I follow (this device only)', 'following') : null;
  if (following) following.input.onchange = () => { onlyFollowing = following.input.checked; onOnlyFollowing(onlyFollowing); };
  const peopleList = element('div', null, { className: 'media-filter-checks media-filter-people' });
  people.append(...(following ? [following.wrap] : []), peopleList, element('p', 'Names are as each map’s author wrote them.', { className: 'media-hint' }));
  let peopleKeys = [];

  const clear = element('button', 'Clear filters', { type: 'button', id: 'filter-clear' });
  clear.onclick = () => {
    rangeMode = false;
    if (onlyFollowing && onOnlyFollowing) { onlyFollowing = false; onOnlyFollowing(false); }
    onFilter({});
  };
  filters.append(kinds, when, where, people, clear);

  // Bulk Save to map for the filtered channel posts (C7).
  const bulkRow = element('div', null, { className: 'media-panel-bulk', id: 'media-panel-bulk', hidden: '' });
  const savePostsBtn = element('button', 'Save posts to map', { type: 'button', id: 'media-save-posts' });
  const bulkStatus = element('p', '', { className: 'media-hint', id: 'media-bulk-status', role: 'status' });
  bulkRow.append(savePostsBtn, bulkStatus);
  let shownPosts = [];
  savePostsBtn.onclick = () => {
    if (!onSavePosts || !shownPosts.length) return;
    const result = onSavePosts(shownPosts);
    if (result) bulkStatus.textContent = result;
  };

  const list = element('ol', null, { className: 'media-list', id: 'media-list', 'aria-label': 'Media, oldest first' });
  const empty = element('p', '', { className: 'media-empty', id: 'media-empty', hidden: '' });
  panel.append(head, filters, ...(onSavePosts ? [bulkRow] : []), list, empty);
  container.append(panel);

  // Arrow keys move along the list; Enter or a tap shows the item on the map.
  list.addEventListener('keydown', event => {
    const buttons = [...list.querySelectorAll('button')], index = buttons.indexOf(document.activeElement);
    if (index < 0) return;
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[Math.max(0, Math.min(buttons.length - 1, next))].focus();
  });

  // The toggle: a map control under Layers.
  const toggle = element('button', 'Media', { type: 'button', id: 'media-panel-open', 'aria-expanded': 'false', 'aria-controls': 'media-panel' });
  const Control = L.Control.extend({ options: { position: 'topright' }, onAdd() {
    const box = element('div', null, { className: 'leaflet-bar media-panel-control' });
    box.append(toggle);
    L.DomEvent.disableClickPropagation(box);
    return box;
  } });
  new Control().addTo(map);
  const phone = () => matchMedia(PHONE).matches;
  function setOpen(open) {
    if (open && panel.hidden) onOpen?.();
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('media-panel-open', open);
    map.invalidateSize({ animate: false });
    if (open) { render(); (list.querySelector('button') ?? close).focus(); }
  }
  toggle.onclick = () => setOpen(panel.hidden);
  close.onclick = () => { setOpen(false); toggle.focus(); };
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); toggle.focus(); } });

  const inView = () => { const bounds = map.getBounds(); return (lat, lon) => bounds.contains([lat, lon]); };
  function listItem(item) {
    const button = element('button', null, { type: 'button', className: 'media-list-item', 'data-media': item.id });
    const iconBox = element('span', null, { className: 'media-icon', 'data-kind': item.kind, 'aria-hidden': 'true' });
    iconBox.innerHTML = MEDIA_ICONS[item.kind];   // a fixed constant, never document text
    const title = element('span', KIND_NAMES[item.kind], { className: 'media-list-title' });
    const name = item.place && nameOf(item.place);
    if (name) title.textContent = `${KIND_NAMES[item.kind]} at ${name}`;
    const text = element('span', null, { className: 'media-list-text' });
    text.append(element('time', formatTime(item.time), { datetime: item.time }));
    const by = publisherName(item.by);
    if (by) text.append(` · ${by}`);
    // Channel posts sit in the list beside the map's own items; their handles are SubEtha's.
    if (isPost(item.id)) { button.classList.add('media-list-post'); text.append(' · channel post'); }
    button.append(iconBox, title, text);
    if (item.kind !== 'photo' || item.text) button.append(element('span', (item.text ?? '').replace(/[*_`#>[\]]/g, '').slice(0, 100), { className: 'media-list-caption' }));
    button.onclick = () => { onPick(item.id); if (phone()) setOpen(false); };
    const li = element('li');
    li.append(button);
    return li;
  }

  // Puts the filter's values into the controls; rebuilds the lists whose options changed.
  function sync() {
    for (const [kind, input] of kindBoxes) input.checked = !filter.kinds || filter.kinds.includes(kind);
    const hasRange = Boolean(filter.from || filter.to);
    if (filter.when || !hasRange) rangeMode = rangeMode && !filter.when;
    whenSelect.input.value = filter.when ?? (hasRange || rangeMode ? 'range' : 'any');
    range.hidden = whenSelect.input.value !== 'range';
    from.input.value = filter.from ? toChicagoWall(filter.from) : '';
    to.input.value = filter.to ? toChicagoWall(filter.to) : '';
    daytime.input.checked = Boolean(filter.daytime);
    dayRange.hidden = !filter.daytime;
    [dayFrom.input.value, dayTo.input.value] = filter.daytime ?? ['', ''];

    const places = [...new Set([...items.map(item => item.place).filter(Boolean), ...(filter.place ? [filter.place] : [])])];
    const options = places.map(id => [id, nameOf(id) ?? `Place ${id}`]).sort((a, b) => a[1].localeCompare(b[1]));
    if (JSON.stringify(options) !== JSON.stringify([...placeSelect.input.options].map(option => [option.value, option.textContent]))) {
      placeSelect.input.replaceChildren(...options.map(([value, text]) => element('option', text, { value })));
    }
    whereSelect.input.querySelector('option[value="place"]').disabled = !options.length;
    whereSelect.input.value = filter.where ?? 'view';
    placeSelect.wrap.hidden = filter.where !== 'place';
    if (filter.place) placeSelect.input.value = filter.place;
    near.hidden = filter.where !== 'near';
    if (filter.r) {
      if (!RADII.includes(filter.r) && !radius.input.querySelector(`option[value="${filter.r}"]`)) radius.input.append(element('option', `${filter.r} m`, { value: filter.r }));
      radius.input.value = String(filter.r);
    }
    level.input.value = filter.level ?? 'any';

    const keys = [...new Set([...items.map(item => publisherKey(item.by)), ...(filter.by ?? [])])].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
    if (JSON.stringify(keys) !== JSON.stringify(peopleKeys)) {
      peopleKeys = keys;
      peopleList.replaceChildren(...keys.map((key, index) => {
        const label = key === '' ? 'No name given' : publisherName(items.find(item => publisherKey(item.by) === key)?.by) || key;
        const { input, wrap } = checkbox(`filter-by-${index}`, label, 'by');
        input.value = key;
        input.onchange = () => {
          const chosen = [...peopleList.querySelectorAll('input')].filter(box => box.checked).map(box => box.value);
          if (!chosen.length) { input.checked = true; return; }   // at least one publisher stays chosen
          onFilter(chosen.length === peopleKeys.length ? without(filter, 'by') : { ...filter, by: chosen });
        };
        return wrap;
      }));
    }
    for (const input of peopleList.querySelectorAll('input')) input.checked = !filter.by || filter.by.includes(input.value);
    if (following) following.input.checked = onlyFollowing;
    const showFollowing = Boolean(following && (follows.length > 0 || onlyFollowing || items.some(item => item.by?.handle)));
    if (following) following.wrap.hidden = !showFollowing;
    peopleList.hidden = keys.length < 2 && !filter.by;
    people.hidden = peopleList.hidden && !showFollowing;
    const active = Object.keys(filter).length > 0 || onlyFollowing;
    clear.disabled = !active;
    summary.textContent = active ? 'Filters (on)' : 'Filters';
    syncTimeline();
  }

  function syncTimeline() {
    const times = items.map(item => Date.parse(item.time));
    const [low, high] = times.length ? [Math.min(...times), Math.max(...times)] : [0, 0];
    timeline.hidden = high - low < 60e3;
    if (timeline.hidden) return;
    const position = ms => Math.max(0, Math.min(STEPS, Math.round((ms - low) / (high - low) * STEPS)));
    const [a, b] = timeRange(filter, now());
    start.value = String(Number.isFinite(a) ? position(a) : 0);
    end.value = String(Number.isFinite(b) ? position(b) : STEPS);
    start.setAttribute('aria-valuetext', Number.isFinite(a) ? formatTime(Math.max(a, low)) : `From the first, ${formatTime(low)}`);
    end.setAttribute('aria-valuetext', Number.isFinite(b) ? formatTime(Math.min(b, high)) : `To the last, ${formatTime(high)}`);
    // Ticks for items every other part of the filter matches; those in the time range stand out.
    const others = without(filter, 'when', 'from', 'to');
    ticks.replaceChildren(...items.filter(item => matches(item, others, { now: now(), onlyFollowing, follows, handle })).map(item => {
      const at = Date.parse(item.time), tick = element('span', null, { className: at >= a && at < b ? 'in' : '' });
      tick.style.left = `${(at - low) / (high - low) * 100}%`;
      return tick;
    }));
    span.textContent = `${formatTime(low)} – ${formatTime(high)}`;
  }

  function render() {
    sync();
    if (panel.hidden) return;
    const shown = filterMedia(items, filter, { now: now(), inView: inView(), onlyFollowing, follows, handle });
    shownPosts = shown.filter(item => isPost(item.id));
    if (onSavePosts) {
      bulkRow.hidden = shownPosts.length === 0;
      savePostsBtn.textContent = `Save ${counted(shownPosts.length, 'post')} to map`;
      if (!shownPosts.length) bulkStatus.textContent = '';
    }
    const focused = document.activeElement?.closest?.('#media-list') ? document.activeElement.dataset.media : null;
    list.replaceChildren(...shown.map(listItem));
    if (focused) list.querySelector(`[data-media="${CSS.escape(focused)}"]`)?.focus();
    const scope = filter.where ? '' : ' in view';
    count.textContent = `${shown.length} of ${items.length}${scope}`;
    empty.hidden = shown.length > 0;
    empty.textContent = !items.length ? 'This map has no photos, sound, video or notes yet. Add media puts them here.'
      : filter.where ? 'Nothing matches. Clear the filters to see everything.'
        : 'Nothing matches in the current view. Move the map, choose “Anywhere on this map”, or clear the filters.';
  }

  map.on('moveend', () => { if (!panel.hidden && !filter.where) render(); });

  return {
    /** The map's items and filter changed (or were loaded). */
    update(nextItems, nextFilter = {}, { isPost: postCheck = () => false, onlyFollowing: nextOnly = false, follows: nextFollows = [], handle: nextHandle = null } = {}) {
      items = nextItems; filter = nextFilter; isPost = postCheck;
      onlyFollowing = Boolean(nextOnly); follows = nextFollows; handle = nextHandle;
      toggle.textContent = items.length ? `Media (${items.length})` : 'Media';
      toggle.classList.toggle('filtered', Object.keys(filter).length > 0 || onlyFollowing);
      // Names come from the data snapshot, which may still be loading.
      const missing = [...new Set(items.map(item => item.place).filter(id => id && !names.has(id)))];
      if (missing.length) void Promise.all(missing.map(id => placeName(id).catch(() => null).then(name => { names.set(id, name ?? null); }))).then(() => render());
      render();
    },
    open() { setOpen(true); },
    close() { setOpen(false); },
    get isOpen() { return !panel.hidden; },
  };
}
