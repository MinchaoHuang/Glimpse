import assert from 'node:assert/strict';
import test from 'node:test';
import {createModelSelectionStore, type ModelFiles} from './modelSelection';

function fixture() {
  const files = new Map<string, string>([['cache/model', 'model data'], ['cache/projector', 'vision data']]);
  let failCommit = false;
  const fs: ModelFiles = {
    getInfoAsync: async (uri) => ({exists: files.has(uri), size: files.get(uri)?.length}),
    makeDirectoryAsync: async () => {},
    readAsStringAsync: async (uri) => { if (!files.has(uri)) throw new Error('missing'); return files.get(uri)!; },
    writeAsStringAsync: async (uri, data) => { files.set(uri, data); },
    copyAsync: async ({from, to}) => { files.set(to, files.get(from)!); },
    moveAsync: async ({from, to}) => {
      if (failCommit) throw new Error('disk full');
      files.set(to, files.get(from)!); files.delete(from);
    },
    deleteAsync: async (uri) => { files.delete(uri); },
  };
  return {files, fs, failCommit: () => { failCommit = true; }};
}

test('both selected models survive cache cleanup and a new app instance', async () => {
  const {files, fs} = fixture();
  const store = createModelSelectionStore(fs, 'documents/models/');
  await Promise.all([
    store.save('model', {uri: 'cache/model', name: 'SmolVLM2.gguf'}),
    store.save('projector', {uri: 'cache/projector', name: 'mmproj-SmolVLM2.gguf'}),
  ]);
  files.delete('cache/model'); files.delete('cache/projector');
  const restored = await createModelSelectionStore(fs, 'documents/models/').load();
  assert.equal(restored.model?.name, 'SmolVLM2.gguf');
  assert.equal(restored.projector?.name, 'mmproj-SmolVLM2.gguf');
  assert.equal(files.get(restored.model!.uri), 'model data');
  assert.equal(files.get(restored.projector!.uri), 'vision data');
});

test('saved paths are relative and work when the application directory changes', async () => {
  const {files, fs} = fixture();
  await createModelSelectionStore(fs, 'old/').save('model', {uri: 'cache/model', name: 'model.gguf'});
  for (const [key, value] of [...files]) if (key.startsWith('old/')) { files.set(key.replace('old/', 'new/'), value); files.delete(key); }
  const restored = await createModelSelectionStore(fs, 'new/').load();
  assert.ok(restored.model?.uri.startsWith('new/'));
  assert.equal(files.get(restored.model!.uri), 'model data');
});

test('missing model files are not restored as valid selections', async () => {
  const {files, fs} = fixture();
  const store = createModelSelectionStore(fs, 'models/');
  assert.deepEqual(await store.load(), {});
  const saved = await store.save('model', {uri: 'cache/model', name: 'model.gguf'});
  files.delete(saved.uri);
  assert.deepEqual(await store.load(), {});
  await assert.rejects(store.save('model', {uri: 'missing', name: 'model.gguf'}), /missing/);
});

test('failed configuration commit preserves the previous selection and model', async () => {
  const env = fixture();
  const store = createModelSelectionStore(env.fs, 'models/');
  const original = await store.save('model', {uri: 'cache/model', name: 'first.gguf'});
  env.failCommit();
  await assert.rejects(store.save('model', {uri: 'cache/projector', name: 'replacement.gguf'}), /disk full/);
  assert.equal((await store.load()).model?.uri, original.uri);
  assert.equal([...env.files.keys()].filter((key) => key.startsWith('models/') && key.endsWith('.gguf')).length, 1);
});
