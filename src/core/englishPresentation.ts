import type {Journal} from './journal';
import type {KeyframeRecord} from './keyframeRepository';
import {observationSummary} from './journalEvents';
import type {AppLanguage} from './language';

const hasChinese = (text: string) => /[\u3400-\u9fff]/.test(text);
const legacyReasons: Record<string, string> = {
  '本次记录的首个清晰帧': 'First sharp frame of this session',
  '达到最长关键帧间隔，保留清晰帧': 'Maximum keyframe gap reached; sharp frame kept',
  '画面模糊或缺少纹理': 'Blurry or low-texture image',
  '与上一关键帧相似': 'Similar to the previous keyframe',
  '采集已停止': 'Capture stopped',
};

/** Translate legacy system metadata for display, leaving saved records intact. */
export function englishCaptureReason(reason: string): string {
  if (legacyReasons[reason]) return legacyReasons[reason];
  const change = /^视觉变化\s+([\d.]+)%$/.exec(reason);
  if (change) return `Visual change ${change[1]}%`;
  if (reason.startsWith('VLM 复核失败，按视觉变化保留：')) return 'VLM check failed; kept by visual filter';
  return hasChinese(reason) ? 'Saved by an earlier version of the keyframe filter' : reason;
}

export function englishError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return hasChinese(message) ? 'An earlier operation failed. Please retry to refresh this status.' : message;
}

/** Do not silently translate or overwrite old generated prose. Reconstruct an
 * explicitly labeled English preview from its structured photo observations.
 */
export function presentJournalInEnglish(journal: Journal): Journal {
  return presentJournalInLanguage(journal, 'en');
}

export function presentJournalInLanguage(journal: Journal, language: AppLanguage): Journal {
  const matches = (text: string) => language === 'zh' ? hasChinese(text) : !hasChinese(text);
  if ((!journal.language || journal.language === language) && (journal.overview === undefined || matches(journal.overview)) &&
    journal.entries.every((entry) => matches(entry.summary))) return journal;
  const entries = journal.entries.map((entry) => {
    if (matches(entry.summary)) return entry;
    const records: KeyframeRecord[] = entry.evidence.map(({scene, ...source}) => ({...source,
      reason: 'Journal source', visualNovelty: 0,
      description: {status: 'complete', scene, schemaVersion: 1, model: journal.model,
        describedAt: journal.generatedAt, durationMs: 0},
    }));
    return {...entry, summary: observationSummary({records, stableRecords: records}, language), summarySource: 'observations' as const};
  });
  return {...journal, entries, language,
    overview: language === 'zh'
      ? (entries.length ? `当天整理出 ${entries.length} 段场景记录。${[...new Set(entries.map((entry) => entry.summary))].slice(0, 3).join('')}`
        : '当天的描述信息不足，暂时无法整理出有意义的事件。原始照片仍可查看。')
      : (entries.length ? `${entries.length} recorded event(s). ${[...new Set(entries.map((entry) => entry.summary))].slice(0, 3).join(' ')}`
        : 'There is not enough descriptive information to form events for this day. Original photos are still available.'),
  };
}
