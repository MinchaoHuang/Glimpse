import assert from 'node:assert/strict';
import test from 'node:test';
import {englishCaptureReason, englishError, presentJournalInEnglish} from './englishPresentation';
import {parseEventSummary, type Journal} from './journal';

test('legacy capture metadata is shown in English without losing the change percentage', () => {
  assert.equal(englishCaptureReason('视觉变化 38%'), 'Visual change 38%');
  assert.equal(englishCaptureReason('本次记录的首个清晰帧'), 'First sharp frame of this session');
  assert.equal(englishCaptureReason('New scene'), 'New scene');
  assert.equal(englishCaptureReason('VLM 复核失败，按视觉变化保留：超时'), 'VLM check failed; kept by visual filter');
  assert.doesNotMatch(englishError('日志遗漏了输入证据'), /[\u3400-\u9fff]/);
  assert.equal(englishError(new Error('Camera timed out')), 'Camera timed out');
});

test('older Chinese journals get an English observation preview without changing saved text or sources', () => {
  const source = {uri: 'file:///image.jpg', requestId: 'r1', createdAt: 1,
    scene: {place: 'office', objects: ['computer', 'phone'], activity: null, people: {count: null, activity: null}}};
  const original: Journal = {version: 2, day: '2026-09-29', generatedAt: 2, model: 'test',
    overview: '当天整理出 1 段场景记录。', observedFrames: 1, describedFrames: 1, omittedFrames: 0, excludedFrames: 0,
    entries: [{startAt: 1, endAt: 1, summary: '画面记录中可见电脑、手机。', summarySource: 'observations',
      evidence: [source], sourceFrames: [source]}]};
  const preview = presentJournalInEnglish(original);
  assert.equal(preview.entries[0]?.summary, 'Images show: computer, phone.');
  assert.equal(preview.entries[0]?.evidence, original.entries[0]?.evidence);
  assert.equal(preview.entries[0]?.sourceFrames, original.entries[0]?.sourceFrames);
  assert.equal(original.entries[0]?.summary, '画面记录中可见电脑、手机。');
  assert.doesNotMatch(preview.overview!, /[\u3400-\u9fff]/);
  assert.equal(presentJournalInEnglish(preview), preview);
});

test('journal generation accepts English summaries and rejects Chinese output', () => {
  assert.equal(parseEventSummary('{"summary":"A computer and phone are visible."}'), 'A computer and phone are visible.');
  assert.throws(() => parseEventSummary('{"summary":"画面中有电脑。"}'), /English summary/);
});
