import type {KeyframeRecord} from './keyframeRepository';
import {parseJsonObject} from './sceneRecord';
import {eventObservations, groupJournalEvents, hasJournalInformation, observationSummary, representativeFrames} from './journalEvents';
import {languageName, type AppLanguage} from './language';
import {rebaseToRoot} from './containerPath';

export type JournalSource = Pick<KeyframeRecord, 'requestId' | 'uri' | 'createdAt'>;
export type JournalEvidence = JournalSource & Pick<KeyframeRecord, 'location' | 'timestampSource'> & {
  scene: NonNullable<Extract<KeyframeRecord['description'], {status: 'complete'}>>['scene'];
};
export type JournalEntry = {
  startAt: number; endAt: number; summary: string; evidence: JournalEvidence[];
  // v2: all associated photos remain traceable; evidence contains only representatives.
  sourceFrames?: JournalSource[];
  summarySource?: 'model' | 'observations';
};
export type Journal = {
  version: 1 | 2; day: string; generatedAt: number; model: string; entries: JournalEntry[];
  describedFrames: number; omittedFrames: number; observedFrames: number;
  overview?: string; excludedFrames?: number;
  language?: AppLanguage;
};
export const JOURNAL_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['summary'],
  properties: {summary: {type: 'string', minLength: 1, maxLength: 160}},
};

export function localDay(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function parseEventSummary(text: string, language: AppLanguage = 'en'): string {
  const value = parseJsonObject(text);
  if (Object.keys(value).length !== 1 || typeof value.summary !== 'string' || !value.summary.trim() || value.summary.length > 160) {
    throw new Error('Invalid event summary format');
  }
  const summary = value.summary.trim();
  const hasChinese = /[\u3400-\u9fff]/.test(summary);
  const wrongLanguage = language === 'zh' ? !hasChinese : !/[a-z]/i.test(summary) || hasChinese;
  if (wrongLanguage || /placeholder|generic setting|visible action|object\d+/i.test(summary)) {
    throw new Error(`The model did not return a valid ${languageName(language)} summary.`);
  }
  return summary;
}

/** Models write prose only. Event membership, times and references are computed
 * locally and never depend on a model enumerating photo IDs correctly.
 */
export async function generateJournal(input: {
  records: KeyframeRecord[]; day: string; model: string;
  language?: AppLanguage;
  summarize(prompt: string, schema: object): Promise<string>;
  active?: () => boolean; onProgress?: (done: number, total: number) => void;
}): Promise<Journal> {
  const language = input.language ?? 'en';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day)) throw new Error('Use the date format YYYY-MM-DD.');
  const dayRecords = input.records.filter((row) => localDay(row.createdAt) === input.day);
  const usable = dayRecords.filter((row) => row.description?.status === 'complete').sort((a, b) => a.createdAt - b.createdAt);
  if (!usable.length) throw new Error('No described keyframes for this date. Describe the photos first.');
  if (new Set(usable.map((row) => row.requestId)).size !== usable.length) throw new Error('Duplicate photo evidence IDs');
  const active = input.active ?? (() => true);
  if (!active()) throw new Error('Journal generation cancelled');
  const events = groupJournalEvents(usable);
  const entries: JournalEntry[] = [];
  input.onProgress?.(0, events.length);
  for (let index = 0; index < events.length; index++) {
    if (!active()) throw new Error('Journal generation cancelled');
    const event = events[index]!;
    let summary = observationSummary(event, language);
    let summarySource: 'model' | 'observations' = 'observations';
    const observations = eventObservations(event);
    // No additional VLM calls and no full-day prompt. Repeated observations are
    // compressed to a small object before the text-only summarization request.
    if (observations.place || observations.objects.length) {
      try {
        const prompt = `Write one short ${languageName(language)} sentence describing this scene from sparse camera observations. State only what is visible; do not invent continuous activities, people, exact places, or times. Unknown stays unknown. Return JSON with only "summary". Observations: ` + JSON.stringify(observations);
        summary = parseEventSummary(await input.summarize(prompt, JOURNAL_SCHEMA), language);
        summarySource = 'model';
      } catch {
        // Preserve a useful, explicitly labeled observation summary if the small
        // model cannot write the requested language/JSON. Cancellation still discards this run.
        if (!active()) throw new Error('Journal generation cancelled');
      }
    }
    if (!active()) throw new Error('Journal generation cancelled');
    const sourceFrames = event.records.map(({requestId, uri, createdAt}) => ({requestId, uri, createdAt}));
    const evidence = representativeFrames(event).map((row): JournalEvidence => {
      if (row.description?.status !== 'complete') throw new Error('Photo has not been described');
      return {requestId: row.requestId, uri: row.uri, createdAt: row.createdAt,
        location: row.location, timestampSource: row.timestampSource, scene: row.description.scene};
    });
    entries.push({startAt: event.records[0]!.createdAt, endAt: event.records.at(-1)!.createdAt,
      summary, summarySource, sourceFrames, evidence});
    input.onProgress?.(index + 1, events.length);
  }
  if (!active()) throw new Error('Journal generation cancelled');
  // The overview is derived from observations rather than a second free-form
  // model pass, so it adds no new factual claims or phone inference work.
  const sceneSummaries = [...new Set(events.map((event) => observationSummary(event, language)))];
  const overview = language === 'zh' ? (events.length
    ? `当天整理出 ${events.length} 段场景记录。${sceneSummaries.slice(0, 3).join('')}${sceneSummaries.length > 3 ? '其他场景见下方事件记录。' : ''}`
    : '当天的描述信息不足，暂时无法整理出有意义的事件。原始照片仍可查看。') : events.length
    ? `${events.length} recorded event(s). ${sceneSummaries.slice(0, 3).join(' ')}${sceneSummaries.length > 3 ? ' See the events below for other scenes.' : ''}`
    : 'There is not enough descriptive information to form events for this day. Original photos are still available.';
  return {version: 2, day: input.day, generatedAt: Date.now(), model: input.model, entries, overview, language,
    describedFrames: usable.length, omittedFrames: dayRecords.length - usable.length, observedFrames: dayRecords.length,
    excludedFrames: usable.filter((row) => !hasJournalInformation(row)).length};
}

/** Moves photo paths saved by an earlier iOS install onto the current keyframe folder (see rebaseToRoot). */
export function rebaseJournalFrames(journal: Journal, keyframeRoot: string): Journal {
  const move = <T extends {uri: string}>(item: T): T => {
    const uri = rebaseToRoot(item.uri, keyframeRoot);
    return uri === item.uri ? item : {...item, uri};
  };
  return {...journal, entries: journal.entries.map((entry) => ({
    ...entry, evidence: entry.evidence.map(move), ...(entry.sourceFrames ? {sourceFrames: entry.sourceFrames.map(move)} : {}),
  }))};
}

export function journalReferencesFrame(journal: Journal, uri: string): boolean {
  return journal.entries.some((entry) => entry.evidence.some((item) => item.uri === uri) ||
    entry.sourceFrames?.some((item) => item.uri === uri));
}

/** Old per-batch journals remain readable; all new journals use event entries. */
export function parseSavedJournal(text: string): Journal {
  const value = JSON.parse(text) as Journal;
  if (value?.language !== undefined && value.language !== 'en' && value.language !== 'zh') throw new Error('Invalid journal language');
  const validSource = (item: JournalSource) => item && typeof item.uri === 'string' &&
    typeof item.requestId === 'string' && Number.isFinite(item.createdAt);
  if (!value || (value.version !== 1 && value.version !== 2) || typeof value.day !== 'string' ||
    !Array.isArray(value.entries) || !value.entries.every((entry) => entry &&
      typeof entry.summary === 'string' && Number.isFinite(entry.startAt) && Number.isFinite(entry.endAt) &&
      entry.startAt <= entry.endAt && Array.isArray(entry.evidence) && entry.evidence.length > 0 &&
      entry.evidence.every(validSource))) throw new Error('The saved journal is invalid and was not loaded.');
  if (value.version === 2) {
    if (typeof value.overview !== 'string' || !Number.isSafeInteger(value.excludedFrames) || value.excludedFrames! < 0 ||
      !value.entries.every((entry) => {
        if (!Array.isArray(entry.sourceFrames) || !entry.sourceFrames.length || !entry.sourceFrames.every(validSource) ||
          entry.evidence.length > 3 || !['model', 'observations'].includes(entry.summarySource ?? '')) return false;
        const ids = new Set(entry.sourceFrames.map((row) => row.requestId));
        return ids.size === entry.sourceFrames.length && entry.evidence.every((photo) =>
          entry.sourceFrames!.some((row) => row.requestId === photo.requestId && row.uri === photo.uri));
      })) throw new Error('The saved event journal is invalid and was not loaded.');
  }
  return value;
}
