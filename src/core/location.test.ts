import assert from 'node:assert/strict';
import test from 'node:test';
import {locationAt} from './location';
const fix = {latitude: 30, longitude: -97, accuracyM: 12, timestamp: 100_000};
test('GPS snapshot records age and precision without inventing a location', () => {
  assert.equal(locationAt(null, 100_000).status, 'unavailable');
  assert.deepEqual(locationAt(fix, 105_000), {status: 'available', fix, ageMs: 5000});
  assert.equal(locationAt(fix, 131_000).status, 'stale');
  assert.equal(locationAt(fix, 90_000).status, 'stale');
  assert.equal(locationAt({...fix, accuracyM: 101}, 105_000).status, 'inaccurate');
  assert.equal(locationAt({...fix, latitude: NaN}, 105_000).status, 'unavailable');
});
