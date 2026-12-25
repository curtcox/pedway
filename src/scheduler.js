// Reminders and scheduled posts through Fragment Kit's cronly client (docs/services-plan.md,
// E2 and E3). cronly keeps the jobs; this browser keeps what it needs to show them (a label,
// the time a one-time job is for), so a job made elsewhere still lists by its name.
// Something that happens once within cronly's 30 days is a job with no schedule and one
// one-time run (cronly's docs/one-shot-runs.md); further ahead, a yearly schedule that is
// removed once it ran.
import { ServiceError } from './kit.js';
import { POST_PRICE_LIMIT } from './services.js';
import { jobName, parseJobName, publishAction, jobDefinition } from './reminders.js';
import { usd } from './text.js';

const KEY = 'scheduled';
/** A one-time job is tidied away this long after its time, once cronly shows it ran. */
const TIDY_AFTER_MS = 5 * 60e3;
/** cronly runs a job once at most 30 days ahead; an hour's margin covers a slow dialog. */
export const ONCE_HORIZON_MS = 30 * 86400e3 - 3600e3;
/** One-time run states that end it without a run; 'refused' and 'needs_attention' stay listed for the person to see. */
const UNRUN = ['cancelled'];

/**
 * services: src/services.js's (null where there are none). storage keeps labels, under
 * config.storagePrefix. confirm(cost) asks before a save dearer than POST_PRICE_LIMIT.
 */
export function createScheduler({ services, storagePrefix = 'pedway', storage = globalThis.localStorage, now = () => Date.now() }) {
  const key = `${storagePrefix}.${KEY}`;
  const read = () => { try { const value = JSON.parse(storage?.getItem(key) ?? '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; } };
  const write = value => { try { storage?.setItem(key, JSON.stringify(value)); } catch {} };
  const remember = (name, meta) => write({ ...read(), [name]: meta });
  const forget = name => { const value = read(); delete value[name]; write(value); };
  const cronly = () => {
    const client = services?.cronly;
    if (!client) throw new ServiceError('unavailable', 'Scheduling needs cronly.org, which this copy of Pedway Tools cannot reach.');
    return client;
  };
  /** Quotes operation(args), asks when dear, then calls it with the confirmed cost. */
  async function paid(operation, call, args, confirm) {
    const quote = await cronly().quote(operation, ...args);
    if (quote.sufficient === false) throw new ServiceError('payment_required', 'Your cronly balance is too low for this. Add funds at cronly.org, then try again.');
    // A one-time run's quote prices scheduling; the run itself is charged when it goes, at most executionCost.
    const total = quote.cost + (quote.executionCost ?? 0);
    if (total > POST_PRICE_LIMIT && !(await confirm?.(total))) throw new ServiceError('price', `This costs ${usd(total)} on cronly, more than Pedway spends without asking.`);
    return call(...args, { confirmedCost: quote.cost });
  }
  async function removeJob(name, confirm) {
    try { await paid('cronly.jobs.remove', cronly().jobs.remove, [name], confirm); }
    catch (error) { if (error?.code !== 'not_found') throw error; }
    forget(name);
  }
  const oneShot = (once, at) => once && Number.isFinite(at) && at - now() <= ONCE_HORIZON_MS && Boolean(services?.cronly?.once);

  return {
    get available() { return Boolean(services?.available && services.cronly); },
    /** Connects without asking anything new; false where this browser never agreed. */
    async reconnect() { return Boolean(services?.available) && services.reconnect(); },
    /** Connects, from a click: asks devicebasedauth.org the first time. */
    async connect() { if (!(await services.reconnect())) await services.connect(); },
    /**
     * Saves one schedule: kind 'r' (a reminder) or 'p' (a post); topic its full SubEtha
     * topic; content the message; cron and once; label and, for once, at (ms) for tidying.
     */
    async save({ kind, id, topic, content, cron, once = false, label, at = null, repeat = null }, { confirm = null } = {}) {
      const name = jobName(kind, id), client = cronly();
      const action = publishAction(topic, content);
      const single = oneShot(once, at);
      await paid('cronly.actions.save', client.actions.save, [name, action], confirm);
      await paid('cronly.jobs.save', client.jobs.save, [name, jobDefinition(name, single ? null : cron, { once })], confirm);
      const meta = { label: String(label ?? '').slice(0, 120), once, ...(at ? { at } : {}), ...(repeat ? { repeat } : {}), topic, created: now() };
      if (single) {
        let run;
        try { run = await paid('cronly.once.schedule', client.once.schedule, [name, { at: new Date(at).toISOString() }], confirm); }
        catch (error) {
          // A job with no schedule and no run does nothing; leave nothing behind.
          await removeJob(name, confirm).catch(() => {});
          throw error;
        }
        meta.onceId = run.id;
      }
      remember(name, meta);
      return name;
    },
    /** Pedway's jobs on cronly, newest first, each with what this browser knows of it. */
    async list() {
      const metas = read();
      const client = cronly();
      const jobs = (await client.jobs.list()).filter(job => parseJobName(job.name));
      const listed = await Promise.all(jobs.map(async job => {
        const meta = metas[job.name] ?? null;
        // A one-time run's state: whether it waits, went, or cronly refused it.
        const run = meta?.onceId && client.once ? await client.once.get(job.name, meta.onceId).catch(() => null) : null;
        return { ...job, ...parseJobName(job.name), meta, once: run };
      }));
      return listed.sort((a, b) => (b.meta?.created ?? 0) - (a.meta?.created ?? 0));
    },
    async cancel(name, { confirm = null } = {}) {
      const meta = read()[name], client = cronly();
      if (meta?.onceId) {
        try { await paid('cronly.once.cancel', client.once.cancel, [name, meta.onceId], confirm); }
        catch (error) {
          if (error?.code === 'conflict') throw new ServiceError('conflict', 'It is already on its way: cronly started it, so it can no longer be cancelled.');
          if (error?.code !== 'not_found') throw error;
        }
      }
      await removeJob(name, confirm);
    },
    pause(name, { confirm = null } = {}) { return paid('cronly.jobs.pause', cronly().jobs.pause, [name], confirm); },
    resume(name, { confirm = null } = {}) { return paid('cronly.jobs.resume', cronly().jobs.resume, [name], confirm); },
    runNow(name, { confirm = null } = {}) { return paid('cronly.run', cronly().run, [name, {}], confirm); },
    /**
     * Removes one-time jobs that have run, or whose one-time run was cancelled. One cronly
     * refused, or that needs attention, stays listed. Resolves how many went.
     */
    async tidy({ confirm = null } = {}) {
      let removed = 0;
      for (const [name, meta] of Object.entries(read())) {
        if (!meta?.once || !Number.isFinite(meta.at) || now() < meta.at + TIDY_AFTER_MS) continue;
        try {
          if (meta.onceId) {
            const state = (await cronly().once.get(name, meta.onceId)).state;
            if (UNRUN.includes(state)) { await removeJob(name, confirm); removed++; continue; }
            if (state !== 'dispatched') continue;
          }
          const { items } = await cronly().runs.list({ job: name });
          if (!items.some(run => run.status === 'success')) continue;
          await removeJob(name, confirm);
          removed++;
        } catch (error) {
          if (error?.code === 'not_found') { forget(name); continue; }
          throw error;
        }
      }
      return removed;
    },
    /** What this browser remembers, for tests and the Scheduled list offline. */
    remembered() { return read(); },
  };
}
