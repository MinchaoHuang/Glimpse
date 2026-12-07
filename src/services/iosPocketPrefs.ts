import * as FileSystem from 'expo-file-system/legacy';

/**
 * iOS pocket mode settings that must survive the app being closed: the bound glasses button and, while pocket
 * mode is on, the gallery mode to restore afterwards. If the app dies mid-run, the next enable restores that
 * value instead of reading the already-disabled one.
 */
export type IosPocketPrefs = {button?: string; galleryOriginal?: boolean};

const FILE = `${FileSystem.documentDirectory}pocket-ios.json`;

export async function loadIosPocketPrefs(): Promise<IosPocketPrefs> {
  try {
    const value: unknown = JSON.parse(await FileSystem.readAsStringAsync(FILE));
    if (!value || typeof value !== 'object') return {};
    const {button, galleryOriginal} = value as Record<string, unknown>;
    return {
      ...(typeof button === 'string' && button ? {button} : {}),
      ...(typeof galleryOriginal === 'boolean' ? {galleryOriginal} : {}),
    };
  } catch { return {}; }
}

export async function saveIosPocketPrefs(prefs: IosPocketPrefs) {
  await FileSystem.writeAsStringAsync(FILE, JSON.stringify(prefs));
}
