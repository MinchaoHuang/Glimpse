import assert from 'node:assert/strict';
import test from 'node:test';
import {importPocketPhotos, parsePocketPhotos, type PocketPhoto} from './pocketImport';
import type {KeyframeRecord} from './keyframeRepository';

const photo = (i: number, sessionId = 'pocket-session-one'): PocketPhoto => ({requestId: `pocket-${i}`,
  sessionId, fileUri: `file:///data/user/0/app/files/mentra-pocket-inbox/pocket-${i}.jpg`,
  requestedAt: 1000 + i, receivedAt: 2000 + i, byteCount: 100});
const existing = (p: PocketPhoto): KeyframeRecord => ({requestId: p.requestId, uri: `file:///saved/${p.requestId}.jpg`,
  createdAt: p.requestedAt, reason: 'kept', visualNovelty: 1});

test('pocket metadata rejects mismatched paths, duplicate identities and empty photos', () => {
  assert.deepEqual(parsePocketPhotos(JSON.stringify([photo(2), photo(1)])), [photo(1), photo(2)]);
  for (const bad of [[photo(1), photo(1)], [{...photo(1), fileUri: 'file:///unrelated.jpg'}],
    [{...photo(1), byteCount: 0}], [{...photo(1), requestId: '../other'}], [null], {}]) {
    assert.throws(() => parsePocketPhotos(JSON.stringify(bad)));
  }
});

test('import preserves request timestamps and acknowledges only after processing', async () => {
  const operations: string[] = [];
  let processors = 0;
  const result = await importPocketPhotos({photos: [photo(1), photo(2), photo(3, 'pocket-session-two')], existing: [], active: () => true,
    createProcessor: () => { processors++; return {process: async (_uri, metadata) => {
      operations.push(`process:${metadata.requestId}`);
      assert.equal(metadata.requestedAt, 1000 + Number(metadata.requestId.split('-')[1]));
      assert.deepEqual(metadata.location, {status: 'disabled'});
      return {kept: metadata.requestId !== 'pocket-2'};
    }}; },
    acknowledge: async (id) => { operations.push(`ack:${id}`); },
  });
  assert.deepEqual(operations, ['process:pocket-1', 'ack:pocket-1', 'process:pocket-2', 'ack:pocket-2', 'process:pocket-3', 'ack:pocket-3']);
  assert.equal(processors, 2);
  assert.deepEqual(result, {processed: 3, kept: 2, discarded: 1, remaining: 0});
});

test('a crash after saving and before acknowledgment resumes without a duplicate keyframe', async () => {
  const saved: KeyframeRecord[] = [];
  let processCalls = 0;
  const deps = {photos: [photo(1)], existing: saved, active: () => true,
    createProcessor: () => ({process: async () => { processCalls++; saved.push(existing(photo(1))); return {kept: true}; }}),
    acknowledge: async () => { throw new Error('interrupted acknowledgment'); },
  };
  await assert.rejects(importPocketPhotos(deps), /interrupted/);
  let acknowledged = '';
  const result = await importPocketPhotos({...deps, acknowledge: async (id) => { acknowledged = id; }});
  assert.equal(processCalls, 1);
  assert.equal(acknowledged, 'pocket-1');
  assert.equal(result.remaining, 0);
});

test('background cancellation during filtering keeps the original for another attempt', async () => {
  let active = true;
  const acknowledged: string[] = [];
  const result = await importPocketPhotos({photos: [photo(1), photo(2)], existing: [], active: () => active,
    createProcessor: () => ({process: async () => { active = false; return {kept: false}; }}),
    acknowledge: async (id) => { acknowledged.push(id); },
  });
  assert.deepEqual(acknowledged, []);
  assert.equal(result.remaining, 2);
});

test('storage failure never deletes the original pocket photo', async () => {
  let acknowledged = false;
  await assert.rejects(importPocketPhotos({photos: [photo(1)], existing: [], active: () => true,
    createProcessor: () => ({process: async () => { throw new Error('disk full'); }}),
    acknowledge: async () => { acknowledged = true; },
  }), /disk full/);
  assert.equal(acknowledged, false);
});
