import type {KeyframeRecord} from './keyframeRepository';
import {validFix} from './location';
import type {AppLanguage} from './language';

export type JournalEvent = {records: KeyframeRecord[]; stableRecords: KeyframeRecord[]};
export const EVENT_GAP_MS = 5 * 60_000;

// Normalize common caption variations, without using noisy people counts as boundaries.
const aliases: Record<string, string> = {
  laptop: 'computer', 'laptop computer': 'computer', 'desktop computer': 'computer', pc: 'computer',
  'computer monitor': 'monitor', 'computer screen': 'monitor', screen: 'monitor',
  'mobile phone': 'phone', 'cell phone': 'phone', smartphone: 'phone',
  'coffee shop': 'cafe', café: 'cafe', 'dining table': 'table', 'office chair': 'chair',
  'computer keyboard': 'keyboard', 'computer mouse': 'mouse', 'game controllers': 'game controller',
};
const genericPlaces = new Set(['room', 'indoors', 'indoor', 'outdoors', 'outdoor', 'inside', 'outside', 'computer']);

export function cleanObservation(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[.!。]+$/, '');
  if (!text || /^(?:unknown|uncertain|none|null|n\/a|placeholder|place|activity|objects?|object\s*\d+|generic setting|visible action|setting|未识别|未知|不确定)$/.test(text)) return null;
  return aliases[text] ?? text;
}

function features(row: KeyframeRecord) {
  const scene = row.description?.status === 'complete' ? row.description.scene : null;
  const place = cleanObservation(scene?.place);
  const objects = new Set((scene?.objects ?? []).map(cleanObservation).filter((v): v is string => v !== null));
  return {place, objects};
}

export function hasJournalInformation(row: KeyframeRecord): boolean {
  const {place, objects} = features(row);
  return objects.size > 0 || (place !== null && !genericPlaces.has(place));
}

function distant(a: KeyframeRecord, b: KeyframeRecord): boolean {
  if (a.location?.status !== 'available' || b.location?.status !== 'available') return false;
  const x = a.location.fix, y = b.location.fix;
  if (!validFix(x) || !validFix(y) || x.accuracyM > 100 || y.accuracyM > 100) return false;
  const radians = Math.PI / 180;
  const lat = (y.latitude - x.latitude) * radians;
  const lon = (y.longitude - x.longitude) * radians;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(x.latitude * radians) * Math.cos(y.latitude * radians) * Math.sin(lon / 2) ** 2;
  const meters = 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, h)));
  return meters > Math.max(250, 2 * (x.accuracyM + y.accuracyM));
}

function sameScene(a: KeyframeRecord, b: KeyframeRecord): boolean {
  if (distant(a, b)) return false;
  const x = features(a), y = features(b);
  let common = 0;
  for (const object of x.objects) if (y.objects.has(object)) common++;
  if (common >= 2 || (common > 0 && common / Math.min(x.objects.size, y.objects.size) >= 0.5)) return true;
  // A shared specific place can connect sparse captions, but not two rich,
  // disjoint scenes (e.g. a laptop and a meal in the same room).
  return x.place !== null && x.place === y.place && !genericPlaces.has(x.place) &&
    (!x.objects.size || !y.objects.size);
}

/** Two matching observations confirm a scene change. A brief A-B-A look-away
 * stays attached to A, but B is not used to summarize A. Never bridge long gaps.
 */
export function groupJournalEvents(records: KeyframeRecord[]): JournalEvent[] {
  const rows = records.filter(hasJournalInformation).sort((a, b) => a.createdAt - b.createdAt);
  const events: JournalEvent[] = [];
  let current: JournalEvent | undefined;
  let pending: KeyframeRecord | undefined;
  let previous: KeyframeRecord | undefined;
  const start = (items: KeyframeRecord[]): JournalEvent => ({records: [...items], stableRecords: [...items]});
  const finish = () => {
    if (current) events.push(current);
    if (pending) events.push(start([pending]));
    current = undefined; pending = undefined;
  };
  for (const row of rows) {
    if (previous && row.createdAt - previous.createdAt > EVENT_GAP_MS) finish();
    previous = row;
    if (!current) { current = start([row]); continue; }
    if (current.stableRecords.slice(-3).some((item) => sameScene(item, row))) {
      if (pending) { current.records.push(pending); pending = undefined; }
      current.records.push(row); current.stableRecords.push(row);
    } else if (!pending) {
      pending = row;
    } else if (sameScene(pending, row)) {
      events.push(current);
      current = start([pending, row]); pending = undefined;
    } else {
      // Different short observations can be real events: don't silently erase
      // them merely because they lack a second frame.
      finish(); current = start([row]);
    }
  }
  finish();
  // A-B-A can span more than one frame. Fold very short intermediate fragments
  // into the surrounding scene, but preserve sustained events and GPS moves.
  const merged: JournalEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const event = events[i]!;
    let returnedAt = -1;
    for (let j = i + 2; j < Math.min(events.length, i + 5); j++) {
      const target = events[j]!;
      const last = event.stableRecords.at(-1)!;
      if (target.records[0]!.createdAt - event.records.at(-1)!.createdAt > EVENT_GAP_MS) break;
      const brief = events.slice(i + 1, j).every((part) => part.records.length <= 2 &&
        part.records.at(-1)!.createdAt - part.records[0]!.createdAt <= 30_000 &&
        part.records.every((row) => !distant(last, row)));
      if (!brief) break;
      if (sameScene(last, target.stableRecords[0]!)) { returnedAt = j; break; }
    }
    if (returnedAt >= 0) {
      const target = events[returnedAt]!;
      const combined = {records: events.slice(i, returnedAt + 1).flatMap((part) => part.records),
        stableRecords: [...event.stableRecords, ...target.stableRecords]};
      events[returnedAt] = combined;
      i = returnedAt - 1;
    } else merged.push(event);
  }
  return merged;
}

function rankedValues(rows: KeyframeRecord[], field: 'place' | 'objects' | 'activity') {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.description?.status !== 'complete') continue;
    const scene = row.description.scene;
    const values = field === 'objects' ? scene.objects : [scene[field]];
    for (const value of new Set(values.map(cleanObservation))) {
      if (value && !(field === 'place' && genericPlaces.has(value))) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function eventObservations(event: JournalEvent) {
  const rows = event.stableRecords;
  const minimum = rows.length === 1 ? 1 : 2;
  const objects = rankedValues(rows, 'objects').filter(([, n]) => n >= minimum).slice(0, 6).map(([value]) => value.slice(0, 40));
  const place = rankedValues(rows, 'place').find(([, n]) => n >= minimum)?.[0].slice(0, 80) ?? null;
  const activity = rankedValues(rows, 'activity').find(([value, n]) =>
    !['computer', 'web', 'phone', 'book'].includes(value) && n >= Math.max(2, Math.ceil(rows.length * 0.6)))?.[0].slice(0, 80) ?? null;
  return {place, objects, activity};
}

/** Central frame, optional temporal endpoint, and a frame covering additional
 * recurring objects. No duplicate ID and no more than three thumbnails.
 */
export function representativeFrames(event: JournalEvent): KeyframeRecord[] {
  const rows = event.stableRecords;
  const counts = new Map(rankedValues(rows, 'objects'));
  const ranked = rows.map((row) => {
    const items = features(row).objects;
    const score = [...items].reduce((sum, item) => sum + (counts.get(item) ?? 0), 0) / Math.max(1, items.size);
    return {row, score};
  }).sort((a, b) => b.score - a.score || a.row.createdAt - b.row.createdAt);
  const first = ranked[0]?.row;
  if (!first) return [];
  const selected = [first];
  const last = rows.at(-1)!;
  if (last.requestId !== first.requestId && last.createdAt - first.createdAt >= 60_000) selected.push(last);
  const covered = new Set(selected.flatMap((row) => [...features(row).objects]));
  const extra = ranked.find(({row}) => !selected.some((item) => item.requestId === row.requestId) &&
    [...features(row).objects].some((item) => !covered.has(item) && (counts.get(item) ?? 0) >= 2));
  if (extra && selected.length < 3) selected.push(extra.row);
  return selected.sort((a, b) => a.createdAt - b.createdAt);
}

const chineseObjects: Record<string, string> = {
  computer: '电脑', monitor: '显示器', keyboard: '键盘', mouse: '鼠标', phone: '手机', tablet: '平板',
  desk: '书桌', table: '桌子', chair: '椅子', book: '书', notebook: '笔记本',
  cup: '杯子', plate: '盘子', food: '食物', bowl: '碗', bottle: '瓶子',
  window: '窗户', door: '门', bed: '床', sofa: '沙发', tv: '电视',
  car: '汽车', road: '道路', street: '街道', tree: '树', trees: '树木',
  office: '办公室', cafe: '咖啡馆', restaurant: '餐厅', kitchen: '厨房', bedroom: '卧室', park: '公园',
};
export function observationSummary(event: JournalEvent, language: AppLanguage = 'en'): string {
  const info = eventObservations(event);
  if (language === 'zh') {
    if (info.objects.length) return `画面记录中可见${info.objects.slice(0, 5).map((item) => chineseObjects[item] ?? item).join('、')}。`;
    if (info.place) return `画面被描述为${chineseObjects[info.place] ?? info.place}场景，具体活动不确定。`;
    return '这一时段有零散画面记录，具体场景和活动仍不确定。';
  }
  if (info.objects.length) return `Images show: ${info.objects.slice(0, 5).join(', ')}.`;
  if (info.place) return `The scene was described as ${info.place}. The activity is uncertain.`;
  return 'Sparse observations are available, but the setting and activity are uncertain.';
}
