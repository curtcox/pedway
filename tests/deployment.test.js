import test from 'node:test';
import assert from 'node:assert/strict';
import { CAPABILITIES, capabilitiesOf, ifCan } from '../src/deployment.js';

test('the site can do everything, and a self-contained copy nothing that contacts another server', () => {
  assert.ok(Object.values(CAPABILITIES).every(Boolean));
  assert.ok(Object.values(capabilitiesOf(true)).every(value => value === false));
  assert.deepEqual(Object.keys(capabilitiesOf(true)), Object.keys(CAPABILITIES));
});

test('ifCan makes a thing only where the copy has the capability', () => {
  let made = 0;
  const make = () => ({ made: ++made });
  assert.equal(ifCan('channels', make, capabilitiesOf(true)), null);
  assert.equal(made, 0, 'nothing is made, so nothing is contacted');
  assert.deepEqual(ifCan('channels', make, capabilitiesOf(false)), { made: 1 });
  assert.deepEqual({ id: 1, ...ifCan('channels', make, capabilitiesOf(true)) }, { id: 1 }, 'its handlers are left out');
  assert.throws(() => ifCan('chanels', make), /Unknown capability: chanels/);
});
