// Reminders and posts sent later through cronly (docs/services-plan.md, E): their dialogs,
// saving their jobs, and showing the reminders that arrive.
import { element } from './kit.js';
import { topicName } from './channels.js';
import { HANDLE, REMINDERS } from './identifiers.js';
import { newMediaId } from './media.js';
import { reminderContent, decodeReminder, reminderText, onceCron } from './reminders.js';
import { createScheduler } from './scheduler.js';
import { createRemindDialog, createPostLaterDialog, createScheduledPanel } from './schedule-dialogs.js';
import { TIME_ZONE } from './chicago-time.js';
import { usd } from './text.js';
import { getHandle, setHandle } from './viewer-settings.js';

/** say(text, ...nodes) writes in the status bar; onShow({ link, at }) opens where a reminder points. */
export function createSchedule({ services, storagePrefix, say, onShow }) {
  const scheduler = createScheduler({ services, storagePrefix });
  const confirm = async cost => globalThis.confirm(`This costs ${usd(cost)} on cronly. Go ahead?`);
  /** This viewer's SubEtha handle, asking the frame when it is not known yet (from a click). */
  async function ensureHandle() {
    await scheduler.connect();
    if (getHandle()) return getHandle();
    const handle = await services.whoami();
    if (!HANDLE.test(handle ?? '')) throw new Error('Link devicebasedauth.org to your SubEtha account first: open a channel and Connect to post.');
    setHandle(handle);
    return handle;
  }
  const remindDialog = createRemindDialog({
    async onSave({ text, due, fire, at, link, place }) {
      const handle = await ensureHandle();
      const { readable, ...content } = reminderContent({ text, due, at, link, place });
      await scheduler.save({ kind: 'r', id: newMediaId(), topic: topicName(handle, REMINDERS), content, cron: onceCron(fire), once: true, label: text, at: fire }, { confirm });
      say(`Reminder saved: ${readable}.`);
    },
  });
  let later = null;   // the post being scheduled: { post, resolve }
  const settle = done => { const waiting = later; later = null; waiting?.resolve(done); };
  const laterDialog = createPostLaterDialog({
    explain: cron => services.cronly.explainCron(cron, { timezone: TIME_ZONE }),
    async onSave({ once, at, repeat, cron }) {
      const { post } = later;
      await ensureHandle();
      await scheduler.save({ kind: 'p', id: post.id, topic: post.topic, content: post.content, cron: once ? onceCron(at) : cron, once, label: post.label,
        ...(once ? { at } : { repeat }) }, { confirm });
      settle(true);
    },
  });
  laterDialog.dialog.addEventListener('close', () => settle(false));
  const panel = createScheduledPanel({ scheduler, push: services.push ?? null, confirm });
  panel.onRemind = () => remindDialog.open({});

  /** A reminder that arrived: said in the status bar, with Show to go to its place or open its map. */
  function show(reminder) {
    if (!reminder || reminder.stale) return;
    const button = element('button', 'Show', { type: 'button', id: 'reminder-show' });
    button.onclick = () => onShow(reminder);
    say(`${reminderText(reminder)} `, ...(reminder.link || reminder.at ? [button] : []));
  }
  // A tapped notification hands over the topic and id; the page reads the message itself.
  services.push?.onOpen(async ({ name, id }) => {
    if (name !== REMINDERS) return;
    try {
      await scheduler.reconnect();
      show(decodeReminder(await services.subetha.get(name, id)));
      await services.subetha.ack(name, id, { via: 'webpush' }).catch(() => {});
    } catch (error) { say(`Could not read the reminder: ${error.message}`); }
  });

  return {
    /** Remind me: { text, due?, at?, link?, place? }. */
    remind(options) { remindDialog.open(options); },
    /** Post later: resolves whether the post { id, topic, content, label } was scheduled. */
    postLater(post) { return new Promise(resolve => { later = { post, resolve }; laterDialog.open({ label: post.label }); }); },
    /** The Scheduled panel. */
    open() { return panel.open(); },
    /** Shows reminders sent since this browser last looked, where it has connected before (no new question). */
    async check() {
      if (!getHandle() || !services.subetha) return;
      try {
        if (!(await scheduler.reconnect())) return;
        for (const message of await services.subetha.poll([REMINDERS])) show(decodeReminder(message));
      } catch { /* offline or not linked: they wait on SubEtha */ }
    },
  };
}
