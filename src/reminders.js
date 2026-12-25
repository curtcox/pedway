// Reminders and scheduled posts on cronly (docs/services-plan.md, E2 and E3). Each is one
// cronly job and one action of the same name in Pedway's namespace: the action POSTs a fixed
// SubEtha message to https://subetha.us/ with the job's own devicebasedauth.org proof
// ({{dba.subetha.us}}), so no SubEtha token is ever made; the job says when. cronly jobs
// take no input, so a job cannot fill in one shared action. Pure functions, shared by tests.
import { TIME_ZONE, toChicagoWall, chicagoText } from './chicago-time.js';
import { KIND_NAMES } from './media.js';
import { PLACED_GEOHASH, TOPIC, TOPIC_PREFIX } from './identifiers.js';

/** How long before the time a reminder fires. */
export const LEADS = Object.freeze([
  { key: '0', ms: 0, label: 'At the time' },
  { key: '15m', ms: 15 * 60e3, label: '15 minutes before' },
  { key: '1h', ms: 3600e3, label: 'An hour before' },
  { key: '1d', ms: 86400e3, label: 'A day before' },
]);
/** A reminder message older than this past its due time is a stray firing (a one-time job a year on) and is ignored. */
export const STALE_MS = 2 * 86400e3;
const ID = /^[a-z0-9]{1,40}$/;
export const DAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

/** Job and action names, short (the kit adds pedway--): 'r-<id>' for reminders, 'p-<id>' for posts. */
export function jobName(kind, id) {
  if (!['r', 'p'].includes(kind) || !ID.test(id)) throw new Error('A schedule needs a kind and a lower-case id.');
  return `${kind}-${id}`;
}
/** 'r-abc' → { kind: 'reminder', id: 'abc' }; null for names Pedway did not make. */
export function parseJobName(name) {
  const match = /^(?:pedway--)?([rp])-([a-z0-9]{1,40})$/.exec(String(name));
  return match ? { kind: match[1] === 'r' ? 'reminder' : 'post', id: match[2] } : null;
}

/** The cron expression for one moment, in Chicago time: it fires once a year, and the app removes it once it ran. */
export function onceCron(ms) {
  const wall = toChicagoWall(ms);   // 2026-12-12T11:45
  const [, month, day, hour, minute] = /^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(wall).map(Number);
  return `${minute} ${hour} ${day} ${month} *`;
}
/**
 * The cron expression for a repeat: { every: 'day', time: '08:30' }, { every: 'week', days: [1, 3], time }
 * (0 is Sunday), or { cron } as typed (cronly checks it and explains it).
 */
export function repeatCron(repeat) {
  if (repeat?.cron !== undefined) {
    const cron = String(repeat.cron).trim().replace(/\s+/g, ' ');
    if (!/^\S+( \S+){4}$/.test(cron)) throw new Error('A cron expression has five fields: minute, hour, day of month, month and day of week.');
    return cron;
  }
  const match = /^(\d{2}):(\d{2})$/.exec(repeat?.time ?? '');
  if (!match) throw new Error('Choose a time of day.');
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  if (hour > 23 || minute > 59) throw new Error('Choose a time of day.');
  if (repeat.every === 'day') return `${minute} ${hour} * * *`;
  if (repeat.every === 'week') {
    const days = [...new Set(repeat.days ?? [])].filter(day => Number.isInteger(day) && day >= 0 && day <= 6).sort();
    if (!days.length) throw new Error('Choose at least one day of the week.');
    return `${minute} ${hour} * * ${days.join(',')}`;
  }
  throw new Error('Choose how often it repeats.');
}

/**
 * The SubEtha message a reminder sends: a readable title and body for ordinary clients and
 * push, and JSON Pedway reads back. due: when the thing happens (ms); text: what it is;
 * at: a geohash to fly to; link: a map fragment to open.
 */
export function reminderContent({ text, due, at = null, link = null, place = null }) {
  const what = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!what) throw new Error('A reminder needs something to remind you of.');
  if (!Number.isFinite(due)) throw new Error('A reminder needs a time.');
  const when = toChicagoWall(due).replace('T', ' ');
  const body = { pedway: 'reminder', v: 1, text: what, due: new Date(due).toISOString(), ...(at ? { at } : {}), ...(link ? { link } : {}), ...(place ? { place: String(place).slice(0, 80) } : {}) };
  return { title: `Reminder: ${what}`.slice(0, 200), message: JSON.stringify(body), tags: ['reminder'], priority: 4, readable: `${what}${place ? ` at ${place}` : ''}, ${when}` };
}

/** What a reminder about a media item or post says: its note's first line, at its spot, at its time when that is still ahead. */
export function reminderFor(item, now = Date.now()) {
  const line = (item.text ?? '').split('\n').find(value => value.trim());
  const due = Date.parse(item.time);
  return { text: line?.replace(/[#*_`>[\]]/g, '').trim().slice(0, 120) || KIND_NAMES[item.kind], at: item.at, ...(due > now + 3600e3 ? { due } : {}) };
}

/** A reminder that arrived, in words: 'Reminder: Lunch at Block 37, Sat 12:00 PM.' */
export function reminderText({ text, place, due }) {
  return `Reminder: ${text}${place ? ` at ${place}` : ''}, ${chicagoText(due, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`;
}

/** A reminder message back as { id, text, due (ms), at, link, place }, or null; stale when long past due. */
export function decodeReminder(message, { now = Date.now() } = {}) {
  if (!message || typeof message.message !== 'string') return null;
  let body;
  try { body = JSON.parse(message.message); } catch { return null; }
  if (!body || body.pedway !== 'reminder' || body.v !== 1 || typeof body.text !== 'string') return null;
  const due = Date.parse(body.due);
  if (!Number.isFinite(due)) return null;
  return { id: message.id, text: body.text.slice(0, 120), due, at: typeof body.at === 'string' && PLACED_GEOHASH.test(body.at) ? body.at : null,
    link: typeof body.link === 'string' && body.link.startsWith('#') ? body.link : null, place: typeof body.place === 'string' ? body.place.slice(0, 80) : null,
    stale: now - due > STALE_MS };
}

/**
 * The cronly action that sends one SubEtha message: topic is the full '@handle/pedway_…' name,
 * content { title, message, tags, priority } as SubEtha takes it.
 */
export function publishAction(topic, { title, message, tags, priority }) {
  const name = TOPIC.exec(topic)?.[2] ?? '';
  if (!name.startsWith(TOPIC_PREFIX) || name === TOPIC_PREFIX) throw new Error('A scheduled message goes to one of your Pedway topics.');
  const body = JSON.stringify({ topic, ...(title ? { title } : {}), message, ...(tags?.length ? { tags } : {}), ...(priority ? { priority } : {}) });
  if (body.length > 32768) throw new Error('This message is too long to schedule.');
  return { type: 'http', method: 'POST', url: 'https://subetha.us/', headers: { Authorization: '{{dba.subetha.us}}', 'Content-Type': 'application/json' },
    body, timeout_seconds: 15, success_status: [[200, 299]] };
}

/** A job: once (missed runs once, so a phone asleep at the time still gets it) or repeating. */
export function jobDefinition(name, cron, { once = false } = {}) {
  return { action: name, cron, timezone: TIME_ZONE, overlap: 'skip', missed: once ? 'run_once' : 'skip', retries: 1, enabled: true };
}

/** When a reminder fires: the time less its lead. Throws when that has passed. */
export function fireTime(due, leadKey, now = Date.now()) {
  const lead = LEADS.find(value => value.key === leadKey) ?? LEADS[0];
  const at = due - lead.ms;
  if (at <= now + 60e3) throw new Error('That reminder would go off in the past. Choose a later time or a shorter lead.');
  return at;
}

/** "Every day at 8:30 AM", "Every Mon, Wed at 6:00 PM", for a repeat the app made. */
export function repeatText(repeat) {
  if (repeat?.cron !== undefined) return `On the schedule ${repeat.cron}`;
  const [hour, minute] = repeat.time.split(':').map(Number);
  const clock = `${((hour + 11) % 12) + 1}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
  return repeat.every === 'day' ? `Every day at ${clock}` : `Every ${[...repeat.days].sort().map(day => DAYS[day]).join(', ')} at ${clock}`;
}
