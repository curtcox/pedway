import test from 'node:test';
import assert from 'node:assert/strict';
import { errorOutcome, serviceName, openServices, SERVICES_CONFIG, POST_PRICE_LIMIT } from '../src/services.js';
import { validateServicesConfig, servicesGrants, ServiceError } from '../src/kit.js';
import { ulidAt } from '../src/channels.js';
import { config } from '../src/config.js';

test('Pedway asks for its own namespace on SubEtha and cronly, and HashBin uploads, within caps', () => {
  const services = validateServicesConfig(SERVICES_CONFIG, config);
  assert.deepEqual(servicesGrants(services), [
    { audience: 'cronly.org', actions: ['cronly:read', 'cronly:run', 'cronly:change'], resources: ['job:pedway--*', 'action:pedway--*'], limits: { spend_usd_per_month: 1 } },
    { audience: 'subetha.us', actions: ['subetha:publish', 'subetha:subscribe', 'subetha:notify', 'subetha:topics:setup'], resources: ['@me/pedway_*'], limits: { spend_usd_per_month: 1 } },
    { audience: 'hashbin.org', actions: ['hashbin:content:write'], limits: { spend_usd_per_month: 1 } },
  ]);
  // github.io is a shared host, so the site opts in on purpose.
  assert.equal(services.deployments['https://curtcox.github.io/pedway/'].dba, true);
  assert.equal(config.services, SERVICES_CONFIG);
});

test('send failures become outbox outcomes', () => {
  const error = code => new ServiceError(code, 'x');
  for (const code of ['not_connected', 'revoked', 'not_linked', 'no_handle', 'price']) assert.equal(errorOutcome(error(code)), 'connect', code);
  for (const code of ['payment_required', 'rate_limited', 'unavailable', 'network_error', 'budget', 'quote_required']) assert.equal(errorOutcome(error(code)), 'retry', code);
  for (const code of ['too_large', 'forbidden', 'invalid', 'namespace']) assert.equal(errorOutcome(error(code)), 'failed', code);
  assert.equal(errorOutcome(new Error('offline')), 'retry');
});

test('topics are named within Pedway’s namespace for the kit', () => {
  assert.equal(serviceName('@alice/pedway_p-w114824291'), 'p-w114824291');
  assert.equal(serviceName('@alice/pedway_profile'), 'profile');
  assert.throws(() => serviceName('@alice/other'), /not one of Pedway/);
});

test('ulidAt gives the smallest id for a moment, in order with real ids', () => {
  const id = ulidAt(Date.UTC(2026, 11, 7));
  assert.match(id, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.ok(ulidAt(1000) < ulidAt(2000));
  // Later than the 2024 ids the tests use, earlier than any id from 2030.
  assert.ok(id > '01JD5Z8W3V6X0M3K9Q2T4R7B99' && id < ulidAt(Date.UTC(2030, 0, 1)));
});

// A stand-in for Fragment Kit's services: it records what it was asked.
function fakeKit({ price = 0.0001 } = {}) {
  const calls = [];
  return { calls, available: true, reason: null, describe: () => ({ destinations: [], budget: { day: 0.25, month: 2 } }),
    async connect(options) { calls.push(['connect', options]); },
    async status() { return { connected: true }; }, disconnect() {}, async forget() {},
    subetha: {
      async whoami() { return 'me'; },
      async quote(operation, name, value) { calls.push(['quote', name, value]); return { cost: price }; },
      async send(name, value, options) { calls.push(['send', name, options]); return { id: '01JD5Z8W3V6X0M3K9Q2T4R7B91', duplicate: false }; },
    } };
}
const memory = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }; };

test('posts are priced, then sent within the price limit; dearer ones need a yes', async () => {
  const kit = fakeKit(), storage = memory();
  const services = await openServices({ config, storage, make: async () => kit });
  assert.equal(services.consented, false);
  assert.equal(await services.reconnect(), false, 'no connecting without consent');
  await services.connect();
  assert.equal(services.consented, true);
  const sent = await services.publish('@me/pedway_p-w1', { title: 'Pat: Note', message: '{"id":"x"}', content_type: 'application/json', tags: ['text'] });
  assert.equal(sent.id, '01JD5Z8W3V6X0M3K9Q2T4R7B91');
  assert.deepEqual(kit.calls.slice(1), [['quote', 'p-w1', { title: 'Pat: Note', message: '{"id":"x"}', tags: ['text'] }], ['send', 'p-w1', { confirmedCost: 0.0001 }]]);

  const dear = fakeKit({ price: POST_PRICE_LIMIT * 2 });
  const asking = await openServices({ config, storage, make: async () => dear });
  await assert.rejects(asking.publish('@me/pedway_p-w1', { message: '{}' }), error => error.code === 'price');
  await assert.rejects(asking.publish('@me/pedway_p-w1', { message: '{}' }, { confirm: async () => false }), error => error.code === 'price');
  assert.equal((await asking.publish('@me/pedway_p-w1', { message: '{}' }, { confirm: async () => true })).id, '01JD5Z8W3V6X0M3K9Q2T4R7B91');
  // Consent outlives the page: a new page connects without asking.
  assert.equal(await asking.reconnect(), true);
});

test('no services where the config has none', async () => {
  assert.equal(await openServices({ config: { ...config, services: undefined } }), null);
});

test('publishBlob quotes HashBin, asks confirmation for paid uploads, and publishes', async () => {
  const calls = [];
  const kit = {
    available: true, reason: null, describe: () => ({ destinations: [], budget: { day: 0.25, month: 2 } }),
    async connect() {}, async status() { return { connected: true }; }, disconnect() {}, async forget() {},
    hashbin: {
      limit: 1024 * 1024,
      async quote(op, data, opts) { calls.push(['quote', op, data.length, opts]); return { cost: 0.02, cid: 'cid123' }; },
      async publish(data, opts) { calls.push(['publish', data.length, opts]); return { cid: 'cid123', size: data.length, cost: 0.02, extended: false, expiresAt: null }; },
    },
  };
  const services = await openServices({ config, storage: memory(), make: async () => kit });
  const bytes = new Uint8Array([1, 2, 3, 4]);
  await assert.rejects(services.publishBlob(bytes, { contentType: 'image/jpeg', confirm: async () => false }), error => error.code === 'price');
  const published = await services.publishBlob(bytes, { contentType: 'image/jpeg', retentionMonths: 3, confirm: async () => true });
  assert.equal(published.cid, 'cid123');
  assert.deepEqual(calls.at(-1), ['publish', 4, { contentType: 'image/jpeg', retentionMonths: 3, confirmedCost: 0.02 }]);
});
