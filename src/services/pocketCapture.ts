import {NativeModules, Platform} from 'react-native';
import {parsePocketPhotos} from '../core/pocketImport';

export type PocketState = {active: boolean; starting: boolean; importing: boolean; phase: string; message: string; saved: number; buttonId: string};
export const pocketSupported = Platform.OS === 'android' && !!NativeModules.PocketCapture;
export const pocketNative = NativeModules.PocketCapture as {
  status(): Promise<string>; enable(language: string, transfer: string): Promise<void>;
  disable(): Promise<void>; toggle(): Promise<void>; resetFault(): Promise<void>;
  acquireForeground(): Promise<string>; releaseForeground(token: string, safe: boolean): Promise<void>;
  beginImport(): Promise<string>; acknowledge(token: string, id: string): Promise<void>; endImport(token: string): Promise<void>;
} | undefined;
export const emptyPocketState: PocketState = {active: false, starting: false, importing: false, phase: 'off', message: 'Pocket mode is off', saved: 0, buttonId: ''};
export async function pocketStatus(): Promise<PocketState> {
  if (!pocketNative) return emptyPocketState;
  return JSON.parse(await pocketNative.status());
}
export async function beginPocketImport() {
  if (!pocketNative) throw new Error('Install the updated Android build to use pocket mode');
  // Do not release a lease owned by another caller if beginImport itself fails.
  const result = JSON.parse(await pocketNative.beginImport()) as {token: string; photos: unknown};
  if (typeof result.token !== 'string' || !result.token) throw new Error('Invalid pocket import lease');
  try { return {token: result.token, photos: parsePocketPhotos(JSON.stringify(result.photos))}; }
  catch (error) { await pocketNative.endImport(result.token); throw error; }
}
