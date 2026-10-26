import assert from 'node:assert/strict';
import test from 'node:test';
import {describeKeyframe, type SceneDescriber} from './describeKeyframe';
import type {FrameDescription, KeyframeRecord} from './keyframeStore';

const record: KeyframeRecord = {uri: 'file:///saved.jpg', requestId: 'id', createdAt: 1, reason: 'first', visualNovelty: 1, description: {status: 'pending'}};
const scene = {place: 'room', activity: null, objects: ['table'], people: {count: 0, activity: null}};
const vlm: SceneDescriber = {loaded: true, modelName: 'test.gguf', describe: async () => scene};
const update = async (_uri: string, description: FrameDescription) => ({...record, description});

test('successful description is linked to original image and includes provenance', async () => {
  const saved = await describeKeyframe(record, vlm, update);
  assert.equal(saved.uri, record.uri);
  assert.equal(saved.description?.status, 'complete');
  if (saved.description?.status !== 'complete') throw new Error('not complete');
  assert.deepEqual(saved.description.scene, scene);
  assert.equal(saved.description.model, 'test.gguf');
  assert.equal(saved.description.schemaVersion, 1);
});

test('absent model and cancelled tasks preserve pending records', async () => {
  const never = async () => { throw new Error('must not write'); };
  assert.equal(await describeKeyframe(record, {...vlm, loaded: false}, never), record);
  assert.equal(await describeKeyframe(record, vlm, never, () => false), record);
});

test('failed inference is durable and retryable, complete records are skipped', async () => {
  const failed = await describeKeyframe(record, {...vlm, describe: async () => { throw new Error('invalid JSON'); }}, update);
  assert.equal(failed.description?.status, 'failed');
  const completed = await describeKeyframe(failed, vlm, update);
  assert.equal(completed.description?.status, 'complete');
  assert.equal(await describeKeyframe(completed, vlm, async () => { throw new Error('must skip'); }), completed);
});

test('storage error propagates rather than being mislabeled as a model failure', async () => {
  await assert.rejects(describeKeyframe(record, vlm, async () => { throw new Error('disk full'); }), /disk full/);
});
