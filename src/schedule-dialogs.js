// The dialogs for reminders and scheduled posts (docs/services-plan.md, E2 and E3): Remind me,
// Post later, and Scheduled, which lists what waits on cronly.
import { createDialog, element } from './kit.js';
import { fromChicagoWall, toChicagoWall } from './chicago-time.js';
import { LEADS, DAYS, repeatCron, repeatText, fireTime } from './reminders.js';
import { usd } from './text.js';
import { chicagoText } from './chicago-time.js';

function field(label, control, hint) {
  const wrapper = element('label', null, { className: 'pin-field' });
  wrapper.append(element('span', label), control);
  if (hint) wrapper.append(element('small', hint));
  return wrapper;
}
const COST_NOTE = 'Saving it costs a little on cronly.org, and each time it runs; your caps at devicebasedauth.org bound the total.';

/** Remind me: what, when, and how long before. onSave({ text, due, fire, at, link, place }) resolves or throws. */
export function createRemindDialog({ onSave }) {
  const ui = createDialog('Remind me', { id: 'remind-dialog' });
  const form = element('form', null, { id: 'remind-form' });
  const what = element('input', null, { id: 'remind-text', type: 'text', maxlength: 120, autocomplete: 'off', 'aria-describedby': 'remind-status' });
  const when = element('input', null, { id: 'remind-when', type: 'datetime-local', 'aria-describedby': 'remind-status' });
  const lead = element('select', null, { id: 'remind-lead' });
  for (const value of LEADS) lead.append(element('option', value.label, { value: value.key }));
  const save = element('button', 'Save reminder', { type: 'submit', id: 'remind-save' });
  const status = element('p', '', { id: 'remind-status', role: 'status', className: 'pin-error' });
  const note = element('p', `cronly.org sends the reminder to your own private SubEtha topic, where Pedway and notifications on your devices pick it up. ${COST_NOTE}`, { className: 'media-hint' });
  form.append(field('What', what), element('p', 'Times are Chicago time.', { className: 'media-hint' }), field('When', when), field('Remind me', lead), save, status, note);
  ui.body.append(form);
  let context = {};
  form.onsubmit = async event => {
    event.preventDefault();
    status.textContent = '';
    if (!what.value.trim()) { status.textContent = 'Say what to remind you of.'; what.focus(); return; }
    if (!when.value) { status.textContent = 'Choose a time.'; when.focus(); return; }
    let due, fire;
    try { due = Date.parse(fromChicagoWall(when.value)); fire = fireTime(due, lead.value); }
    catch (error) { status.textContent = error.message; when.focus(); return; }
    save.disabled = true; status.textContent = 'Saving…';
    try { await onSave({ ...context, text: what.value.trim(), due, fire }); ui.dialog.close(); }
    catch (error) { status.textContent = error.message; }
    finally { save.disabled = false; }
  };
  return { ...ui, open({ text = '', due = null, at = null, link = null, place = null } = {}) {
    context = { at, link, place };
    what.value = text; when.value = due ? toChicagoWall(due) : ''; lead.value = due ? '1h' : '0';
    status.textContent = ''; ui.open(); (text ? when : what).focus();
  } };
}

/**
 * Post later: once at a time, or repeating. onSave({ once, at, repeat, cron }) resolves or
 * throws. explain(cron) resolves cronly's words for a cron expression.
 */
export function createPostLaterDialog({ onSave, explain = null }) {
  const ui = createDialog('Post later', { id: 'post-later-dialog' });
  const form = element('form', null, { id: 'post-later-form' });
  const what = element('p', '', { id: 'post-later-what', className: 'channel-share-name' });
  const how = element('select', null, { id: 'post-later-how' });
  for (const [value, label] of [['once', 'Once'], ['day', 'Every day'], ['week', 'Every week'], ['cron', 'On a cron schedule']]) how.append(element('option', label, { value }));
  const at = element('input', null, { id: 'post-later-at', type: 'datetime-local' });
  const time = element('input', null, { id: 'post-later-time', type: 'time', value: '09:00' });
  const days = element('fieldset', null, { id: 'post-later-days', className: 'post-later-days' });
  days.append(element('legend', 'Days'));
  for (const [index, name] of DAYS.entries()) {
    const label = element('label', null, { className: 'layer-option' });
    label.append(element('input', null, { type: 'checkbox', value: String(index), id: `post-later-day-${index}` }), element('span', name));
    days.append(label);
  }
  const cron = element('input', null, { id: 'post-later-cron', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: '0 9 * * 1-5' });
  const explainButton = element('button', 'Explain', { type: 'button', id: 'post-later-explain' });
  const explained = element('p', '', { id: 'post-later-explained', className: 'media-hint', role: 'status' });
  const save = element('button', 'Schedule post', { type: 'submit', id: 'post-later-save' });
  const status = element('p', '', { id: 'post-later-status', role: 'status', className: 'pin-error' });
  const note = element('p', `cronly.org posts it as you, from your SubEtha account, at Chicago time. A repeating post is the same post each time, so readers see it once. A file in a scheduled post is public from when it is uploaded. ${COST_NOTE}`, { className: 'media-hint' });
  const rows = { once: field('At', at), time: field('Time', time), days, cron: element('div', null, { className: 'post-later-cron' }) };
  rows.cron.append(field('Cron expression', cron, 'Minute, hour, day of month, month, day of week.'), ...(explain ? [explainButton] : []), explained);
  form.append(what, field('When', how), rows.once, rows.time, rows.days, rows.cron, save, status, note);
  ui.body.append(form);
  const show = () => {
    rows.once.hidden = how.value !== 'once';
    rows.time.hidden = !['day', 'week'].includes(how.value);
    rows.days.hidden = how.value !== 'week';
    rows.cron.hidden = how.value !== 'cron';
  };
  how.onchange = show;
  explainButton.onclick = async () => {
    explained.textContent = 'Asking cronly…';
    try { const result = await explain(cron.value.trim()); explained.textContent = result.explanation || 'cronly gave no explanation.'; }
    catch (error) { explained.textContent = error.message; }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    status.textContent = '';
    let value;
    try {
      if (how.value === 'once') {
        if (!at.value) throw new Error('Choose when to post it.');
        const ms = Date.parse(fromChicagoWall(at.value));
        if (ms < Date.now() + 60e3) throw new Error('Choose a time in the future.');
        value = { once: true, at: ms };
      } else {
        const repeat = how.value === 'cron' ? { cron: cron.value } : { every: how.value, time: time.value,
          days: [...days.querySelectorAll('input:checked')].map(input => Number(input.value)) };
        value = { once: false, repeat: how.value === 'cron' ? { cron: repeatCron(repeat) } : repeat, cron: repeatCron(repeat) };
      }
    } catch (error) { status.textContent = error.message; return; }
    save.disabled = true; status.textContent = 'Scheduling…';
    try { await onSave(value); ui.dialog.close(); }
    catch (error) { status.textContent = error.message; }
    finally { save.disabled = false; }
  };
  return { ...ui, open({ label }) {
    what.textContent = label; how.value = 'once'; at.value = ''; cron.value = ''; explained.textContent = ''; status.textContent = '';
    for (const box of days.querySelectorAll('input')) box.checked = false;
    show(); ui.open(); how.focus();
  } };
}

/**
 * Scheduled: Pedway's jobs on cronly, with Run now, Pause or Resume, and Cancel; and
 * notifications on this device. scheduler: src/scheduler.js; push: the kit's push or null.
 */
export function createScheduledPanel({ scheduler, push = null, confirm = cost => globalThis.confirm(`This costs ${usd(cost)} on cronly. Go ahead?`) }) {
  const ui = createDialog('Scheduled', { id: 'scheduled-dialog' });
  const connect = element('button', 'Connect to see what is scheduled', { type: 'button', id: 'scheduled-connect' });
  const list = element('ul', null, { id: 'scheduled-list', className: 'scheduled-list' });
  const empty = element('p', 'Nothing is scheduled. Reminders come from Remind me on an event or a pin, or here; posts from Post later in a channel.', { id: 'scheduled-empty', className: 'media-hint', hidden: '' });
  const status = element('p', '', { id: 'scheduled-status', role: 'status' });
  const notify = element('button', 'Notify me on this device', { type: 'button', id: 'scheduled-notify' });
  const notifyNote = element('p', '', { id: 'scheduled-notify-note', className: 'media-hint' });
  const remind = element('button', 'New reminder', { type: 'button', id: 'scheduled-remind' });
  ui.body.append(connect, remind, list, empty, status, element('h3', 'Notifications'), notify, notifyNote);
  let onRemind = () => {};

  const when = job => job.meta?.repeat ? repeatText(job.meta.repeat)
    : job.meta?.at ? `On ${chicagoText(job.meta.at, { dateStyle: 'medium', timeStyle: 'short' })}`
      : job.cron ? `On the schedule ${job.cron}` : 'Once';
  // A one-time run cronly did not send, in words; nothing for one that waits or went.
  const ONCE_STATES = { refused: 'cronly refused to send it (a changed job, funds or limits): cancel it and schedule it again.',
    needs_attention: 'cronly could not tell whether it was sent: check before you schedule it again.', cancelled: 'Cancelled.' };
  function row(job) {
    const li = element('li', null, { className: 'scheduled-item', 'data-job': job.name });
    const label = job.meta?.label || job.name;
    li.append(element('strong', `${job.kind === 'reminder' ? 'Reminder' : 'Post'}: ${label}`), element('p', `${when(job)}${job.enabled ? '' : ' (paused)'}`, { className: 'media-hint' }));
    if (ONCE_STATES[job.once?.state]) li.append(element('p', ONCE_STATES[job.once.state], { className: 'scheduled-once-state' }));
    const actions = element('div', null, { className: 'media-actions' });
    const act = (text, name, run, after) => {
      const button = element('button', text, { type: 'button', className: name, 'aria-label': `${text}: ${label}` });
      button.onclick = async () => {
        button.disabled = true; status.textContent = '';
        try { await run(); status.textContent = after; await refresh(); }
        catch (error) { status.textContent = error.message; button.disabled = false; }
      };
      actions.append(button);
    };
    act('Run now', 'scheduled-run', () => scheduler.runNow(job.name, { confirm }), `${label} runs now.`);
    // Pausing a job with one run would make cronly refuse that run, so only the others pause.
    if (!job.meta?.onceId) {
      if (job.enabled) act('Pause', 'scheduled-pause', () => scheduler.pause(job.name, { confirm }), `${label} is paused.`);
      else act('Resume', 'scheduled-resume', () => scheduler.resume(job.name, { confirm }), `${label} is on again.`);
    }
    act('Cancel', 'scheduled-cancel', () => scheduler.cancel(job.name, { confirm }), `${label} is cancelled.`);
    li.append(actions);
    return li;
  }
  async function refresh() {
    try {
      await scheduler.tidy({ confirm }).catch(() => 0);
      const jobs = await scheduler.list();
      list.replaceChildren(...jobs.map(row));
      empty.hidden = jobs.length > 0;
      connect.hidden = true;
      void quoteNotify();
    } catch (error) {
      list.replaceChildren(); empty.hidden = true;
      connect.hidden = false;
      status.textContent = error?.code === 'not_connected' ? '' : error.message;
    }
  }
  connect.onclick = async () => {
    connect.disabled = true;
    try { await scheduler.connect(); await refresh(); } catch (error) { status.textContent = error.message; } finally { connect.disabled = false; }
  };
  remind.onclick = () => { ui.dialog.close(); onRemind(); };
  function renderNotify() {
    if (!push) { notify.hidden = true; notifyNote.textContent = 'Notifications are not available here.'; return; }
    const state = push.status();
    notify.hidden = !state.supported || state.enabled;
    notifyNote.textContent = !state.supported ? 'This browser cannot show notifications for web apps.'
      : state.enabled ? 'Reminders notify this device.' : `Reminders can notify this device. ${state.note}`;
  }
  // The permission prompt must come from the click itself, so the price is asked for once connected.
  let quoted = null, quoting = false;
  async function quoteNotify() {
    if (!push || !push.status().supported || push.status().enabled || quoting) return;
    quoting = true;
    try { quoted = await push.quote(['reminders']).catch(() => null); }
    finally { quoting = false; }
  }
  notify.onclick = () => {
    if (!quoted) {
      if (!connect.hidden) { status.textContent = 'Connect first to turn on notifications.'; return; }
      status.textContent = quoting ? 'Getting the price of notifications…' : 'Getting the price of notifications — try again in a moment.';
      if (!quoting) void quoteNotify();
      return;
    }
    const cost = quoted.cost;
    push.enable({ names: ['reminders'], confirmedCost: cost })
      .then(() => { status.textContent = 'Reminders will notify this device.'; renderNotify(); })
      .catch(error => {
        if (error?.code === 'quote_required') { quoted = null; void quoteNotify(); }
        status.textContent = error.message;
      });
  };
  return { ...ui,
    set onRemind(callback) { onRemind = callback; },
    async open() {
      status.textContent = ''; connect.hidden = true; quoted = null; renderNotify(); ui.open();
      // Connected before in this browser: the list comes at once. Otherwise Connect asks first.
      if (scheduler.available && await scheduler.reconnect().catch(() => false)) await refresh();
      else { connect.hidden = !scheduler.available; empty.hidden = true; if (!scheduler.available) status.textContent = 'Scheduling is not available in this copy of Pedway Tools.'; }
    },
    refresh,
  };
}
