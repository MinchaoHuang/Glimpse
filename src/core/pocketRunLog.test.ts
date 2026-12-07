import assert from 'node:assert/strict';
import test from 'node:test';
import {summarizePocketRun} from './pocketRunSummary';
import {runEndReason, runLogLine, runLogName} from './pocketRunLog';

test('iOS run logs use the Android file name and are read by the shared summary', () => {
  const t0 = new Date(2026, 11, 6, 9, 5, 7).getTime();
  assert.equal(runLogName(t0, 'pocket-session-abcdef0123456789'), '20261206-090507-23456789.jsonl');
  const lines = [
    runLogLine('start', t0, {session: 's', transfer: 'ble', intervalMs: 30_000, platform: 'ios'},
      {phoneBattery: 80, phoneCharging: false, phoneThermal: 0}, {level: 90, charging: false}),
    runLogLine('photo', t0 + 32_000, {requestId: 'a', requestedAt: t0 + 30_000, receivedAt: t0 + 32_000, bytes: 9000, method: 'ble', kept: true},
      {phoneBattery: 80, phoneCharging: false, phoneThermal: 1}, {level: null, charging: false}),
    runLogLine('end', t0 + 1_800_000, {reason: runEndReason({limitReached: false, fault: null, exiting: false}), photos: 1},
      {phoneBattery: 75, phoneCharging: false, phoneThermal: 0}, {level: 84, charging: false}),
  ];
  assert.equal(JSON.parse(lines[1]!).glassesBattery, undefined, 'an unknown level is left out, not logged as null');
  const summary = summarizePocketRun(lines.join('\n'));
  assert.equal(summary.photos, 1);
  assert.equal(summary.transfer, 'ble');
  assert.equal(summary.endReason, 'stopped by user');
  assert.deepEqual(summary.transferMs, {median: 2_000, p90: 2_000, max: 2_000});
  assert.deepEqual(summary.phoneBattery, {start: 80, end: 75, perHour: 10, charging: false});
  assert.deepEqual(summary.glassesBattery, {start: 90, end: 84, perHour: 12, charging: false});
  assert.equal(summary.phoneThermalMax, 1);
});

test('end reasons follow the Android order of precedence', () => {
  assert.equal(runEndReason({limitReached: true, fault: 'x', exiting: true}), 'run limit');
  assert.equal(runEndReason({limitReached: false, fault: 'Glasses disconnected', exiting: true}), 'fault: Glasses disconnected');
  assert.equal(runEndReason({limitReached: false, fault: null, exiting: true}), 'pocket mode exited');
  assert.equal(runEndReason({limitReached: false, fault: null, exiting: false}), 'stopped by user');
});
