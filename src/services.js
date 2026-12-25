// Pedway's SubEtha and cronly accounts, through Fragment Kit's services (docs/services-plan.md, D).
// Every credentialed call goes through the devicebasedauth.org frame the kit makes: the page
// never holds a token. Reading other people's public channels does not come here: it needs
// no account and goes straight to SubEtha (src/subetha.js).
import { createServices, ServiceError, DBA_FRAME } from './kit.js';
import { parseTopic } from './channels.js';
import { PROFILE } from './identifiers.js';
import { usd } from './text.js';

/** Where services may run: the site itself, and the local servers the tests and `npm run serve` use. */
export const DEPLOYMENTS = Object.freeze({
  'https://curtcox.github.io/pedway/': { dba: true },
  'http://127.0.0.1:8000/': { dba: true }, 'http://localhost:8000/': { dba: true },
  'http://127.0.0.1:8001/': { dba: true }, 'http://localhost:8001/': { dba: true },
});
/** What a public channel's policy is: anyone reads it for 30 days; reading costs its owner at most 10¢ a day and $1 a month. */
export const PUBLIC_TOPIC = Object.freeze({ publicRead: true, retentionSeconds: 30 * 86400, dailyCap: 0.1, monthlyCap: 1 });
/** config.services for Fragment Kit (src/config.js). */
export const SERVICES_CONFIG = Object.freeze({
  dba: { frame: DBA_FRAME },
  subetha: { routes: ['dba'], namespaces: ['pedway'], actions: ['publish', 'subscribe', 'notify', 'topics:setup'], push: { notification: 'text' }, budget: { month: 1 } },
  cronly: { routes: ['dba'], namespaces: ['pedway'], actions: ['read', 'run', 'change'], budget: { month: 1 } },
  hashbin: { routes: ['dba'], actions: ['content:write'], retentionMonths: 3, budget: { month: 1 } },
  deployments: DEPLOYMENTS,
  budget: { day: 0.25, month: 2 },
  purpose: 'Post to place channels, share maps and pins, upload files to HashBin, and send yourself reminders.',
});
/**
 * A post or profile priced at or under this (USD) goes without asking each time: connecting
 * approves it, and devicebasedauth.org's monthly cap bounds the total. A dearer one waits
 * for the person to confirm its price.
 */
export const POST_PRICE_LIMIT = 0.01;
const CONSENT_KEY = 'services-consented';

/**
 * What to do with an outbox entry after a failed send (src/channel-store.js's outcomes):
 * 'connect' when the frame needs a click, 'retry' when it may go later, 'failed' for good.
 */
export function errorOutcome(error) {
  const code = error?.code ?? null;
  if (['not_connected', 'revoked', 'enrollment_expired', 'consent_declined', 'unauthorized', 'not_granted', 'not_linked', 'no_handle', 'price'].includes(code)) return 'connect';
  if (['payment_required', 'rate_limited', 'unavailable', 'network_error', 'aborted', 'timeout', 'budget', 'gate_pending', 'gate_timeout', 'frame', 'http', 'quote_required'].includes(code)) return 'retry';
  if (['too_large', 'forbidden', 'invalid', 'namespace', 'forbidden_action', 'conflict', 'not_found'].includes(code)) return 'failed';
  return 'retry';
}

/** The name a topic has within Pedway's namespace, for the kit: '@me/pedway_p-w1' → 'p-w1'. */
export function serviceName(topic) {
  const parsed = parseTopic(topic);
  if (!parsed) throw new ServiceError('namespace', 'That is not one of Pedway’s topics.');
  return parsed.kind === PROFILE ? PROFILE : parsed.channel;
}

/**
 * Pedway's view of the kit's services, or null where there are none (a self-contained copy,
 * or an address services are not enabled for). storage keeps whether the person consented.
 */
export async function openServices({ config, type, storage = globalThis.localStorage, make = createServices, href } = {}) {
  if (!config?.services) return null;
  const kit = await make({ config, type, ...(href ? { href } : {}) });
  if (!kit) return null;
  const consented = () => { try { return storage?.getItem(`${config.storagePrefix}.${CONSENT_KEY}`) === 'yes'; } catch { return false; } };
  const remember = value => { try { storage?.setItem(`${config.storagePrefix}.${CONSENT_KEY}`, value ? 'yes' : 'no'); } catch {} };
  let connected = false;
  return {
    kit, available: kit.available, reason: kit.reason,
    get cronly() { return kit.cronly; }, get subetha() { return kit.subetha; }, get hashbin() { return kit.hashbin; }, get push() { return kit.push; },
    get connected() { return connected; },
    /** True once this browser has agreed to connect: later connects answer without a new question. */
    get consented() { return consented(); },
    /** What the person agrees to: the sites, what each can reach, and the caps. */
    describe() { return kit.describe(); },
    /** From a click (the first time, after the person read describe()). */
    async connect() {
      if (!kit.available) throw new ServiceError('unavailable', kit.reason);
      await kit.connect({ consented: true });
      remember(true); connected = true;
      return true;
    },
    /** Connects without asking anything new: only where the person agreed before. */
    async reconnect() {
      if (connected) return true;
      if (!consented() || !kit.available) return false;
      await kit.connect({ consented: true });
      connected = true;
      return true;
    },
    async status() { const value = await kit.status(); connected = value.connected; return value; },
    disconnect() { kit.disconnect(); connected = false; },
    async forget() { await kit.forget(); remember(false); connected = false; },
    whoami() { return kit.subetha.whoami(); },
    /**
     * Sends one SubEtha message to a Pedway topic (its full name, any handle: the kit names it
     * from this account's handle). Quoted first; a price over POST_PRICE_LIMIT is refused as
     * 'price' unless confirm(cost) says yes. Resolves { id, duplicate }.
     */
    async publish(topic, { title, message, tags }, { confirm = null } = {}) {
      const name = serviceName(topic), value = { ...(title ? { title } : {}), message, ...(tags?.length ? { tags } : {}) };
      const quote = await kit.subetha.quote('subetha.send', name, value);
      if (quote.cost > POST_PRICE_LIMIT && !(await confirm?.(quote.cost))) {
        throw new ServiceError('price', `This post would cost ${usd(quote.cost)}, more than Pedway sends without asking.`);
      }
      return kit.subetha.send(name, value, { confirmedCost: quote.cost });
    },
    /** Whether Pedway may open its topics to readers itself (topics:setup was asked for). */
    get canOpenTopics() { return Boolean(kit.subetha?.setPolicy) && config.services.subetha?.actions?.includes('topics:setup'); },
    /**
     * Opens one of this account's channel or profile topics to everyone (PUBLIC_TOPIC), free.
     * Resolves false where Pedway may not; throws what SubEtha said when it refused.
     */
    async openTopic(topic) {
      if (!this.canOpenTopics) return false;
      const policy = await kit.subetha.setPolicy(serviceName(topic), PUBLIC_TOPIC);
      return policy.publicRead === true;
    },
    /**
     * Publishes bytes, text or a Blob to HashBin through devicebasedauth.org (up to 1 MiB).
     * Quoted first; if cost > 0, confirm(cost, info) must say yes (or cost <= POST_PRICE_LIMIT
     * when confirm is omitted). Resolves { cid, size, expiresAt, cost, extended }.
     */
    async publishBlob(data, { contentType = 'application/octet-stream', retentionMonths = 3, confirm = null } = {}) {
      if (!kit.hashbin) throw new ServiceError('unavailable', 'HashBin uploads through devicebasedauth.org are not enabled.');
      const payload = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
      const quote = await kit.hashbin.quote('hashbin.publish', payload, { contentType, retentionMonths });
      if (quote.cost > 0) {
        if (confirm) {
          if (!(await confirm(quote.cost, { cid: quote.cid, size: typeof payload === 'string' ? new TextEncoder().encode(payload).length : payload.length, retentionMonths }))) {
            throw new ServiceError('price', 'The file was not published: cancelled before paying on HashBin.');
          }
        } else if (quote.cost > POST_PRICE_LIMIT) {
          throw new ServiceError('price', `Uploading to HashBin would cost ${usd(quote.cost)}, more than Pedway sends without asking.`);
        }
      }
      return kit.hashbin.publish(payload, { contentType, retentionMonths, confirmedCost: quote.cost });
    },
  };
}
