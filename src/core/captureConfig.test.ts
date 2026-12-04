import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {CAPTURE_INTERVAL_MS, PIPELINE_OPTIONS} from './captureConfig';
import {EVENT_GAP_MS} from './journalEvents';
import type {FrameSignature} from './frameScore';
import {KeyframePipeline} from '../services/keyframePipeline';

const SCENE_A: FrameSignature = {gray: Uint8Array.from([0]), histogram: [1, 0], sharpness: 0.02, width: 1, height: 1};
const SCENE_B: FrameSignature = {gray: Uint8Array.from([255]), histogram: [0, 1], sharpness: 0.02, width: 1, height: 1};

// The app's real settings and pipeline; only image analysis is replaced. Returns the request times that were kept.
async function keptTimes(frameCount: number, sceneAt: (index: number) => FrameSignature) {
  let index = 0;
  const pipeline = new KeyframePipeline({
    analyze: async () => sceneAt(index),
    discard: async () => {},
    save: async (uri, record) => ({...record, uri}),
    describe: async (record) => record,
    vlm: {loaded: false, judge: async () => { throw new Error('VLM gate is off'); }},
  }, PIPELINE_OPTIONS);
  const kept: number[] = [];
  for (; index < frameCount; index++) {
    const requestedAt = index * CAPTURE_INTERVAL_MS;
    const result = await pipeline.process(`frame-${index}`, {requestId: `id-${index}`, requestedAt, receivedAt: requestedAt + 1_000});
    if (result.kept) kept.push(requestedAt);
  }
  return kept;
}

test('an unchanged scene at the capture interval is mostly dropped, without splitting the journal event', async () => {
  const frames = (30 * 60_000) / CAPTURE_INTERVAL_MS; // 30 minutes of capture
  const kept = await keptTimes(frames, () => SCENE_A);
  // With maxGapMs at or below the capture interval, every one of these duplicates was kept.
  assert.ok(kept.length <= frames / 3, `kept ${kept.length} of ${frames} identical frames`);
  for (let i = 1; i < kept.length; i++) {
    assert.ok(kept[i]! - kept[i - 1]! <= EVENT_GAP_MS, `keyframes ${kept[i]! - kept[i - 1]!} ms apart would split the event`);
  }
});

test('a changing scene is still kept at every capture', async () => {
  const kept = await keptTimes(20, (index) => index % 2 ? SCENE_B : SCENE_A);
  assert.equal(kept.length, 20);
});

test('pocket capture uses the same interval as foreground capture', () => {
  const source = readFileSync(join(__dirname, '../../plugins/pocket-capture/android/PocketCaptureService.kt'), 'utf8');
  const match = /CAPTURE_INTERVAL_MS\s*=\s*([\d_]+)L/.exec(source);
  assert.ok(match, 'CAPTURE_INTERVAL_MS not found in PocketCaptureService.kt');
  assert.equal(Number(match[1]!.replaceAll('_', '')), CAPTURE_INTERVAL_MS);
});
