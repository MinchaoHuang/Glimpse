import {SerialQueue} from './serialQueue';

export type ModelSlot = 'model' | 'projector';
export type SelectedModelFile = {fileName: string; name: string};
type StoredSelection = Partial<Record<ModelSlot, SelectedModelFile>>;
export type ModelSelection = Partial<Record<ModelSlot, SelectedModelFile & {uri: string}>>;
export interface ModelFiles {
  getInfoAsync(uri: string): Promise<{exists: boolean; size?: number; isDirectory?: boolean}>;
  makeDirectoryAsync(uri: string, options: {intermediates: boolean}): Promise<void>;
  readAsStringAsync(uri: string): Promise<string>;
  writeAsStringAsync(uri: string, value: string): Promise<void>;
  copyAsync(options: {from: string; to: string}): Promise<void>;
  moveAsync(options: {from: string; to: string}): Promise<void>;
  deleteAsync(uri: string, options: {idempotent: boolean}): Promise<void>;
}

export function createModelSelectionStore(fs: ModelFiles, root: string) {
  const queue = new SerialQueue();
  const settings = `${root}selection.json`;

  async function read(): Promise<StoredSelection> {
    if (!(await fs.getInfoAsync(settings)).exists) return {};
    const data: unknown = JSON.parse(await fs.readAsStringAsync(settings));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Saved model settings are corrupted. Select the models again.');
    const result: StoredSelection = {};
    for (const slot of ['model', 'projector'] as const) {
      const entry = (data as Record<string, unknown>)[slot];
      if (entry === undefined) continue;
      const file = entry as SelectedModelFile;
      if (!file || typeof file.fileName !== 'string' || !/^[\w.-]+\.gguf$/i.test(file.fileName) ||
        typeof file.name !== 'string' || !file.name.toLowerCase().endsWith('.gguf')) {
        throw new Error('Saved model settings are invalid. Select the models again.');
      }
      result[slot] = {fileName: file.fileName, name: file.name};
    }
    return result;
  }

  async function resolve(stored: StoredSelection): Promise<ModelSelection> {
    const selected: ModelSelection = {};
    for (const slot of ['model', 'projector'] as const) {
      const file = stored[slot];
      if (!file) continue;
      const uri = `${root}${file.fileName}`;
      const info = await fs.getInfoAsync(uri);
      if (info.exists && !info.isDirectory && (info.size ?? 0) > 0) selected[slot] = {...file, uri};
    }
    return selected;
  }

  return {
    load: () => queue.run(async () => resolve(await read())),
    save: (slot: ModelSlot, source: {uri: string; name: string}) => queue.run(async () => {
      if (!source.name.toLowerCase().endsWith('.gguf')) throw new Error('Select a .gguf file.');
      const info = await fs.getInfoAsync(source.uri);
      if (!info.exists || info.isDirectory || !(info.size && info.size > 0)) throw new Error('The model file is missing or empty.');
      const stored = await read();
      await fs.makeDirectoryAsync(root, {intermediates: true});
      const fileName = `${slot}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.gguf`;
      const uri = `${root}${fileName}`;
      try {
        await fs.copyAsync({from: source.uri, to: uri});
        if ((await fs.getInfoAsync(uri)).size !== info.size) throw new Error('The model file was not fully copied. Select it again.');
        const next = {...stored, [slot]: {fileName, name: source.name}};
        await fs.writeAsStringAsync(`${settings}.tmp`, JSON.stringify(next));
        await fs.moveAsync({from: `${settings}.tmp`, to: settings});
      } catch (error) {
        await fs.deleteAsync(uri, {idempotent: true});
        throw error;
      }
      return {fileName, name: source.name, uri};
    }),
  };
}
