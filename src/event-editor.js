// Dialog for an event's title, times, place and note (docs/services-plan.md, E1). Times are
// entered as Chicago wall-clock times and kept with their UTC offset.
import { createDialog, element } from './kit.js';
import { LIMITS, pinLocation, inChicago, normalizeEvent } from './doc.js';
import { encodeGeohash } from './geo/geohash.js';
import { parseLocation, formatLocation } from './geo/formats.js';
import { getFormat } from './viewer-settings.js';
import { fromChicagoWall, toChicagoWall } from './chicago-time.js';

function field(label, control, hint) {
  const wrapper = element('label', null, { className: 'pin-field' });
  wrapper.append(element('span', label), control);
  if (hint) wrapper.append(element('small', hint));
  return wrapper;
}

export function createEventEditor({ onSave, onDelete }) {
  const ui = createDialog('Event', { id: 'event-dialog' });
  const form = element('form', null, { id: 'event-form', method: 'dialog' });
  const title = element('input', null, { id: 'event-title', type: 'text', maxlength: LIMITS.title, autocomplete: 'off', 'aria-describedby': 'event-error' });
  const start = element('input', null, { id: 'event-start', type: 'datetime-local', 'aria-describedby': 'event-error' });
  const end = element('input', null, { id: 'event-end', type: 'datetime-local' });
  const md = element('textarea', null, { id: 'event-md', rows: 4, maxlength: LIMITS.eventMd, spellcheck: 'true' });
  const where = element('input', null, { id: 'event-location', type: 'text', autocomplete: 'off', spellcheck: 'false' });
  const error = element('p', '', { id: 'event-error', className: 'pin-error', 'aria-live': 'polite' });
  const save = element('button', 'Save', { type: 'submit', id: 'event-save' });
  const cancel = element('button', 'Cancel', { type: 'button', id: 'event-cancel' });
  const remove = element('button', 'Delete event', { type: 'button', id: 'event-delete', className: 'danger' });
  const buttons = element('div', null, { className: 'pin-buttons' });
  buttons.append(save, cancel, remove);
  const times = element('div', null, { className: 'pin-row' });
  times.append(field('Starts', start), field('Ends (optional)', end));
  form.append(field('Title', title), times, element('p', 'Times are Chicago time.', { className: 'media-hint' }),
    field('Note', md, 'Markdown, as in pin notes.'), field('Location', where, 'Any format, as for pins. Drag the event on the map to move it.'), error, buttons);
  ui.body.append(form);

  let event = null, shownLocation = '';
  const fail = (message, control) => { error.textContent = message; control?.setAttribute('aria-invalid', 'true'); control?.focus(); };
  form.addEventListener('input', () => { error.textContent = ''; for (const control of [title, start, end, where]) control.removeAttribute('aria-invalid'); });
  form.addEventListener('submit', submit => {
    submit.preventDefault();
    let at = event.at;
    if (where.value.trim() !== shownLocation) {
      try {
        const { lat, lon } = parseLocation(where.value);
        if (!inChicago(lat, lon)) throw new Error('Events must be in the Chicago area.');
        at = encodeGeohash(lat, lon, 9);
      } catch (problem) { return fail(problem.message, where); }
    }
    if (!title.value.trim()) return fail('An event needs a title.', title);
    if (!start.value) return fail('An event needs a start time.', start);
    let next;
    try {
      next = normalizeEvent({ ...event, at, title: title.value.trim(), start: fromChicagoWall(start.value), md: md.value,
        ...(end.value ? { end: fromChicagoWall(end.value) } : { end: undefined }) });
    } catch (problem) { return fail(problem.message.replace(/^Event \S+ /, 'The event '), /ends before/.test(problem.message) ? end : null); }
    if (next.end === undefined) delete next.end;
    onSave(next);
    ui.dialog.close();
  });
  cancel.onclick = () => ui.dialog.close();
  remove.onclick = () => { onDelete(event.id); ui.dialog.close(); };

  return { ...ui, open(value, { isNew = false } = {}) {
    event = value;
    title.value = event.title ?? ''; md.value = event.md ?? '';
    start.value = event.start ? toChicagoWall(event.start) : ''; end.value = event.end ? toChicagoWall(event.end) : '';
    const [lat, lon] = pinLocation(event);
    where.value = shownLocation = formatLocation(lat, lon, getFormat());
    remove.hidden = isNew;
    error.textContent = '';
    ui.open(); title.focus();
  } };
}
