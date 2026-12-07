import assert from 'node:assert/strict';
import test from 'node:test';
import {createKeyframeRepository, type KeyframeFiles} from './keyframeRepository';

function fixture(root = 'root/') {
  const files = new Map<string, string>([['source.jpg', 'jpeg-bytes']]);
  let failCommit = false;
  const fs: KeyframeFiles = {
    makeDirectoryAsync: async () => {},
    getInfoAsync: async (uri) => ({exists: files.has(uri)}),
    readAsStringAsync: async (uri) => { if (!files.has(uri)) throw new Error('missing'); return files.get(uri)!; },
    writeAsStringAsync: async (uri, value) => { files.set(uri, value); },
    copyAsync: async ({from, to}) => { if (!files.has(from)) throw new Error('missing'); files.set(to, files.get(from)!); },
    moveAsync: async ({from, to}) => {
      if (to === `${root}index.json` && failCommit) throw new Error('disk failure');
      if (!files.has(from)) throw new Error('missing');
      files.set(to, files.get(from)!); files.delete(from);
    },
    deleteAsync: async (uri) => { files.delete(uri); },
  };
  return {files, repo: createKeyframeRepository(fs, root), failCommit: () => { failCommit = true; }};
}
const record = (id: number) => ({createdAt: id, requestId: `id-${id}`, reason: 'first', visualNovelty: 1});

test('photos saved by an earlier iOS install can be shown and deleted after the container moves', async () => {
  const before = 'file:///Application/OLD/Documents/mentra-keyframes/';
  const after = 'file:///Application/NEW/Documents/mentra-keyframes/';
  const f = fixture(after);
  f.files.set(`${after}1-id-1.jpg`, 'jpeg-bytes');
  f.files.set(`${after}index.json`, JSON.stringify([{...record(1), uri: `${before}1-id-1.jpg`}]));
  const [loaded] = await f.repo.loadKeyframes();
  assert.equal(loaded?.uri, `${after}1-id-1.jpg`);
  await f.repo.saveKeyframe('source.jpg', record(2));
  assert.deepEqual(JSON.parse(f.files.get(`${after}index.json`)!).map((row: {uri: string}) => row.uri),
    [`${after}2-id-2.jpg`, `${after}1-id-1.jpg`]);
  await f.repo.deleteKeyframe(loaded!.uri);
  assert.equal(f.files.has(`${after}1-id-1.jpg`), false);
  assert.deepEqual((await f.repo.loadKeyframes()).map((row) => row.requestId), ['id-2']);
});

test('concurrent writes do not overwrite each other and new records are pending', async () => {
  const {repo} = fixture();
  await Promise.all([repo.saveKeyframe('source.jpg', record(1)), repo.saveKeyframe('source.jpg', record(2))]);
  const records = await repo.loadKeyframes();
  assert.deepEqual(records.map((row) => row.requestId), ['id-2', 'id-1']);
  assert.equal(records[0]?.description?.status, 'pending');
});

test('description updates survive repository reload and preserve photo metadata', async () => {
  const {repo} = fixture();
  const saved = await repo.saveKeyframe('source.jpg', record(1));
  await repo.updateDescription(saved.uri, {status: 'failed', error: 'timeout', attemptedAt: 3});
  const [loaded] = await repo.loadKeyframes();
  assert.equal(loaded?.createdAt, 1);
  assert.equal(loaded?.description?.status, 'failed');
});

test('failed index commit preserves previous index and removes uncommitted copy', async () => {
  const f = fixture();
  await f.repo.saveKeyframe('source.jpg', record(1));
  f.failCommit();
  await assert.rejects(f.repo.saveKeyframe('source.jpg', record(2)), /disk failure/);
  assert.equal((await f.repo.loadKeyframes()).length, 1);
  assert.equal(f.files.has('root/2-id-2.jpg'), false);
  assert.equal(f.files.has('root/1-id-1.jpg'), true);
});

test('corrupt primary never silently rolls back to an older backup', async () => {
  const f = fixture();
  await f.repo.saveKeyframe('source.jpg', record(1));
  await f.repo.saveKeyframe('source.jpg', record(2));
  f.files.set('root/index.json', '{broken');
  await assert.rejects(f.repo.loadKeyframes(), /index is corrupted/);
  assert.equal(f.files.has('root/2-id-2.jpg'), true);
  f.files.set('root/index.backup.json', 'null');
  await assert.rejects(f.repo.saveKeyframe('source.jpg', record(3)), /index is corrupted/);
  assert.equal(f.files.has('root/3-id-3.jpg'), false);
});

test('index no longer silently drops records after 2000 frames', async () => {
  const f = fixture();
  f.files.set('root/index.json', JSON.stringify(Array.from({length: 2000}, (_, id) => ({...record(id), uri: `old-${id}.jpg`}))));
  await f.repo.saveKeyframe('source.jpg', record(2000));
  assert.equal((await f.repo.loadKeyframes()).length, 2001);
});

test('persisted malformed description is rejected before it can crash the UI', async () => {
  const f = fixture();
  f.files.set('root/index.json', JSON.stringify([{...record(1), uri: 'root/1.jpg', description: {status: 'complete', scene: null}}]));
  await assert.rejects(f.repo.loadKeyframes(), /corrupted/);
});

test('delete removes image and reference from both primary and backup', async () => {
  const f = fixture();
  const saved = await f.repo.saveKeyframe('source.jpg', record(1));
  await f.repo.deleteKeyframe(saved.uri);
  assert.equal((await f.repo.loadKeyframes()).length, 0);
  assert.equal(f.files.has(saved.uri), false);
  assert.deepEqual(JSON.parse(f.files.get('root/index.backup.json')!), []);
});

test('duplicate identity refuses to overwrite the existing photo', async () => {
  const f = fixture();
  const saved = await f.repo.saveKeyframe('source.jpg', record(1));
  await assert.rejects(f.repo.saveKeyframe('source.jpg', record(1)), /already exists/);
  assert.equal(f.files.get(saved.uri), 'jpeg-bytes');
  assert.equal((await f.repo.loadKeyframes()).length, 1);
});
