import assert from 'node:assert/strict';
import test from 'node:test';
import {formatPocketRunSummary, summarizePocketRun} from './pocketRunSummary';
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
  assert.equal(summary.backgroundPhotos, null, 'logs without app state do not claim anything about the background');
});

test('iOS logs count the photos received while the app was in the background', () => {
  const t0 = Date.UTC(2026, 11, 6, 9);
  const photo = (i: number, appState: string) => runLogLine('photo', t0 + i * 30_000,
    {requestId: String(i), requestedAt: t0 + i * 30_000, receivedAt: t0 + i * 30_000 + 5_000, appState}, null, null);
  const log = [
    runLogLine('start', t0, {intervalMs: 30_000, appState: 'active'}, null, null),
    photo(1, 'active'), runLogLine('appState', t0 + 40_000, {appState: 'background'}, null, null),
    photo(2, 'background'), runLogLine('error', t0 + 95_000, {message: 'Camera disconnected', appState: 'background'}, null, null),
    photo(3, 'background'), photo(4, 'active'),
  ].join('\n');
  const summary = summarizePocketRun(log);
  assert.equal(summary.skippedErrors, 1);
  assert.match(formatPocketRunSummary(summary), /Failed photos skipped \(run continued\): 1/);
  assert.equal(summary.backgroundPhotos, 2);
  assert.equal(summary.photos, 4);
  assert.match(formatPocketRunSummary(summary), /Photos received in the background \(phone locked or app switched away\): 2 of 4/);
});

test('end reasons follow the Android order of precedence', () => {
  assert.equal(runEndReason({limitReached: true, fault: 'x', exiting: true}), 'run limit');
  assert.equal(runEndReason({limitReached: false, fault: 'Glasses disconnected', exiting: true}), 'fault: Glasses disconnected');
  assert.equal(runEndReason({limitReached: false, fault: null, exiting: true}), 'pocket mode exited');
  assert.equal(runEndReason({limitReached: false, fault: null, exiting: false}), 'stopped by user');
});
