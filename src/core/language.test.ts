import assert from 'node:assert/strict';
import test from 'node:test';
import {localeFor, translate} from './language';
import {createLanguagePreference, type LanguageFiles} from './languagePreference';
import {generateJournal, localDay, parseEventSummary, parseSavedJournal} from './journal';
import {presentJournalInLanguage} from './englishPresentation';
import type {KeyframeRecord} from './keyframeRepository';

test('language changes translate existing dynamic statuses without changing their values', () => {
  const messages = [
    ['Found 2 device(s). Tap a name below to connect.', '发现 2 台眼镜，请点击下方名称连接。'],
    ['Kept: Visual change 38%', '已保留：视觉变化 38%'],
    ['Model loading timed out. Restart the app.', '模型加载超时，请重启应用。'],
    ['0 awaiting description · 4 uninformative descriptions omitted. Original photos are kept.', '0 张尚未描述 · 4 张描述信息不足，未写入正文。原始照片保留。'],
    ['Objects: computer, phone', '物品：电脑、手机'],
    ['Observation summary · 16 source photo(s) · 3 representative(s)', '按观察整理 · 16 张关联照片 · 3 张代表照片'],
    ['Glasses Wi-Fi: office. Keep your phone on the same reachable network.', '眼镜 Wi-Fi：office。直传时手机需在同一可达网络。'],
  ];
  for (const [english, chinese] of messages) {
    assert.equal(translate(english!, 'zh'), chinese);
    assert.equal(translate(english!, 'en'), english);
  }
  assert.equal(translate('SmolVLM2-500M.gguf', 'zh'), 'SmolVLM2-500M.gguf');
  assert.equal(localeFor('zh'), 'zh-CN');
  assert.equal(localeFor('en'), 'en-US');
});

test('language preference survives restart; a failed save preserves the previous choice', async () => {
  const files = new Map<string, string>();
  let failCommit = false;
  const fs: LanguageFiles = {
    getInfoAsync: async (uri) => ({exists: files.has(uri)}),
    readAsStringAsync: async (uri) => files.get(uri)!,
    writeAsStringAsync: async (uri, value) => { files.set(uri, value); },
    moveAsync: async ({from, to}) => { if (failCommit) throw new Error('disk full'); files.set(to, files.get(from)!); files.delete(from); },
  };
  const store = createLanguagePreference(fs, 'language.json');
  assert.equal(await store.load(), 'en');
  await store.save('zh');
  assert.equal(await createLanguagePreference(fs, 'language.json').load(), 'zh');
  failCommit = true;
  await assert.rejects(store.save('en'), /disk full/);
  assert.equal(await store.load(), 'zh');
  files.set('language.json', 'broken');
  assert.equal(await store.load(), 'en');
  files.set('language.json', '{"language":"fr"}');
  assert.equal(await store.load(), 'en');
});

const record: KeyframeRecord = {requestId: 'r1', uri: 'file:///1.jpg', createdAt: new Date(2026, 8, 29, 12).getTime(),
  reason: 'test', visualNovelty: 1, description: {status: 'complete', model: 'test', schemaVersion: 1, describedAt: 1, durationMs: 1,
    scene: {place: 'office', activity: null, objects: ['computer', 'phone'], people: {count: null, activity: null}}}};

test('new journals use the selected language for prompts, validation, fallback, overview and saved metadata', async () => {
  const input = {records: [record], day: localDay(record.createdAt), model: 'test', language: 'zh' as 'en' | 'zh',
    summarize: async (prompt: string) => {
      assert.match(prompt, /short Chinese sentence/);
      // A UI language change during generation must not change this journal.
      input.language = 'en';
      return '{"summary":"English output in a Chinese request."}';
    }};
  const journal = await generateJournal(input);
  assert.equal(journal.language, 'zh');
  assert.equal(journal.entries[0]?.summarySource, 'observations');
  assert.match(journal.entries[0]!.summary, /电脑、手机/);
  assert.match(journal.overview!, /当天/);
  assert.equal(parseSavedJournal(JSON.stringify(journal)).language, 'zh');
  const english = presentJournalInLanguage(journal, 'en');
  assert.equal(english.entries[0]?.summary, 'Images show: computer, phone.');
  assert.equal(journal.language, 'zh');
  assert.equal(english.entries[0]?.sourceFrames, journal.entries[0]?.sourceFrames);
  const englishJournal = await generateJournal({...input, language: 'en', summarize: async () => '{"summary":"A computer and phone are visible."}'});
  const chinese = presentJournalInLanguage(englishJournal, 'zh');
  assert.match(chinese.entries[0]!.summary, /电脑、手机/);
  assert.equal(englishJournal.language, 'en');
  assert.equal(presentJournalInLanguage(englishJournal, 'en'), englishJournal);
});

test('English and Chinese model summaries are checked against the requested language', () => {
  assert.equal(parseEventSummary('{"summary":"画面中可见电脑。"}', 'zh'), '画面中可见电脑。');
  assert.throws(() => parseEventSummary('{"summary":"A computer is visible."}', 'zh'), /Chinese/);
  assert.throws(() => parseEventSummary('{"summary":"画面中可见电脑。"}', 'en'), /English/);
});
