import type {AppLanguage} from './language';
import {SerialQueue} from './serialQueue';

export interface LanguageFiles {
  getInfoAsync(uri: string): Promise<{exists: boolean}>;
  readAsStringAsync(uri: string): Promise<string>;
  writeAsStringAsync(uri: string, value: string): Promise<void>;
  moveAsync(options: {from: string; to: string}): Promise<void>;
}

export function createLanguagePreference(fs: LanguageFiles, uri: string) {
  const queue = new SerialQueue();
  return {
    load: () => queue.run(async (): Promise<AppLanguage> => {
      if (!(await fs.getInfoAsync(uri)).exists) return 'en';
      const text = await fs.readAsStringAsync(uri);
      try { return JSON.parse(text)?.language === 'zh' ? 'zh' : 'en'; }
      catch { return 'en'; }
    }),
    save: (language: AppLanguage) => queue.run(async () => {
      if (language !== 'en' && language !== 'zh') throw new Error('Unsupported language');
      await fs.writeAsStringAsync(`${uri}.tmp`, JSON.stringify({language}));
      await fs.moveAsync({from: `${uri}.tmp`, to: uri});
    }),
  };
}
