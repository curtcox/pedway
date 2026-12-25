// The Add media dialog (docs/media-and-chat.md, M2): take or choose a photo, record
// sound or video, choose a sound or video file, paste a link or write a note; then say
// when, where and by whom, and add it to the map.
import { createDialog, element } from './kit.js';
import { LIMITS, MEDIA_KINDS, inChicago, normalizeMediaItem } from './doc.js';
import { encodeGeohash } from './geo/geohash.js';
import { parseLocation, formatLocation } from './geo/formats.js';
import { getFormat, getPublisher, setPublisher } from './viewer-settings.js';
import { KIND_NAMES, cameraTime, newMediaId, formatDuration, formatSize, mediaDetails } from './media.js';
import { fromChicagoWall, toChicagoWall } from './chicago-time.js';
import { MAX_FILE_BYTES, kindOfUrl, nearbyPlaces } from './media-input.js';
import { preparePhoto, prepareRecordingFile, createRecorder, maxSeconds } from './media-capture.js';
import { ROUGH_M } from './gps.js';

function field(label, control, hint, id) {
  const wrapper = element('label', null, { className: 'pin-field', ...(id ? { id } : {}) });
  wrapper.append(element('span', label), control);
  if (hint) wrapper.append(element('small', hint));
  return wrapper;
}
const button = (text, id, extra = {}) => element('button', text, { type: 'button', id, ...extra });
const COARSE = 7;   // geohash characters: a cell about 150 m by 150 m

/**
 * mapCentre() → [lat, lon]; gpsFix() → { lat, lon, accuracy } or null; places() → Promise of
 * GeoJSON features with names; store: a promise of the media store (or of null); onAdd(item) adds it to the map.
 */
export function createMediaEditor({ mapCentre, gpsFix, places, store, onAdd, existingIds, canPublish = false }) {
  const ui = createDialog('Add media', { id: 'media-dialog' });

  // Step 1: what to add ------------------------------------------------------
  const choose = element('div', null, { id: 'media-choose', className: 'media-choose' });
  const photoInput = element('input', null, { type: 'file', accept: 'image/*', hidden: '', id: 'media-photo-input', 'aria-label': 'Choose a photo' });
  const fileInput = element('input', null, { type: 'file', accept: 'audio/*,video/*', hidden: '', id: 'media-file-input', 'aria-label': 'Choose a sound or video file' });
  const choices = [
    button('Take or choose a photo', 'media-photo'), button('Record sound', 'media-record-audio'), button('Record video', 'media-record-video'),
    button('Choose a sound or video file', 'media-file'), button('Add a link', 'media-link'), button('Write a note', 'media-note'),
  ];
  const chooseError = element('p', '', { id: 'media-choose-error', className: 'pin-error', 'aria-live': 'polite' });
  const keeping = canPublish
    ? 'Each is kept in this browser until you publish it to HashBin from its popup; until then people you share the map with see the time, place and caption, but not the file.'
    : 'For now they are kept only in this browser: people you share the map with see the time, place and caption, but not the file.';
  choose.append(element('p', `Files can be up to ${formatSize(MAX_FILE_BYTES)}. ${keeping}`, { className: 'media-hint' }),
    ...choices, chooseError, photoInput, fileInput);

  // Step 2: details ----------------------------------------------------------
  const form = element('form', null, { id: 'media-form', className: 'media-form', method: 'dialog', hidden: '' });
  const preview = element('div', null, { id: 'media-preview', className: 'media-preview' });
  const recorderBox = element('div', null, { id: 'media-recorder', className: 'media-recorder', hidden: '' });
  const live = element('video', null, { id: 'media-live', muted: '', playsinline: '', hidden: '' });
  live.muted = true;
  const recordButton = button('Start recording', 'media-record-start');
  const recordClock = element('output', '', { id: 'media-record-clock', 'aria-live': 'off' });
  recorderBox.append(live, recordButton, recordClock);
  const url = element('input', null, { id: 'media-url', type: 'url', autocomplete: 'off', spellcheck: 'false', maxlength: LIMITS.url, placeholder: 'https://…' });
  const kind = element('select', null, { id: 'media-kind' });
  for (const value of MEDIA_KINDS.filter(value => value !== 'text')) kind.append(element('option', KIND_NAMES[value], { value }));
  const linkBox = element('div', null, { className: 'media-link-fields', hidden: '' });
  linkBox.append(field('Link', url, 'The file stays where it is. Viewers open it only if they choose to.'), field('It shows', kind));
  const text = element('textarea', null, { id: 'media-text', rows: 3, maxlength: LIMITS.mediaText, spellcheck: 'true' });
  const time = element('input', null, { id: 'media-time', type: 'datetime-local', step: 60, required: '' });
  const timeNote = element('small', '', { id: 'media-time-note' });
  const where = element('input', null, { id: 'media-location', type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'media-location-error' });
  const whereButtons = element('div', null, { className: 'media-where-buttons' });
  const atCentre = button('Map centre', 'media-at-centre'), atGps = button('My location', 'media-at-gps'), atPhoto = button('Where the photo was taken', 'media-at-photo', { hidden: '' });
  whereButtons.append(atCentre, atGps, atPhoto);
  const whereError = element('p', '', { id: 'media-location-error', className: 'pin-error', 'aria-live': 'polite' });
  const place = element('select', null, { id: 'media-place' });
  const level = element('select', null, { id: 'media-level' });
  for (const [value, label] of [['', 'Not given'], ['pedway', 'In the Pedway'], ['street', 'At street level']]) level.append(element('option', label, { value }));
  const coarse = element('input', null, { id: 'media-coarse', type: 'checkbox' });
  const coarseLabel = element('label', null, { className: 'layer-option', for: 'media-coarse' });
  coarseLabel.append(coarse, element('span', 'Round the location to about 150 m'));
  const by = element('input', null, { id: 'media-by', type: 'text', maxlength: LIMITS.name, autocomplete: 'nickname' });
  const formError = element('p', '', { id: 'media-error', className: 'pin-error', 'aria-live': 'polite' });
  const save = element('button', 'Add to map', { type: 'submit', id: 'media-save' });
  const back = button('Back', 'media-back'), cancel = button('Cancel', 'media-cancel');
  const buttons = element('div', null, { className: 'pin-buttons' });
  buttons.append(save, back, cancel);
  const row = element('div', null, { className: 'pin-row' });
  row.append(field('Place', place), field('Level', level));
  const textField = field('Caption', text, 'Markdown: **bold**, *italic*, [link](https://…).', 'media-text-field');
  form.append(preview, recorderBox, linkBox, textField,
    field('When (Chicago time)', time), timeNote,
    field('Where', where, 'Any format: 41.8837, -87.6278 · 123 N State St · Clark & Lake.'), whereButtons, whereError, row, coarseLabel,
    field('Your name (optional)', by, 'Remembered in this browser.'),
    element('p', 'The time, place and name are saved in this map’s link for anyone who opens it. Photos are re-saved without their camera data.', { className: 'media-hint' }),
    formError, buttons);
  ui.body.append(choose, form);

  // State --------------------------------------------------------------------
  let mode = null;        // photo | audio | video | file | link | note
  let file = null;        // { bytes, type, ext, kind, w, h, dur } once a file or recording is ready
  let photoAt = null, recorder = null, previewUrl = null, busy = false;
  // The field shows minutes; an exact time (a camera's) is kept while the field still shows it.
  let exactTime = null;
  function setTime(instant, exact = false) {
    time.value = toChicagoWall(instant);
    exactTime = exact ? { wall: time.value, iso: instant } : null;
  }

  const setError = message => { formError.textContent = message; };
  function showPreview(node = null, objectUrl = null) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = objectUrl;
    preview.replaceChildren(...(node ? [node] : []));
  }
  function filePreview() {
    const objectUrl = URL.createObjectURL(new Blob([file.bytes], { type: file.type }));
    const media = file.kind === 'photo' ? element('img', null, { src: objectUrl, alt: 'The photo to add' })
      : element(file.kind === 'video' ? 'video' : 'audio', null, { src: objectUrl, controls: '', preload: 'metadata', playsinline: '' });
    const box = element('div', null, { className: 'media-preview-file' });
    box.append(media, element('p', [KIND_NAMES[file.kind], mediaDetails({ ...file, src: { size: file.bytes.length } })].filter(Boolean).join(' · '), { className: 'media-details' }));
    showPreview(box, objectUrl);
  }

  // Where: the field holds the point; places near it fill the Place list.
  let point = null;
  function setPoint(lat, lon, note = '') {
    point = [lat, lon];
    where.value = formatLocation(lat, lon, getFormat());
    whereError.textContent = note; where.removeAttribute('aria-invalid');
    void refreshPlaces();
  }
  function readPoint() {
    const { lat, lon } = parseLocation(where.value);
    if (!inChicago(lat, lon)) throw new Error('Media must be in the Chicago area.');
    return [lat, lon];
  }
  let placesRun = 0;
  async function refreshPlaces() {
    const run = ++placesRun, chosen = place.value;
    let found = [];
    try { if (point) found = nearbyPlaces(await places(), point[0], point[1]); } catch { found = []; }
    if (run !== placesRun) return;
    place.replaceChildren(element('option', 'None', { value: '' }));
    for (const item of found) place.append(element('option', item.distance ? `${item.name} (${item.distance} m)` : item.name, { value: item.id }));
    // A point inside a building, or within 30 m of a place, offers that place.
    const keep = found.find(item => item.id === chosen);
    place.value = keep ? keep.id : found[0] && found[0].distance <= 30 ? found[0].id : '';
  }
  where.addEventListener('change', () => {
    try { point = readPoint(); whereError.textContent = ''; where.removeAttribute('aria-invalid'); void refreshPlaces(); }
    catch (error) { whereError.textContent = error.message; where.setAttribute('aria-invalid', 'true'); }
  });
  atCentre.onclick = () => setPoint(...mapCentre());
  atPhoto.onclick = () => { if (photoAt) setPoint(photoAt.lat, photoAt.lon); };
  atGps.onclick = () => {
    const fix = gpsFix();
    if (fix) return setPoint(fix.lat, fix.lon, fix.accuracy > ROUGH_M ? `Location is rough (±${Math.round(fix.accuracy)} m); underground GPS is often wrong.` : '');
    if (!navigator.geolocation) return void (whereError.textContent = 'This browser cannot share your location.');
    whereError.textContent = 'Finding your location…';
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (!inChicago(coords.latitude, coords.longitude)) return void (whereError.textContent = 'You seem to be outside Chicago.');
      setPoint(coords.latitude, coords.longitude, coords.accuracy > ROUGH_M ? `Location is rough (±${Math.round(coords.accuracy)} m); underground GPS is often wrong.` : '');
    }, error => { whereError.textContent = error.code === 1 ? 'Location permission was refused.' : 'Your location is not available here.'; },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 15000 });
  };

  // Steps --------------------------------------------------------------------
  function details(next, { when = null, whenNote = '' } = {}) {
    mode = next;
    choose.hidden = true; form.hidden = false;
    linkBox.hidden = mode !== 'link';
    recorderBox.hidden = mode !== 'audio' && mode !== 'video';
    live.hidden = mode !== 'video';
    atPhoto.hidden = !photoAt;
    textField.querySelector('span').textContent = mode === 'note' ? 'Note' : 'Caption';
    text.required = mode === 'note';
    setTime(when ?? Date.now(), Boolean(when));
    timeNote.textContent = whenNote;
    setError('');
    const fix = gpsFix();
    if (fix && fix.accuracy <= ROUGH_M && inChicago(fix.lat, fix.lon)) setPoint(fix.lat, fix.lon); else setPoint(...mapCentre());
    (mode === 'link' ? url : mode === 'audio' || mode === 'video' ? recordButton : text).focus();
  }
  function restart() {
    recorder?.release(); recorder = null;
    mode = null; file = null; photoAt = null; busy = false;
    showPreview(null);
    live.srcObject = null;
    recordButton.textContent = 'Start recording'; recordButton.disabled = false; recordClock.textContent = ''; chooseError.textContent = '';
    url.value = ''; text.value = ''; coarse.checked = false; level.value = '';
    by.value = getPublisher();
    choose.hidden = false; form.hidden = true;
  }

  async function withFile(work, next) {
    if (busy) return;
    busy = true; chooseError.textContent = '';
    try {
      file = await work();
      if (file.kind === 'photo' && Number.isFinite(file.exif?.lat)) {
        photoAt = inChicago(file.exif.lat, file.exif.lon) ? { lat: file.exif.lat, lon: file.exif.lon } : null;
      }
      const taken = file.kind === 'photo' ? cameraTime(file.exif) : null;
      details(next, taken ? { when: taken, whenNote: 'From the photo. Check it if the camera’s clock was wrong.' } : {});
      filePreview();
    } catch (error) {
      chooseError.textContent = error.message;
    } finally { busy = false; }
  }
  photoInput.onchange = () => {
    const chosen = photoInput.files?.[0]; photoInput.value = '';
    if (chosen) void withFile(async () => ({ ...await preparePhoto(chosen), kind: 'photo' }), 'photo');
  };
  fileInput.onchange = () => {
    const chosen = fileInput.files?.[0]; fileInput.value = '';
    if (chosen) void withFile(() => prepareRecordingFile(chosen), 'file');
  };
  const [photoButton, audioButton, videoButton, fileButton, linkButton, noteButton] = choices;
  photoButton.onclick = () => photoInput.click();
  fileButton.onclick = () => fileInput.click();
  linkButton.onclick = () => details('link');
  noteButton.onclick = () => details('note');
  audioButton.onclick = () => details('audio');
  videoButton.onclick = () => details('video');
  url.addEventListener('input', () => { kind.value = kindOfUrl(url.value.trim()); });

  recordButton.onclick = async () => {
    setError('');
    if (recorder) {
      recordButton.disabled = true;
      try {
        file = await recorder.stop();
        live.srcObject = null; live.hidden = true;
        setTime(Date.now() - file.dur * 1000);
        filePreview();
        recordButton.textContent = 'Record again';
      } catch (error) { setError(error.message); recordButton.textContent = 'Start recording'; }
      recorder = null; recordButton.disabled = false;
      return;
    }
    file = null; showPreview(null);
    const kind = mode;
    recorder = createRecorder(kind, { onProgress: ({ seconds, bytes }) => {
      recordClock.textContent = `${formatDuration(seconds)} of ${formatDuration(maxSeconds(kind))} · ${formatSize(bytes)}`;
    } });
    try {
      await recorder.start();
      if (kind === 'video') { live.hidden = false; live.srcObject = recorder.stream; void live.play().catch(() => {}); }
      recordButton.textContent = 'Stop';
      setTime(Date.now());
    } catch (error) {
      recorder.release(); recorder = null;
      setError(error.name === 'NotAllowedError' ? `Permission to use the ${kind === 'video' ? 'camera and microphone' : 'microphone'} was refused.` : error.message);
    }
  };

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    setError('');
    let at;
    try {
      const [lat, lon] = readPoint();
      at = encodeGeohash(lat, lon, coarse.checked ? COARSE : 9);
    } catch (error) {
      whereError.textContent = error.message; where.setAttribute('aria-invalid', 'true'); where.focus();
      return;
    }
    let when;
    try { when = exactTime?.wall === time.value ? exactTime.iso : fromChicagoWall(time.value); }
    catch { setError('Give the date and time.'); time.focus(); return; }
    if ((mode === 'audio' || mode === 'video') && !file) return setError(recorder ? 'Stop the recording first.' : 'Record something first.');
    const name = by.value.trim();
    const draft = { id: newMediaId(), kind: mode === 'link' ? kind.value : mode === 'note' ? 'text' : file?.kind, at, time: when,
      ...(level.value ? { level: level.value } : {}), ...(place.value ? { place: place.value } : {}),
      ...(name ? { by: { name } } : {}), ...(text.value.trim() ? { text: text.value.trim() } : {}) };
    while (existingIds().has(draft.id)) draft.id = newMediaId();
    busy = true;
    try {
      if (mode === 'link') draft.src = { url: url.value.trim() };
      else if (file) {
        const kept = await store;
        if (!kept) throw new Error('This browser cannot keep files (private windows often cannot). Add a link instead.');
        const cid = await kept.put(file.bytes, file.type);
        draft.src = { cid, ...(file.ext ? { ext: file.ext } : {}), type: file.type, size: file.bytes.length };
        if (file.w && file.h) { draft.w = file.w; draft.h = file.h; }
        if (file.dur) draft.dur = Math.min(86400, Math.round(file.dur * 10) / 10);
      }
      const item = normalizeMediaItem(draft);
      setPublisher(name);
      onAdd(item);
      ui.dialog.close();
    } catch (error) { setError(error.message); } finally { busy = false; }
  });
  back.onclick = restart;
  cancel.onclick = () => ui.dialog.close();
  ui.dialog.addEventListener('close', restart);

  return { ...ui, open() { restart(); ui.open(); choices[0].focus(); } };
}
