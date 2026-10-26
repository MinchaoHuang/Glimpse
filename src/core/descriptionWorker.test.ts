import assert from 'node:assert/strict';
import test from 'node:test';
import {DescriptionWorker} from './descriptionWorker';
import type {KeyframeRecord} from './keyframeRepository';
const record = (id: string): KeyframeRecord => ({uri: id, requestId: id, createdAt: 1, reason: 'test', visualNovelty: 1, description: {status: 'pending'}});
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test('worker persists failure once, continues next frame, retries failed only on request', async () => {
  let rows = [record('a'), record('b')];
  const attempts: string[] = [];
  const worker = new DescriptionWorker({
    list: async () => rows, available: () => true, onBusy: () => {}, onError: (error) => { throw error; },
    describe: async (row) => {
      attempts.push(row.uri);
      return {...row, description: {status: 'failed', error: 'bad model', attemptedAt: 2}};
    },
    onResult: (result) => { rows = rows.map((row) => row.uri === result.uri ? result : row); },
  });
  await worker.start();
  assert.equal(attempts.length, 2);
  await worker.start();
  assert.equal(attempts.length, 2);
  await worker.start(true);
  assert.equal(attempts.length, 4);
});

test('stop invalidates current task and never processes the next frame', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const attempts: string[] = [];
  const worker = new DescriptionWorker({
    list: async () => [record('a'), record('b')], available: () => true, onBusy: () => {}, onError: () => {}, onResult: () => {},
    describe: async (row, active) => { attempts.push(row.uri); await gate; assert.equal(active(), false); return row; },
  });
  const run = worker.start();
  await tick();
  worker.stop(); finish(); await run;
  assert.equal(attempts.length, 1);
  assert.equal(worker.busy, false);
});

test('a newly saved frame is picked up while previous inference is in flight', async () => {
  let rows = [record('a')];
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const seen: string[] = [];
  const worker = new DescriptionWorker({
    list: async () => rows, available: () => true, onBusy: () => {}, onError: () => {},
    onResult: (result) => { rows = rows.filter((row) => row.uri !== result.uri); },
    describe: async (row) => { seen.push(row.uri); if (row.uri === 'a') await gate; return row; },
  });
  const run = worker.start(); await tick();
  rows.push(record('b')); void worker.start(); finish(); await run;
  assert.deepEqual(seen, ['a', 'b']);
});
