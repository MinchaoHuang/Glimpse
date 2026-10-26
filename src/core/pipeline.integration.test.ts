import assert from 'node:assert/strict';
import test from 'node:test';
import {CaptureSession} from './captureSession';
import {createKeyframeRepository, type KeyframeFiles} from './keyframeRepository';
import {DescriptionWorker} from './descriptionWorker';
import {KeyframePipeline} from '../services/keyframePipeline';
import {describeKeyframe} from '../services/describeKeyframe';
import {generateJournal, localDay} from './journal';

// Exercise the complete application data path; only hardware/model outputs are substituted.
test('capture keeps advancing while VLM waits; persisted scenes feed a cited journal', async () => {
  const files = new Map<string, string>();
  const fs: KeyframeFiles = {
    makeDirectoryAsync: async () => {}, getInfoAsync: async (uri) => ({exists: files.has(uri)}),
    readAsStringAsync: async (uri) => files.get(uri)!,
    writeAsStringAsync: async (uri, contents) => { files.set(uri, contents); },
    copyAsync: async ({from, to}) => { files.set(to, files.get(from)!); },
    moveAsync: async ({from, to}) => { files.set(to, files.get(from)!); files.delete(from); },
    deleteAsync: async (uri) => { files.delete(uri); },
  };
  const repo = createKeyframeRepository(fs, 'root/');
  let finishInference!: () => void;
  const inference = new Promise<void>((resolve) => { finishInference = resolve; });
  const worker = new DescriptionWorker({
    list: repo.loadKeyframes, available: () => true, onBusy: () => {}, onResult: () => {},
    onError: (error) => { throw error; },
    describe: (record, active) => describeKeyframe(record, {
      loaded: true, modelName: 'fixture.gguf', describe: async () => {
        await inference;
        return {place: 'room', activity: null, objects: ['chair'], people: {count: 0, activity: null}};
      },
    }, repo.updateDescription, active),
  });
  let requested = 0;
  const pipeline = new KeyframePipeline({
    analyze: async () => ({gray: Uint8Array.from([requested % 2 ? 0 : 255]), histogram: requested % 2 ? [1, 0] : [0, 1], sharpness: 1, width: 1, height: 1}),
    discard: async () => {}, save: repo.saveKeyframe, describe: async (row) => row,
    vlm: {loaded: false, judge: async () => { throw new Error('gate should not run'); }},
  }, {maxGapMs: 30000, minimumSharpness: 0.002, noveltyThreshold: 0.18});
  const session = new CaptureSession({
    intervalMs: 1, startReceiver: async () => 'receiver', stopReceiver: async () => {},
    requestPhoto: async (id) => {
      requested++;
      const uri = `received-${id}`;
      files.set(uri, 'image');
      queueMicrotask(() => session.receive({requestId: id, fileUri: uri, byteCount: 5}));
    },
    metadata: () => ({location: {status: 'disabled'}, sessionId: 'test-session'}),
    discard: repo.discardReceivedPhoto,
    process: async (uri, metadata, active) => {
      await pipeline.process(uri, metadata, active);
      void worker.start();
      if (requested === 3) session.stop();
    },
    onPhase: () => {}, onStatus: () => {}, onError: (error) => { throw error; },
  });
  await session.start();
  assert.equal(requested, 3);
  const pending = await repo.loadKeyframes();
  assert.equal(pending.length, 3);
  assert.ok(pending.every((row) => row.description?.status === 'pending'));
  assert.equal(worker.busy, true);
  finishInference(); await worker.completion;
  const completed = await repo.loadKeyframes();
  assert.ok(completed.every((row) => row.description?.status === 'complete'));
  const journal = await generateJournal({records: completed, day: localDay(Date.now()), model: 'fixture.gguf',
    summarize: async () => JSON.stringify({summary: 'The images show a chair.'})});
  assert.equal(journal.describedFrames, 3);
  assert.equal(journal.entries.length, 1);
  assert.equal(journal.entries[0]?.evidence.length, 1);
  assert.equal(journal.entries[0]?.sourceFrames?.length, 3);
  assert.equal([...files.keys()].some((name) => name.startsWith('received-')), false);
});
