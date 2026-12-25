import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { setRandomBytesProvider } from '@gamchat/protocol';

/**
 * Configure @gamchat/protocol to use the platform CSPRNG:
 * - iOS/Android: expo-crypto `getRandomBytes`
 * - Web: standard `crypto.getRandomValues`
 */
export function initializeCryptoRng(): void {
  if (Platform.OS === 'web') {
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      setRandomBytesProvider((length) => {
        const out = new Uint8Array(length);
        globalThis.crypto.getRandomValues(out);
        return out;
      });
      return;
    }
  }
  setRandomBytesProvider((length) => Crypto.getRandomBytes(length));
}
