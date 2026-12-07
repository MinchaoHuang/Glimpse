import * as FileSystem from 'expo-file-system/legacy';
import {parseSavedJournal, journalReferencesFrame, rebaseJournalFrames, type Journal} from '../core/journal';
import {SerialQueue} from '../core/serialQueue';
import {KEYFRAME_ROOT} from './keyframeStore';
const root = `${FileSystem.documentDirectory}mentra-journals/`;
const queue = new SerialQueue();
const readJournal = async (name: string) =>
  rebaseJournalFrames(parseSavedJournal(await FileSystem.readAsStringAsync(root + name)), KEYFRAME_ROOT);

export function saveJournal(journal: Journal) {
  return queue.run(async () => {
    await FileSystem.makeDirectoryAsync(root, {intermediates: true});
    const uri = `${root}${journal.day}-${journal.generatedAt}.json`;
    await FileSystem.writeAsStringAsync(`${uri}.tmp`, JSON.stringify(journal));
    await FileSystem.moveAsync({from: `${uri}.tmp`, to: uri});
    return uri;
  });
}

export async function loadLatestJournal(): Promise<Journal | null> {
  await FileSystem.makeDirectoryAsync(root, {intermediates: true});
  const names = (await FileSystem.readDirectoryAsync(root)).filter((name) => /^\d{4}-\d{2}-\d{2}-\d+\.json$/.test(name)).sort().reverse();
  if (!names[0]) return null;
  return readJournal(names[0]);
}

export function deleteJournalsForFrame(uri: string) {
  return queue.run(async () => {
    await FileSystem.makeDirectoryAsync(root, {intermediates: true});
    for (const name of await FileSystem.readDirectoryAsync(root)) {
      if (!name.endsWith('.json')) continue;
      if (journalReferencesFrame(await readJournal(name), uri)) {
        await FileSystem.deleteAsync(root + name, {idempotent: true});
      }
    }
  });
}
