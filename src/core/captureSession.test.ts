import assert from 'node:assert/strict';
import test from 'node:test';
import {CaptureSession, type PhotoUpload} from './captureSession';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
function setup() {
  const startup = deferred<string>();
  const native = deferred<unknown>();
  const discarded: string[] = [];
  const processed: string[] = [];
  const errors: unknown[] = [];
  const requests: string[] = [];
  let starts = 0;
  let stops = 0;
  const session = new CaptureSession({
    startReceiver: () => { starts++; return startup.promise; },
    stopReceiver: async () => { stops++; },
    requestPhoto: (id) => { requests.push(id); return native.promise; },
    discard: async (uri) => { discarded.push(uri); },
    process: async (uri) => { processed.push(uri); session.stop(); },
    onPhase: () => {}, onStatus: () => {}, onError: (error) => errors.push(error),
    intervalMs: 1000, uploadTimeoutMs: 15,
  });
  const photo = (id = requests[0]): PhotoUpload => ({requestId: id, fileUri: 'photo.jpg', byteCount: 20});
  return {session, startup, native, requests, discarded, processed, errors, photo, counts: () => ({starts, stops})};
}

test('double start and stop during startup never launch a camera request', async () => {
  const f = setup();
  const run = f.session.start();
  await f.session.start();
  f.session.stop();
  await f.session.start();
  f.startup.resolve('http://receiver');
  await run;
  assert.deepEqual(f.counts(), {starts: 1, stops: 1});
  assert.deepEqual(f.requests, []);
  assert.equal(f.session.phase, 'idle');
});

test('matching upload and native success are both required; duplicate event does not delete active file', async () => {
  const f = setup();
  const run = f.session.start();
  f.startup.resolve('http://receiver');
  await tick();
  f.session.receive(f.photo());
  f.session.receive(f.photo());
  await tick();
  assert.deepEqual(f.discarded, []);
  assert.deepEqual(f.processed, []);
  f.native.resolve({});
  await run;
  assert.deepEqual(f.processed, ['photo.jpg']);
  assert.deepEqual(f.discarded, ['photo.jpg']);
});

test('missing/stale request IDs are discarded, never assigned to the next request', async () => {
  const f = setup();
  const run = f.session.start();
  f.startup.resolve('http://receiver');
  await tick();
  f.session.receive({...f.photo(), requestId: null, fileUri: 'missing.jpg'});
  f.session.receive({...f.photo('old-id'), fileUri: 'stale.jpg'});
  f.session.receive(f.photo());
  f.native.resolve({});
  await run;
  assert.deepEqual(f.processed, ['photo.jpg']);
  assert.ok(f.discarded.includes('stale.jpg') && f.discarded.includes('missing.jpg'));
});

test('stop drains native request before allowing restart; received image is removed', async () => {
  const f = setup();
  const run = f.session.start();
  f.startup.resolve('http://receiver');
  await tick();
  f.session.receive(f.photo());
  f.session.stop();
  await f.session.start();
  assert.equal(f.session.phase, 'stopping');
  assert.equal(f.requests.length, 1);
  f.native.resolve({});
  await run;
  assert.deepEqual(f.processed, []);
  assert.deepEqual(f.discarded, ['photo.jpg']);
});

test('upload timeout never launches a second native request', async () => {
  const f = setup();
  const run = f.session.start();
  f.startup.resolve('http://receiver');
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(f.requests.length, 1);
  f.native.resolve({});
  await run;
  assert.equal(f.errors.length, 1);
  assert.equal(f.requests.length, 1);
  assert.equal(f.session.phase, 'idle');
});

test('native failure after upload cleans up the received image', async () => {
  const f = setup();
  const run = f.session.start();
  f.startup.resolve('http://receiver');
  await tick();
  f.session.receive(f.photo());
  f.native.reject(new Error('native error'));
  await run;
  assert.equal(f.errors.length, 1);
  assert.deepEqual(f.processed, []);
  assert.deepEqual(f.discarded, ['photo.jpg']);
});

test('receiver startup failure still cleans up', async () => {
  const f = setup();
  const run = f.session.start();
  f.startup.reject(new Error('receiver unavailable'));
  await run;
  assert.deepEqual(f.counts(), {starts: 1, stops: 1});
  assert.equal(f.errors.length, 1);
});

test('hung native request has a bounded deadline and permanently faults the session', async () => {
  let requests = 0;
  const session = new CaptureSession({
    startReceiver: async () => 'receiver', stopReceiver: async () => {},
    requestPhoto: async () => { requests++; return new Promise(() => {}); },
    discard: async () => {}, process: async () => {}, onPhase: () => {}, onStatus: () => {}, onError: () => {},
    intervalMs: 1, nativeTimeoutMs: 5, uploadTimeoutMs: 5,
  });
  await session.start();
  assert.equal(session.phase, 'faulted');
  await session.start();
  assert.equal(requests, 1);
});

test('receiver stop failure cannot reopen capture in an unknown native state', async () => {
  const session = new CaptureSession({
    startReceiver: async () => { throw new Error('start failed'); },
    stopReceiver: async () => { throw new Error('stop failed'); },
    requestPhoto: async () => {}, discard: async () => {}, process: async () => {},
    onPhase: () => {}, onStatus: () => {}, onError: () => {}, intervalMs: 1,
  });
  await session.start();
  assert.equal(session.phase, 'faulted');
});

test('stop while native is hung still faults, rather than unlocking unsafe restart', async () => {
  const session = new CaptureSession({
    startReceiver: async () => 'receiver', stopReceiver: async () => {},
    requestPhoto: async () => new Promise(() => {}), discard: async () => {}, process: async () => {},
    onPhase: () => {}, onStatus: () => {}, onError: () => {}, intervalMs: 1, nativeTimeoutMs: 10,
  });
  const run = session.start(); await tick(); session.stop(); await run;
  assert.equal(session.phase, 'faulted');
});

test('SDK internal timeout also locks out restart even before the application deadline', async () => {
  const session = new CaptureSession({
    startReceiver: async () => 'receiver', stopReceiver: async () => {},
    requestPhoto: async () => { throw new Error('Timeout waiting for photo request'); },
    discard: async () => {}, process: async () => {}, onPhase: () => {}, onStatus: () => {}, onError: () => {}, intervalMs: 1,
  });
  await session.start();
  assert.equal(session.phase, 'faulted');
});

function tolerantSession(outcomes: Array<'ok' | Error>) {
  const requests: string[] = [];
  const processed: string[] = [];
  const skipped: string[] = [];
  const errors: unknown[] = [];
  const session: CaptureSession = new CaptureSession({
    startReceiver: async () => 'http://receiver',
    stopReceiver: async () => {},
    requestPhoto: async (id) => {
      requests.push(id);
      const outcome = outcomes[requests.length - 1] ?? 'ok';
      if (outcome !== 'ok') throw outcome;
      session.receive({requestId: id, fileUri: `photo-${requests.length}.jpg`, byteCount: 20});
      return {};
    },
    discard: async () => {},
    process: async (uri) => { processed.push(uri); if (requests.length >= outcomes.length) session.stop(); },
    onPhase: () => {}, onStatus: () => {}, onError: (error) => errors.push(error),
    maxConsecutiveErrors: () => 3, onSkippedError: (error) => skipped.push((error as Error).message),
    intervalMs: 0,
  });
  return {session, requests, processed, skipped, errors};
}

test('a tolerant run skips failed photos and ends only after too many in a row', async () => {
  const camera = () => new Error('Camera disconnected');
  const f = tolerantSession([camera(), camera(), 'ok', camera(), camera(), camera()]);
  await f.session.start();
  assert.equal(f.requests.length, 6);
  assert.deepEqual(f.processed, ['photo-3.jpg'], 'a success resets the count of failures in a row');
  assert.deepEqual(f.skipped, ['Camera disconnected', 'Camera disconnected', 'Camera disconnected', 'Camera disconnected']);
  assert.equal(f.errors.length, 1, 'the third failure in a row ends the run');
  assert.equal(f.session.phase, 'idle');
});

test('a tolerant run never sends another request after a timeout', async () => {
  const f = tolerantSession([new Error('Photo request timed out'), 'ok']);
  await f.session.start();
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.skipped, []);
  assert.equal(f.session.phase, 'faulted');
});
