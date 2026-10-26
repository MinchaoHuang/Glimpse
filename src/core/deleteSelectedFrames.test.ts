import assert from 'node:assert/strict';
import test from 'node:test';
import {deleteSelectedFrames} from './deleteSelectedFrames';

test('bulk delete affects only confirmed photos, invalidates journals first and deduplicates selection', async () => {
  const calls: string[] = [];
  await deleteSelectedFrames({uris: ['b', 'a', 'b'], existingUris: ['a', 'b', 'c'],
    deleteJournals: async (uri) => { calls.push(`journal:${uri}`); },
    deletePhoto: async (uri) => { calls.push(`photo:${uri}`); }});
  assert.deepEqual(calls, ['journal:b', 'photo:b', 'journal:a', 'photo:a']);
});

test('stale selection rejects before deleting any journal or photo', async () => {
  let calls = 0;
  await assert.rejects(deleteSelectedFrames({uris: ['a', 'missing'], existingUris: ['a'],
    deleteJournals: async () => { calls++; }, deletePhoto: async () => { calls++; }}), /selection changed/);
  assert.equal(calls, 0);
});

test('journal failure preserves that photo and all later photos', async () => {
  const calls: string[] = [];
  await assert.rejects(deleteSelectedFrames({uris: ['a', 'b', 'c'], existingUris: ['a', 'b', 'c'],
    deleteJournals: async (uri) => { if (uri === 'b') throw new Error('disk failure'); },
    deletePhoto: async (uri) => { calls.push(uri); }}), /disk failure/);
  assert.deepEqual(calls, ['a']);
});
