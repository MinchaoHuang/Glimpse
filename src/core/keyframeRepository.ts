import {SerialQueue} from './serialQueue';
import {parseStoredScene, type SceneRecord} from './sceneRecord';
import {validFix, type FrameLocation} from './location';
import {rebaseToRoot} from './containerPath';

export type FrameDescription =
  | {status: 'pending'}
  | {status: 'failed'; error: string; attemptedAt: number}
  | {status: 'complete'; scene: SceneRecord; schemaVersion: number; model: string;
      describedAt: number; durationMs: number};

export type KeyframeRecord = {
  confidence?: number;
  /** Phone request time, NOT a sensor/EXIF timestamp. Legacy rows used processing time. */
  createdAt: number;
  receivedAt?: number;
  processedAt?: number;
  timestampSource?: 'phone-request';
  reason: string;
  requestId: string;
  uri: string;
  visualNovelty: number;
  description?: FrameDescription;
  location?: FrameLocation;
  byteCount?: number;
  sessionId?: string;
};

export interface KeyframeFiles {
  makeDirectoryAsync(uri: string, options: {intermediates: boolean}): Promise<void>;
  getInfoAsync(uri: string): Promise<{exists: boolean; size?: number}>;
  getFreeDiskStorageAsync?(): Promise<number>;
  readAsStringAsync(uri: string): Promise<string>;
  writeAsStringAsync(uri: string, value: string): Promise<void>;
  copyAsync(options: {from: string; to: string}): Promise<void>;
  moveAsync(options: {from: string; to: string}): Promise<void>;
  deleteAsync(uri: string, options: {idempotent: boolean}): Promise<void>;
}

export function createKeyframeRepository(fs: KeyframeFiles, ROOT: string) {

  const INDEX = `${ROOT}index.json`;
  const BACKUP = `${ROOT}index.backup.json`;
  const queue = new SerialQueue();

  async function readIndex(): Promise<KeyframeRecord[]> {
    await fs.makeDirectoryAsync(ROOT, {intermediates: true});
    const exists = (await fs.getInfoAsync(INDEX)).exists;
    if (!exists) {
      if ((await fs.getInfoAsync(BACKUP)).exists) throw new Error('The main index is missing and the backup may be outdated. Preserve app data for recovery.');
      return [];
    }
    // Do not turn I/O errors or a corrupt index into an empty/older database.
    const contents = await fs.readAsStringAsync(INDEX);
    let value: unknown;
    try { value = JSON.parse(contents); }
    catch { throw new Error('The keyframe index is corrupted. Writes are stopped; preserve app data for recovery.'); }
    const corrupted = 'The keyframe index or descriptions are corrupted. Writes are stopped; preserve app data for recovery.';
    if (!Array.isArray(value) || !value.every(validRecord)) throw new Error(corrupted);
    // Paths saved by an earlier iOS install are moved onto this one, and scenes saved by an earlier description version
    // are read into the current shape; the next write stores both.
    const records = (value as KeyframeRecord[]).map((row) => {
      const uri = rebaseToRoot(row.uri, ROOT);
      const description = row.description?.status === 'complete'
        ? {...row.description, scene: parseStoredScene(row.description.scene)} : row.description;
      return uri === row.uri && description === row.description ? row : {...row, uri, description};
    });
    if (new Set(records.map((row) => row.uri)).size !== records.length) throw new Error(corrupted);
    return records;
  }

  async function writeIndex(records: KeyframeRecord[], previous: KeyframeRecord[]) {
    const temp = `${INDEX}.tmp`;
    await fs.writeAsStringAsync(temp, JSON.stringify(records));
    await fs.writeAsStringAsync(`${BACKUP}.tmp`, JSON.stringify(previous));
    await fs.moveAsync({from: `${BACKUP}.tmp`, to: BACKUP});
    await fs.moveAsync({from: temp, to: INDEX});
  }

  function loadKeyframes(): Promise<KeyframeRecord[]> {
    return queue.run(readIndex);
  }

  function saveKeyframe(sourceUri: string, record: Omit<KeyframeRecord, 'uri'>) {
    return queue.run(async () => {
      const records = await readIndex();
      if (records.length >= 10_000) throw new Error('The 10,000-photo limit has been reached. Export and delete some records before capturing more.');
      if (fs.getFreeDiskStorageAsync && await fs.getFreeDiskStorageAsync() < 256 * 1024 * 1024) {
        throw new Error('Less than 256 MB of storage is available. Saving has stopped.');
      }
      const safeId = record.requestId.replace(/[^a-zA-Z0-9_-]/g, '-');
      const destination = `${ROOT}${record.createdAt}-${safeId}.jpg`;
      if ((await fs.getInfoAsync(destination)).exists) throw new Error('A keyframe with this filename already exists. It will not be overwritten.');
      const saved: KeyframeRecord = {...record, uri: destination, description: {status: 'pending'}};
      try {
        await fs.copyAsync({from: sourceUri, to: destination});
        const info = await fs.getInfoAsync(destination);
        if (!info.exists || info.size === 0) throw new Error('The copied photo is empty or missing.');
        if (info.size !== undefined) saved.byteCount = info.size;
        await writeIndex([saved, ...records], records);
      } catch (error) {
        await discardReceivedPhoto(destination);
        throw error;
      }
      return saved;
    });
  }

  function updateDescription(uri: string, description: FrameDescription) {
    return queue.run(async () => {
      const records = await readIndex();
      const index = records.findIndex((record) => record.uri === uri);
      if (index < 0) throw new Error('The keyframe to describe could not be found.');
      const updated = {...records[index]!, description};
      const next = [...records];
      next[index] = updated;
      await writeIndex(next, records);
      return updated;
    });
  }

  async function discardReceivedPhoto(uri: string) {
    await fs.deleteAsync(uri, {idempotent: true});
  }

  function deleteKeyframe(uri: string) {
    return queue.run(async () => {
      const records = await readIndex();
      const record = records.find((row) => row.uri === uri);
      if (!record || !uri.startsWith(ROOT) || !uri.endsWith('.jpg') || uri.includes('/../') || uri.includes('%2e')) throw new Error('Only saved keyframe files can be deleted.');
      // Commit removal first. A crash can leave an orphan, never a dangling indexed image.
      const remaining = records.filter((row) => row.uri !== uri);
      await writeIndex(remaining, remaining);
      await discardReceivedPhoto(uri);
    });
  }

  return {loadKeyframes, saveKeyframe, updateDescription, discardReceivedPhoto, deleteKeyframe};
}

function validRecord(value: unknown): value is KeyframeRecord {
  if (!value || typeof value !== 'object') return false;
  const row = value as KeyframeRecord;
  if (typeof row.uri !== 'string' || !row.uri || typeof row.requestId !== 'string' || !row.requestId ||
    !Number.isFinite(row.createdAt) || typeof row.reason !== 'string' ||
    !Number.isFinite(row.visualNovelty) || row.visualNovelty < 0 || row.visualNovelty > 1) return false;
  if (row.location) {
    if (!['available', 'disabled', 'permission-denied', 'unavailable', 'stale', 'inaccurate'].includes(row.location.status)) return false;
    if (row.location.status === 'available' && (!validFix(row.location.fix) || !Number.isFinite(row.location.ageMs))) return false;
  }
  if (!row.description) return true; // Legacy rows migrate lazily to pending.
  const description = row.description;
  if (description.status === 'pending') return true;
  if (description.status === 'failed') return typeof description.error === 'string' && Number.isFinite(description.attemptedAt);
  if (description.status !== 'complete' || ![1, 2].includes(description.schemaVersion) || typeof description.model !== 'string' ||
    !Number.isFinite(description.describedAt) || !Number.isFinite(description.durationMs)) return false;
  try { parseStoredScene(description.scene); return true; } catch { return false; }
}
