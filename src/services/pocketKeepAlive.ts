import {requireOptionalNativeModule} from 'expo';
import {Platform} from 'react-native';
import type {PhoneStatus} from '../core/pocketRunLog';

/** modules/pocket-keep-alive: keeps iOS pocket capture running while the phone is locked. */
type PocketKeepAliveModule = {
  start(): Promise<void>;
  stop(): Promise<void>;
  phoneStatus(): Promise<PhoneStatus>;
  wifiAddress(): string | null;
  appendRunLog(name: string, line: string): Promise<void>;
  addListener(event: 'onKeepAliveLost', listener: (event: {reason: string}) => void): {remove(): void};
};

/** Null on Android, and on iOS builds installed before this module existed. */
export const keepAlive = Platform.OS === 'ios' ? requireOptionalNativeModule<PocketKeepAliveModule>('PocketKeepAlive') : null;
