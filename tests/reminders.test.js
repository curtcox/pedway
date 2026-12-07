import test from 'node:test';
import assert from 'node:assert/strict';
import { jobName, parseJobName, onceCron, repeatCron, repeatText, reminderContent, decodeReminder, publishAction, jobDefinition, fireTime, STALE_MS } from '../src/reminders.js';
import { createScheduler } from '../src/scheduler.js';
import { POST_PRICE_LIMIT } from '../src/services.js';

const DUE = Date.parse('2026-12-12T12:00:00-06:00');

test('jobs are named in Pedway’s namespace, and only those are read back', () => {
  assert.equal(jobName('r', 'm1abc'), 'r-m1abc');
  assert.throws(() => jobName('r', 'M1'), /lower-case/);
  assert.throws(() => jobName('x', 'm1'), /kind/);
  assert.deepEqual(parseJobName('pedway--p-m1abc'), { kind: 'post', id: 'm1abc' });
  assert.deepEqual(parseJobName('r-m1'), { kind: 'reminder', id: 'm1' });
  assert.equal(parseJobName('pedway--other'), null);
});

test('one time is a Chicago date-and-time cron; repeats are daily, weekly or typed', () => {
  assert.equal(onceCron(DUE - 15 * 60e3), '45 11 12 12 *');
  // Summer time: still the Chicago clock.
  assert.equal(onceCron(Date.parse('2026-07-04T21:30:00-05:00')), '30 21 4 7 *');
  assert.equal(repeatCron({ every: 'day', time: '08:30' }), '30 8 * * *');
  assert.equal(repeatCron({ every: 'week', days: [5, 1, 1], time: '18:05' }), '5 18 * * 1,5');
  assert.equal(repeatCron({ cron: '  0  9 * * 1-5 ' }), '0 9 * * 1-5');
  assert.throws(() => repeatCron({ every: 'week', days: [], time: '18:00' }), /at least one day/);
  assert.throws(() => repeatCron({ every: 'day', time: '25:00' }), /time of day/);
  assert.throws(() => repeatCron({ cron: '0 9 * *' }), /five fields/);
  assert.equal(repeatText({ every: 'week', days: [5, 1], time: '18:05' }), 'Every Mon, Fri at 6:05 PM');
  assert.equal(repeatText({ every: 'day', time: '00:15' }), 'Every day at 12:15 AM');
});

test('a reminder fires its lead before the time, never in the past', () => {
  const now = DUE - 86400e3 * 3;
  assert.equal(fireTime(DUE, '1h', now), DUE - 3600e3);
  assert.equal(fireTime(DUE, '0', now), DUE);
  assert.throws(() => fireTime(DUE, '1d', DUE - 3600e3), /in the past/);
});

test('reminders are readable messages Pedway reads back, and a stray firing a year on is stale', () => {
  const content = reminderContent({ text: ' Lunch  on the Pedway ', due: DUE, at: 'dp3wq08p0', link: '#v1.abc', place: "Macy's" });
  assert.equal(content.title, 'Reminder: Lunch on the Pedway');
  assert.deepEqual(content.tags, ['reminder']);
  const read = decodeReminder({ id: '01JD5Z8W3V6X0M3K9Q2T4R7B1C', message: content.message }, { now: DUE - 3600e3 });
  assert.deepEqual(read, { id: '01JD5Z8W3V6X0M3K9Q2T4R7B1C', text: 'Lunch on the Pedway', due: DUE, at: 'dp3wq08p0', link: '#v1.abc', place: "Macy's", stale: false });
  assert.equal(decodeReminder({ id: 'x', message: content.message }, { now: DUE + STALE_MS + 1 }).stale, true);
  assert.equal(decodeReminder({ id: 'x', message: JSON.stringify({ pedway: 'reminder', v: 1, text: 'x', due: 'soon' }) }), null);
  assert.equal(decodeReminder({ id: 'x', message: JSON.stringify({ pedway: 'reminder', v: 1, text: 'x', due: new Date(DUE).toISOString(), link: 'https://evil.example/' }) }).link, null);
  assert.throws(() => reminderContent({ text: ' ', due: DUE }), /something/);
});

test('the action posts one fixed message with the job’s own proof; jobs keep Chicago time', () => {
  const action = publishAction('@me/pedway_reminders', { title: 'Reminder: x', message: '{}', tags: ['reminder'], priority: 4 });
  assert.deepEqual(action.headers, { Authorization: '{{dba.subetha.us}}', 'Content-Type': 'application/json' });
  assert.equal(action.url, 'https://subetha.us/');
  assert.deepEqual(JSON.parse(action.body), { topic: '@me/pedway_reminders', title: 'Reminder: x', message: '{}', tags: ['reminder'], priority: 4 });
  assert.throws(() => publishAction('@me/other', { message: '{}' }), /Pedway topics/);
  assert.deepEqual(jobDefinition('r-m1', '45 11 12 12 *', { once: true }),
    { action: 'r-m1', cron: '45 11 12 12 *', timezone: 'America/Chicago', overlap: 'skip', missed: 'run_once', retries: 1, enabled: true });
  assert.equal(jobDefinition('p-m1', '0 9 * * *').missed, 'skip');
});

// A stand-in for the kit's cronly client: every paid call needs the quoted cost.
function fakeCronly({ price = 0.001, runs = {} } = {}) {
  const calls = [], jobs = new Map(), quoted = new Map();
  const paid = operation => async (...args) => {
    const options = args.pop();
    assert.equal(options.confirmedCost, quoted.get(operation), `${operation} is confirmed at its quote`);
    calls.push([operation, ...args]);
    if (operation === 'cronly.jobs.save') jobs.set(args[0], args[1]);
    if (operation === 'cronly.jobs.remove') jobs.delete(args[0]);
    return {};
  };
  return { calls, jobs, client: {
    async quote(operation) { quoted.set(operation, price); return { cost: price }; },
    actions: { save: paid('cronly.actions.save') },
    jobs: { save: paid('cronly.jobs.save'), remove: paid('cronly.jobs.remove'), pause: paid('cronly.jobs.pause'), resume: paid('cronly.jobs.resume'),
      async list() { return [...jobs].map(([name, value]) => ({ name, cron: value.cron, enabled: true, runtime: null })).concat([{ name: 'other', cron: '* * * * *' }]); } },
    run: paid('cronly.run'),
    runs: { async list({ job }) { return { items: runs[job] ?? [] }; } },
  } };
}
const memory = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }; };

test('the scheduler saves an action and a job, lists them with their labels, and tidies one-time jobs that ran', async () => {
  const fake = fakeCronly({ runs: { 'r-m1': [{ status: 'success' }] } });
  let time = DUE - 86400e3;
  const scheduler = createScheduler({ services: { available: true, cronly: fake.client }, storage: memory(), now: () => time });
  const content = reminderContent({ text: 'Lunch', due: DUE });
  await scheduler.save({ kind: 'r', id: 'm1', topic: '@me/pedway_reminders', content, cron: onceCron(DUE), once: true, label: 'Lunch', at: DUE });
  await scheduler.save({ kind: 'p', id: 'm2', topic: '@me/pedway_p-w114824291', content: { message: '{}' }, cron: '0 9 * * *', label: 'Morning post', repeat: { every: 'day', time: '09:00' } });
  assert.deepEqual(fake.calls.map(call => call.slice(0, 2)), [['cronly.actions.save', 'r-m1'], ['cronly.jobs.save', 'r-m1'], ['cronly.actions.save', 'p-m2'], ['cronly.jobs.save', 'p-m2']]);
  const listed = await scheduler.list();
  assert.deepEqual(listed.map(job => [job.name, job.kind, job.meta.label]), [['r-m1', 'reminder', 'Lunch'], ['p-m2', 'post', 'Morning post']]);
  // Not yet: its time has not passed.
  assert.equal(await scheduler.tidy(), 0);
  time = DUE + 10 * 60e3;
  assert.equal(await scheduler.tidy(), 1);
  assert.deepEqual([...fake.jobs.keys()], ['p-m2']);
  assert.deepEqual(Object.keys(scheduler.remembered()), ['p-m2']);
});

test('a dear save asks first, and a no stops it before anything is saved', async () => {
  const fake = fakeCronly({ price: POST_PRICE_LIMIT * 3 });
  const scheduler = createScheduler({ services: { available: true, cronly: fake.client }, storage: memory() });
  const save = options => scheduler.save({ kind: 'r', id: 'm1', topic: '@me/pedway_reminders', content: { message: '{}' }, cron: '0 9 * * *', label: 'x' }, options);
  await assert.rejects(save({ confirm: async () => false }), error => error.code === 'price');
  assert.equal(fake.calls.length, 0);
  await save({ confirm: async () => true });
  assert.equal(fake.calls.length, 2);
  await assert.rejects(createScheduler({ services: null, storage: memory() }).list(), /cronly/);
});
