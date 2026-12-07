// Reminders and scheduled posts through Fragment Kit's cronly client (docs/services-plan.md,
// E2 and E3). cronly keeps the jobs; this browser keeps what it needs to show them (a label,
// the time a one-time job is for), so a job made elsewhere still lists by its name.
import { ServiceError } from './kit.js';
import { POST_PRICE_LIMIT } from './services.js';
import { jobName, parseJobName, publishAction, jobDefinition } from './reminders.js';

const KEY = 'scheduled';
/** A one-time job is tidied away this long after its time, once cronly shows it ran. */
const TIDY_AFTER_MS = 5 * 60e3;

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
    if (quote.cost > POST_PRICE_LIMIT && !(await confirm?.(quote.cost))) throw new ServiceError('price', `This costs $${quote.cost.toFixed(4)} on cronly, more than Pedway spends without asking.`);
    return call(...args, { confirmedCost: quote.cost });
  }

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
      await paid('cronly.actions.save', client.actions.save, [name, action], confirm);
      await paid('cronly.jobs.save', client.jobs.save, [name, jobDefinition(name, cron, { once })], confirm);
      remember(name, { label: String(label ?? '').slice(0, 120), once, ...(at ? { at } : {}), ...(repeat ? { repeat } : {}), topic, created: now() });
      return name;
    },
    /** Pedway's jobs on cronly, newest first, each with what this browser knows of it. */
    async list() {
      const metas = read();
      const jobs = (await cronly().jobs.list()).filter(job => parseJobName(job.name));
      return jobs.map(job => ({ ...job, ...parseJobName(job.name), meta: metas[job.name] ?? null }))
        .sort((a, b) => (b.meta?.created ?? 0) - (a.meta?.created ?? 0));
    },
    async cancel(name, { confirm = null } = {}) {
      try { await paid('cronly.jobs.remove', cronly().jobs.remove, [name], confirm); }
      catch (error) { if (error?.code !== 'not_found') throw error; }
      forget(name);
    },
    pause(name, { confirm = null } = {}) { return paid('cronly.jobs.pause', cronly().jobs.pause, [name], confirm); },
    resume(name, { confirm = null } = {}) { return paid('cronly.jobs.resume', cronly().jobs.resume, [name], confirm); },
    runNow(name, { confirm = null } = {}) { return paid('cronly.run', cronly().run, [name, {}], confirm); },
    /** Removes one-time jobs that have run (cronly has no run-at schedules yet). Resolves how many went. */
    async tidy({ confirm = null } = {}) {
      let removed = 0;
      for (const [name, meta] of Object.entries(read())) {
        if (!meta?.once || !Number.isFinite(meta.at) || now() < meta.at + TIDY_AFTER_MS) continue;
        try {
          const { items } = await cronly().runs.list({ job: name });
          if (!items.some(run => run.status === 'success')) continue;
          await this.cancel(name, { confirm });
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
