import * as FileSystem from 'expo-file-system/legacy';
import {Platform, Share} from 'react-native';
import type {KeyframeRecord} from '../core/keyframeRepository';
import type {Journal} from '../core/journal';

/** User chooses a folder; never send photos or GPS to a network service. */
export async function exportData(records: KeyframeRecord[], journal: Journal | null, includePhotos: boolean) {
  if (Platform.OS !== 'android') {
    if (includePhotos) throw new Error('Photo folder export is currently supported only on Android.');
    await Share.share({message: JSON.stringify({version: 1, records, journal})});
    return;
  }
  const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!permission.granted) return;
  const folder = await FileSystem.StorageAccessFramework.makeDirectoryAsync(permission.directoryUri, `mentra-${Date.now()}`);
  const exported = [];
  for (let index = 0; index < records.length; index++) {
    const row = records[index]!;
    const name = `${row.createdAt}-${index}`;
    if (includePhotos) {
      const target = await FileSystem.StorageAccessFramework.createFileAsync(folder, name, 'image/jpeg');
      const bytes = await FileSystem.readAsStringAsync(row.uri, {encoding: FileSystem.EncodingType.Base64});
      await FileSystem.writeAsStringAsync(target, bytes, {encoding: FileSystem.EncodingType.Base64});
    }
    exported.push({...row, exportedPhoto: includePhotos ? `${name}.jpg` : null});
  }
  // Write manifest last: absence of manifest means the export was interrupted/incomplete.
  const target = await FileSystem.StorageAccessFramework.createFileAsync(folder, 'manifest', 'application/json');
  await FileSystem.writeAsStringAsync(target, JSON.stringify({version: 1, exportedAt: Date.now(), includesPhotos: includePhotos, records: exported, journal}, null, 2));
}
