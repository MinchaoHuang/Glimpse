import assert from 'node:assert/strict';
import test from 'node:test';
import {KeyframePipeline} from './keyframePipeline';
import type {KeyframeRecord} from './keyframeStore';

function fixture() {
  let sharpness = 0.02;
  let pixel = 0;
  let keep = true;
  let judgeError = false;
  let saveError = false;
  let describeCount = 0;
  let judgeCount = 0;
  const saved: KeyframeRecord[] = [];
  const discarded: string[] = [];
  const pipeline = new KeyframePipeline({
    analyze: async () => ({gray: Uint8Array.from([pixel]), histogram: pixel ? [0, 1] : [1, 0], sharpness, width: 1, height: 1}),
    discard: async (uri) => { discarded.push(uri); },
    save: async (uri, record) => {
      if (saveError) throw new Error('disk full');
      const result = {...record, uri: `saved-${uri}`}; saved.push(result); return result;
    },
    describe: async (record) => { describeCount++; return record; },
    vlm: {loaded: true, judge: async () => {
      judgeCount++;
      if (judgeError) throw new Error('bad JSON');
      return {keep, reason: 'decision', confidence: 0.9};
    }},
  }, {maxGapMs: 30_000, minimumSharpness: 0.002, noveltyThreshold: 0.18, useVlmGate: true});
  const process = (time: number, active = () => true) => pipeline.process('received', {requestId: `id-${time}`, requestedAt: time, receivedAt: time + 20}, active);
  return {process, saved, discarded, sharpness: (v: number) => { sharpness = v; }, pixel: (v: number) => { pixel = v; },
    keep: (v: boolean) => { keep = v; }, judgeError: () => { judgeError = true; }, saveError: () => { saveError = true; },
    counts: () => ({describeCount, judgeCount})};
}

test('first and max-gap frames cannot bypass quality gate', async () => {
  const f = fixture();
  f.sharpness(0);
  assert.equal((await f.process(1)).kept, false);
  f.sharpness(0.02);
  assert.equal((await f.process(2)).kept, true);
  f.sharpness(0);
  assert.equal((await f.process(40_000)).kept, false);
  f.sharpness(0.02);
  assert.equal((await f.process(41_000)).kept, true);
  assert.equal(f.saved.length, 2);
  assert.equal(f.discarded.length, 4);
});

test('unchanged frame is dropped until max gap; only kept frames are described', async () => {
  const f = fixture();
  await f.process(100);
  assert.equal((await f.process(200)).kept, false);
  assert.equal((await f.process(30_100)).kept, true);
  assert.deepEqual(f.counts(), {describeCount: 2, judgeCount: 0});
  assert.equal(f.saved[0]?.createdAt, 100);
  assert.equal(f.saved[0]?.receivedAt, 120);
  assert.equal(f.saved[0]?.timestampSource, 'phone-request');
});

test('VLM rejection does not advance the keyframe reference', async () => {
  const f = fixture();
  await f.process(100);
  f.pixel(255); f.keep(false);
  assert.equal((await f.process(200)).kept, false);
  f.keep(true);
  assert.equal((await f.process(300)).kept, true);
  assert.deepEqual(f.counts(), {describeCount: 2, judgeCount: 2});
});

test('VLM failure retains a visual candidate; cancelled processing does not save', async () => {
  const f = fixture();
  await f.process(100);
  f.pixel(255); f.judgeError();
  assert.equal((await f.process(200)).kept, true);
  assert.match(f.saved[1]!.reason, /VLM check failed/);
  assert.equal((await f.process(300, () => false)).kept, false);
  assert.equal(f.saved.length, 2);
});

test('storage failure always cleans received photo', async () => {
  const f = fixture(); f.saveError();
  await assert.rejects(f.process(1), /disk full/);
  assert.deepEqual(f.discarded, ['received']);
});
