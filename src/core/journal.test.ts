import assert from 'node:assert/strict';
import test from 'node:test';
import {generateJournal, journalReferencesFrame, localDay, parseEventSummary, parseSavedJournal, rebaseJournalFrames} from './journal';
import {EVENT_GAP_MS, eventObservations, groupJournalEvents, representativeFrames} from './journalEvents';
import type {KeyframeRecord} from './keyframeRepository';
const start = new Date(2026, 8, 21, 12, 0).getTime();
const row = (index: number, objects = ['computer', 'keyboard'], place: string | null = 'office'): KeyframeRecord => ({
  uri: `file:///${index}.jpg`, requestId: `r${index}`, createdAt: start + index * 1000, sessionId: 's1',
  reason: 'test', visualNovelty: 0.5,
  description: {status: 'complete', model: 'test', schemaVersion: 1, describedAt: start, durationMs: 3,
    scene: {place, activity: null, objects, people: {count: 0, activity: null}}},
});
const response = JSON.stringify({summary: 'The images show a computer and keyboard.'});
const generate = (records: KeyframeRecord[], summarize = async (_prompt: string, _schema: object) => response) =>
  generateJournal({records, day: localDay(start), model: 'test', summarize});

test('many similar frames form one event with bounded input and program-owned references', async () => {
  const rows = Array.from({length: 120}, (_, i) => row(i * 2));
  let calls = 0;
  const journal = await generate(rows.slice().reverse(), async (prompt, schema) => {
    calls++;
    assert.ok(prompt.length < 1200);
    assert.ok(!prompt.includes('evidenceIds'));
    assert.deepEqual(Object.keys((schema as {properties: object}).properties), ['summary']);
    return response;
  });
  assert.equal(calls, 1);
  assert.equal(journal.version, 2);
  assert.equal(journal.entries.length, 1);
  const entry = journal.entries[0]!;
  assert.equal(entry.sourceFrames?.length, 120);
  assert.equal(entry.startAt, rows[0]!.createdAt);
  assert.equal(entry.endAt, rows.at(-1)!.createdAt);
  assert.ok(entry.evidence.length >= 1 && entry.evidence.length <= 3);
  assert.equal(new Set(entry.evidence.map((r) => r.requestId)).size, entry.evidence.length);
  assert.equal(entry.summarySource, 'model');
  assert.deepEqual(parseSavedJournal(JSON.stringify(journal)), JSON.parse(JSON.stringify(journal)));
});

test('brief look-away is retained as a source but not made into a separate event or summary fact', () => {
  const events = groupJournalEvents([row(0), row(10, ['wall'], null), row(20)]);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.records.length, 3);
  assert.equal(events[0]?.stableRecords.length, 2);
  assert.ok(!eventObservations(events[0]!).objects.includes('wall'));
  assert.ok(!representativeFrames(events[0]!).some((r) => r.requestId === 'r10'));
});

test('sustained changes separate events even within the same room', () => {
  const events = groupJournalEvents([row(0), row(1), row(2, ['plate', 'food']), row(3, ['plate', 'bowl'])]);
  assert.equal(events.length, 2);
  assert.deepEqual(events.map((event) => event.records.length), [2, 2]);
});

test('returning to the same scene absorbs short caption fragments but retains sustained intervening events', () => {
  const short = [row(0), row(1), row(2, ['book']), row(3, ['book']), row(4), row(5)];
  const merged = groupJournalEvents(short);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.records.length, 6);
  assert.ok(!eventObservations(merged[0]!).objects.includes('book'));
  const sustained = [row(0), row(1), row(2, ['book']), row(3, ['book']), row(4, ['book']), row(5), row(6)];
  assert.equal(groupJournalEvents(sustained).length, 3);
});

test('caption synonyms and a noisy people count do not split the scene', () => {
  const different = row(2, ['laptop', 'computer keyboard']);
  if (different.description?.status === 'complete') different.description.scene.people.count = 12;
  assert.equal(groupJournalEvents([row(0), row(1), different, row(3)]).length, 1);
});

test('recording restarts can join the same scene but five-minute gaps are preserved', () => {
  const restart = {...row(20), sessionId: 's2'};
  assert.equal(groupJournalEvents([row(0), restart]).length, 1);
  const later = {...row(21), createdAt: restart.createdAt + EVENT_GAP_MS + 1};
  assert.equal(groupJournalEvents([row(0), restart, later]).length, 2);
  const shortScene = row(22, ['food', 'plate'], 'restaurant');
  const afterGap = {...row(23), createdAt: shortScene.createdAt + EVENT_GAP_MS + 1};
  assert.equal(groupJournalEvents([row(0), shortScene, afterGap]).length, 3);
});

test('accurate sustained GPS displacement splits otherwise matching scenes, inaccurate GPS does not', () => {
  const at = (index: number, longitude: number, accuracyM = 5) => ({...row(index),
    location: {status: 'available' as const, ageMs: 0, fix: {latitude: 30, longitude, accuracyM, timestamp: start}}});
  assert.equal(groupJournalEvents([at(0, 0), at(1, 0), at(2, 0.01), at(3, 0.01)]).length, 2);
  assert.equal(groupJournalEvents([at(0, 0), at(1, 0.01, 500), at(2, 0)]).length, 1);
});

test('placeholder-only and undescribed records are counted separately and never fabricated into events', async () => {
  const placeholder = row(1, ['object1', 'Object2', 'placeholder'], 'generic setting');
  const pending = {...row(2), description: {status: 'pending' as const}};
  const journal = await generate([row(0), placeholder, pending]);
  assert.equal(journal.observedFrames, 3);
  assert.equal(journal.describedFrames, 2);
  assert.equal(journal.excludedFrames, 1);
  assert.equal(journal.omittedFrames, 1);
  assert.equal(journal.entries[0]?.sourceFrames?.length, 1);
  let called = false;
  const insufficient = await generate([placeholder], async () => { called = true; return response; });
  assert.equal(called, false);
  assert.equal(insufficient.entries.length, 0);
  assert.match(insufficient.overview!, /not enough descriptive information/);
  assert.equal(parseSavedJournal(JSON.stringify(insufficient)).version, 2);
});

test('a single meaningful photograph can still form a short event', async () => {
  const journal = await generate([row(1, ['plate', 'food'], 'restaurant')]);
  assert.equal(journal.entries.length, 1);
  assert.equal(journal.entries[0]?.startAt, journal.entries[0]?.endAt);
  assert.equal(journal.entries[0]?.evidence.length, 1);
});

test('invalid model output falls back to labeled observations and no longer requires photo IDs', async () => {
  for (const bad of ['not JSON', '{"summary":"画面中有电脑。"}', '{"summary":"描述","evidenceIds":["f9"]}', '{"summary":""}']) {
    const journal = await generate([row(0), row(1)], async () => bad);
    assert.equal(journal.entries[0]?.summarySource, 'observations');
    assert.match(journal.entries[0]!.summary, /computer/);
    assert.equal(journal.entries[0]?.sourceFrames?.length, 2);
  }
  const journal = await generate([row(0)], async () => { throw new Error('native failure'); });
  assert.equal(journal.entries[0]?.summarySource, 'observations');
  assert.throws(() => parseEventSummary('{"summary":""}'));
});

test('cancellation is not swallowed by observation fallback; no successful partial journal is returned', async () => {
  let active = true;
  await assert.rejects(generateJournal({records: [row(0)], day: localDay(start), model: 'test', active: () => active,
    summarize: async () => { active = false; throw new Error('cancelled'); }}), /cancelled/);
  await assert.rejects(generateJournal({records: [row(0)], day: localDay(start), model: 'test', active: () => false,
    summarize: async () => response}), /cancelled/);
  await assert.rejects(generate([]), /No described keyframes/);
});

test('duplicate source IDs are rejected before model calls', async () => {
  await assert.rejects(generate([row(0), row(0)]), /Duplicate photo evidence IDs/);
});

test('deleting a non-representative source also invalidates its journal', async () => {
  const journal = await generate([row(0), row(1), row(2)]);
  assert.equal(journal.entries[0]?.evidence.length, 1);
  assert.equal(journalReferencesFrame(journal, 'file:///2.jpg'), true);
  assert.equal(journalReferencesFrame(journal, 'file:///missing.jpg'), false);
});

test('legacy journals remain readable while malformed v2 references are rejected', async () => {
  const journal = await generate([row(0), row(1)]);
  const legacy = {...journal, version: 1, entries: journal.entries.map(({sourceFrames, summarySource, ...entry}) => entry)};
  assert.equal(parseSavedJournal(JSON.stringify(legacy)).version, 1);
  const bad = JSON.parse(JSON.stringify(journal));
  bad.entries[0].sourceFrames[0].uri = 'file:///different.jpg';
  assert.throws(() => parseSavedJournal(JSON.stringify(bad)), /invalid/);
  assert.throws(() => parseSavedJournal('null'), /invalid/);
});

test('journal photos saved by an earlier iOS install point at the current keyframe folder', async () => {
  const before = 'file:///Application/OLD/Documents/mentra-keyframes/';
  const after = 'file:///Application/NEW/Documents/mentra-keyframes/';
  const journal = await generate([0, 2].map((i) => ({...row(i), uri: `${before}${i}.jpg`})));
  const moved = rebaseJournalFrames(journal, after);
  const uris = moved.entries.flatMap((entry) => [...entry.evidence, ...(entry.sourceFrames ?? [])].map((item) => item.uri));
  assert.ok(uris.length > 0);
  assert.ok(uris.every((uri) => uri.startsWith(after)));
  assert.equal(journalReferencesFrame(moved, `${after}0.jpg`), true);
  assert.equal(journalReferencesFrame(journal, `${after}0.jpg`), false);
});
