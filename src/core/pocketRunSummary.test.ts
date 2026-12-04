import assert from 'node:assert/strict';
import test from 'node:test';
import {formatPocketRunSummary, summarizePocketRun} from './pocketRunSummary';

const T0 = Date.UTC(2026, 11, 4, 9, 0);
const line = (value: object) => JSON.stringify(value);

// One hour at 30 s, one 90 s stall, glasses draining 1% every 3 photos, ended by a disconnect.
function hourLog() {
  const rows = [line({event: 'start', t: T0, transfer: 'auto', intervalMs: 30_000, phoneBattery: 90, phoneCharging: false, phoneTempC: 30.5, phoneThermal: 0, glassesBattery: 100, glassesCharging: false})];
  let time = T0;
  for (let i = 0; i < 117; i++) {
    time += i === 50 ? 90_000 : 30_000;
    rows.push(line({event: 'photo', t: time + 2_000, requestedAt: time, receivedAt: time + 2_000, bytes: 150_000, method: 'auto',
      phoneBattery: 90 - Math.floor(i / 12), phoneCharging: false, phoneTempC: 30.5 + i / 20, phoneThermal: i > 100 ? 1 : 0,
      glassesBattery: 100 - Math.floor(i / 3), glassesCharging: false}));
  }
  rows.push(line({event: 'end', t: T0 + 3_600_000, reason: 'fault: Glasses disconnected', photos: 117, phoneBattery: 80, glassesBattery: 61}));
  return rows.join('\n') + '\n';
}

test('summarizes duration, end reason, capture regularity and battery drain', () => {
  const summary = summarizePocketRun(hourLog());
  assert.equal(summary.durationMs, 3_600_000);
  assert.equal(summary.endReason, 'fault: Glasses disconnected');
  assert.equal(summary.photos, 117);
  assert.deepEqual(summary.intervalMs, {median: 30_000, p90: 30_000, max: 90_000});
  assert.equal(summary.longGaps, 1);
  assert.deepEqual(summary.transferMs, {median: 2_000, p90: 2_000, max: 2_000});
  assert.deepEqual(summary.phoneBattery, {start: 90, end: 80, perHour: 10, charging: false});
  assert.deepEqual(summary.glassesBattery, {start: 100, end: 61, perHour: 39, charging: false});
  assert.equal(summary.phoneTempC?.start, 30.5);
  assert.equal(summary.phoneThermalMax, 1);
  const text = formatPocketRunSummary(summary);
  assert.match(text, /\(1 h 0 min\)/);
  assert.match(text, /Glasses battery: 100% → 61% \(39\.0%\/h\)/);
  assert.match(text, /worst thermal status light/);
});

test('a log cut off mid-write still summarizes up to the last complete line', () => {
  const rows = hourLog().trim().split('\n').slice(0, 41);
  const cut = rows.join('\n') + '\n{"event":"photo","t":';
  const summary = summarizePocketRun(cut);
  assert.equal(summary.photos, 40);
  assert.equal(summary.skippedLines, 1);
  assert.match(summary.endReason, /^no end record/);
  assert.equal(summary.endedAt, JSON.parse(rows.at(-1)!).t);
});

test('charging during a run is flagged instead of reported as a drain rate', () => {
  const log = [
    line({event: 'start', t: T0, phoneBattery: 50, phoneCharging: true}),
    line({event: 'end', t: T0 + 3_600_000, reason: 'stopped by user', phoneBattery: 60, phoneCharging: true}),
  ].join('\n');
  const summary = summarizePocketRun(log);
  assert.equal(summary.phoneBattery?.charging, true);
  assert.match(formatPocketRunSummary(summary), /Phone battery: 50% → 60% \(charging during the run/);
});
