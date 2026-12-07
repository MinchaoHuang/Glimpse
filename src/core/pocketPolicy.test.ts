import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {POCKET_IDLE_LIMIT_MS, POCKET_RUN_LIMIT_MS} from './captureConfig';
import {PocketPolicy, idleExpired, runLimitReached} from './pocketPolicy';

// The same press sequence as tests/pocket-native/PocketPolicyTest.java, so both platforms behave alike.
test('button presses bind, start and stop capture exactly as on Android', () => {
  const p = new PocketPolicy();
  assert.equal(p.press('camera', 'short', 1, 2000), false);
  p.phase = 'binding';
  assert.equal(p.press('unknown', 'short', 2, 4000), false);
  assert.equal(p.press('camera', 'long', 3, 6000), false);
  assert.equal(p.press('camera', 'short', 4, 8000), false);
  assert.equal(p.phase, 'armed');
  assert.equal(p.button, 'camera');
  assert.equal(p.press('camera', 'short', 4, 10000), false, 'repeated delivery');
  assert.equal(p.press('camera', 'short', 5, 8500), false, 'bounce');
  assert.equal(p.press('power', 'short', 6, 12000), false);
  assert.equal(p.press('camera', 'short', 7, 14000), true);
  assert.equal(p.phase, 'capturing');
  assert.equal(p.press('camera', 'long', 8, 16000), false);
  assert.equal(p.press('camera', 'short', 9, 18000), true);
  assert.equal(p.phase, 'stopping');
  assert.equal(p.press('camera', 'short', 10, 20000), false, 'cannot overlap the last photo');
  assert.equal(p.phase, 'stopping');
  p.phase = 'armed';
  assert.equal(p.press('camera', 'short', 11, 22000), true);
  p.phase = 'faulted';
  assert.equal(p.press('camera', 'short', 12, 24000), false);
  assert.equal(p.phase, 'faulted');
});

test('run and idle limits match Android and never end a capture early', () => {
  assert.equal(runLimitReached(0, 30 * 60_000), false);
  assert.equal(runLimitReached(0, POCKET_RUN_LIMIT_MS - 1), false);
  assert.equal(runLimitReached(0, POCKET_RUN_LIMIT_MS), true);
  assert.equal(idleExpired('capturing', 0, 10 * POCKET_IDLE_LIMIT_MS), false);
  assert.equal(idleExpired('stopping', 0, 10 * POCKET_IDLE_LIMIT_MS), false);
  assert.equal(idleExpired('armed', 0, POCKET_IDLE_LIMIT_MS), false);
  assert.equal(idleExpired('armed', 0, POCKET_IDLE_LIMIT_MS + 1), true);
  assert.equal(idleExpired('binding', 0, POCKET_IDLE_LIMIT_MS + 1), true);

  const java = readFileSync(join(__dirname, '../../plugins/pocket-capture/android/PocketPolicy.java'), 'utf8');
  const javaConstant = (name: string) => {
    const match = new RegExp(`${name}\\s*=\\s*([\\dL_ *]+);`).exec(java);
    assert.ok(match, `${name} not found in PocketPolicy.java`);
    return match[1]!.split('*').reduce((product, part) => product * Number(part.trim().replace(/[L_]/g, '')), 1);
  };
  assert.equal(javaConstant('RUN_LIMIT_MS'), POCKET_RUN_LIMIT_MS);
  assert.equal(javaConstant('IDLE_LIMIT_MS'), POCKET_IDLE_LIMIT_MS);
});
