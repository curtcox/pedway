// Opt-in services entry point. The ordinary kit entry never imports it.
import { validateServicesConfig, servicesDeployment, SERVICES, LEGACY_DBA_FRAME } from './config.js';
import { ServiceError } from './errors.js';
import { createDbaFrame, REQUEST_STATES } from './dba.js';
import { createTransport } from './transport.js';
import { createPaid } from './paid.js';
import { createCronly } from './cronly.js';
import { createSubetha } from './subetha.js';
import { createPush } from './push.js';
import { createHashbin } from './hashbin.js';
import { createBalances } from './balance.js';
import { createBudget } from '../ai/budget.js';
import { createStorage } from '../core/storage.js';

export { validateServicesConfig, servicesDeployment, DBA_FRAME, MANIFEST_DBA_FRAMES, LEGACY_DBA_FRAME, SERVICES, SHARED_HOSTS, isSharedHost } from './config.js';
export { ServiceError } from './errors.js';
export { createDbaFrame, FRAME_VERSION, FRAME_LIMITS, REQUEST_STATES } from './dba.js';
export { PUSH_MESSAGES, parseHandover } from './push.js';
export { createConnectPanel } from './ui/consent.js';
export { createJobsPanel } from './ui/jobs.js';
export { createMessagesPanel } from './ui/messages.js';

/** Grants requested from the frame: per-app namespaces, the app's actions, the monthly cap. */
export function servicesGrants(services) {
  const grants = [], cap = name => ({ spend_usd_per_month: services[name].budget?.month ?? services.budget.month });
  if (services.cronly) {
    const { namespaces, wholeAccount, actions } = services.cronly;
    grants.push({ audience: SERVICES.cronly.audience, actions: actions.map(a => `cronly:${a}`), ...(wholeAccount ? {} : { resources: namespaces.flatMap(ns => [`job:${ns}--*`, `action:${ns}--*`]) }), limits: cap('cronly') });
  }
  if (services.subetha) {
    const { namespaces, wholeAccount, actions } = services.subetha;
    // `account:read` names no topic, so a grant that holds it cannot list topic resources: it reaches every topic the account can.
    const resources = !wholeAccount ? namespaces.map(ns => `@me/${ns}_*`) : actions.includes('account:read') ? null : ['@me/*'];
    grants.push({ audience: SERVICES.subetha.audience, actions: actions.map(a => `subetha:${a}`), ...(resources ? { resources } : {}), limits: cap('subetha') });
  }
  // HashBin ignores resources; its grant always covers the whole HashBin account.
  if (services.hashbin) grants.push({ audience: SERVICES.hashbin.audience, actions: services.hashbin.actions.map(a => `hashbin:${a}`), limits: cap('hashbin') });
  return grants;
}

/** devicebasedauth.org refuses serialized manifests above 8 KiB. */
export const MANIFEST_LIMIT = 8 * 1024;
/** One composite consent; the issuer monitors the combined cap as well as each site caveat. */
export function servicesManifest(services, { name, purpose, origin }) {
  // Whole code points only, so a cut never leaves half a surrogate pair; never blank after trimming.
  const clean = (value, fallback, max) => { let out = ''; for (const c of String(value || '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim()) { if (out.length + c.length > max) break; out += c; } return out.trim() || fallback; };
  const manifest = { dba_app: 1, name: clean(name, 'Static web app', 100), origins: [origin],
    purpose: clean(purpose, 'Use the declared scheduling, messaging and publishing services for this app.', 1000),
    grants: servicesGrants(services).map(grant => ({ aud: grant.audience, actions: grant.actions, ...(grant.resources ? { resources: grant.resources } : {}), budget_usd_per_month: grant.limits.spend_usd_per_month })),
    budget_usd_per_month: services.budget.month };
  if (new TextEncoder().encode(JSON.stringify(manifest)).length > MANIFEST_LIMIT) throw new ServiceError('config', 'Invalid services configuration: the app manifest exceeds 8 KiB; shorten the purpose or the namespaces.');
  return manifest;
}

export async function createServices({ config, type, href, budget: suppliedBudget, storage: suppliedStorage, document = globalThis.document, location = globalThis.location,
  navigator = globalThis.navigator, Notification = globalThis.Notification, PushManager = globalThis.PushManager, attach, now, frameTimeout } = {}) {
  void type;
  const services = validateServicesConfig(config?.services, config);
  if (!services) return null;
  // Creation does no network work and creates no frame.
  const deployment = servicesDeployment(services, href ?? location?.href);
  const reason = !deployment ? 'Services are not enabled for this deployment.' : !deployment.dba ? 'Services are off on this shared recovery address. Open the app at its own address to use them.' : null;
  const storage = suppliedStorage ?? createStorage({ prefix: config.storagePrefix });
  const budget = suppliedBudget ?? createBudget({ total: Number.MAX_SAFE_INTEGER, day: services.budget.day, month: services.budget.month, storage, key: 'services:budget', label: 'Services' });
  const manifest = () => servicesManifest(services, { name: config.name, purpose: services.purpose ?? config.description, origin: location?.origin ?? new URL(href ?? deployment.base).origin });
  const frame = createDbaFrame({ frameUrl: services.dba.frame, document, location, attach, timeout: frameTimeout });
  let balances = null;
  const transport = createTransport({ frame, onBalance: (service, value) => balances?.observe(service, value) });
  const paid = createPaid({ budget, ...(now ? { now } : {}) });
  balances = createBalances({ transport, paid, allowed: Object.keys(SERVICES).filter(name => services[name]?.actions.includes('account:read')) });
  const available = !reason;
  const cronly = available && services.cronly ? createCronly({ transport, paid, config: services.cronly }) : null;
  const subetha = available && services.subetha ? createSubetha({ transport, paid, config: services.subetha, storage }) : null;
  const hashbin = available && services.hashbin ? createHashbin({ transport, paid, config: services.hashbin }) : null;
  const push = subetha && services.subetha.push ? createPush({ transport, paid, subetha, config: services.subetha, storage, appName: config.name, navigator, Notification, PushManager }) : null;
  let destroyed = false;
  const live = () => { if (destroyed) throw new ServiceError('closed', 'Services are closed.'); };
  const unavailable = () => new ServiceError('unavailable', reason);
  const client = {
    available, reason, deployment: deployment ? { ...deployment } : null, budget, cronly, subetha, hashbin, push,
    /** What the consent dialog shows before anything is sent. */
    describe() {
      const destinations = [];
      if (services.cronly) destinations.push({ service: 'cronly', origin: SERVICES.cronly.origin, namespaces: [...services.cronly.namespaces], actions: [...services.cronly.actions],
        names: (services.cronly.wholeAccount ? 'every job on your cronly account' : services.cronly.namespaces.map(ns => `jobs named ${ns}--…`).join(', ')) + (services.cronly.actions.includes('account:read') ? ', and the account balance' : '') });
      if (services.subetha) destinations.push({ service: 'subetha', origin: SERVICES.subetha.origin, namespaces: [...services.subetha.namespaces], actions: [...services.subetha.actions],
        names: services.subetha.wholeAccount ? (services.subetha.actions.includes('account:read') ? 'every topic your subetha account can reach, and the account balance' : 'every topic on your subetha account') : services.subetha.namespaces.map(ns => `topics @you/${ns}_…`).join(', ') });
      if (services.hashbin) destinations.push({ service: 'hashbin', origin: SERVICES.hashbin.origin, namespaces: [], actions: [...services.hashbin.actions],
        names: 'your whole HashBin account (HashBin access cannot be limited to names)' + (services.hashbin.actions.includes('account:read') ? ', and the account balance' : '') });
      return { available, reason, manifest: available ? manifest() : null, via: new URL(services.dba.frame).origin, destinations, budget: { ...services.budget }, sharedOrigin: Boolean(deployment?.shared), push: push ? services.subetha.push.notification : null,
        balances: Object.keys(SERVICES).filter(name => services[name]?.actions.includes('account:read')) };
    },
    async status() {
      live();
      const frameStatus = await frame.status();
      return { available, reason, connected: REQUEST_STATES.includes(frameStatus.state), frame: frameStatus, created: frame.created, budget: { caps: budget.caps, spent: budget.spent() } };
    },
    /** From a user action, after the consent dialog. Creates the frame on first use. */
    async connect({ consented } = {}) {
      live();
      if (!available) throw unavailable();
      if (consented !== true) throw new ServiceError('consent', 'Review where requests go and allow them first.');
      // Explicit old frame URLs keep their original protocol; never silently try another route.
      if (services.dba.frame === LEGACY_DBA_FRAME) return frame.connect(servicesGrants(services), config.name);
      return frame.connectManifest(manifest());
    },
    /** Last balance each site reported on an ordinary reply; free, may be stale or absent. */
    balances() { live(); return balances.lastKnown(); },
    /** One metered account-summary read; needs that site's `account:read`. */
    balance(service, options) { live(); if (!available) return Promise.reject(unavailable()); return balances.read(service, options); },
    disconnect() { frame.disconnect(); },
    async forget() { live(); if (!available) throw unavailable(); return frame.forget(); },
    quote(operation, ...args) {
      live();
      if (typeof operation === 'string' && operation.startsWith('cronly.') && cronly) return cronly.quote(operation, ...args);
      if (operation === 'subetha.send' && subetha) return subetha.quote(operation, ...args);
      if (operation === 'subetha.push.enable' && push) return push.quote(...args);
      if (typeof operation === 'string' && operation.startsWith('hashbin.') && hashbin) return hashbin.quote(operation, ...args);
      return Promise.reject(new ServiceError('invalid', 'Unknown or disabled paid operation.'));
    },
    destroy() { destroyed = true; frame.destroy(); },
  };
  return Object.freeze(client);
}
