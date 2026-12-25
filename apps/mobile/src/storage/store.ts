import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LocalIdentity } from '@gamchat/protocol';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type PersistedState,
  type StoredMessage,
  type StoredRoom,
} from '../types';

const IDENTITY_KEY = 'gamchat.identity.v1';
const ROOMS_KEY = 'gamchat.rooms.v1';
const MESSAGES_KEY = 'gamchat.messages.v1';
const VERIFIED_KEY = 'gamchat.verified.v1';
const SETTINGS_KEY = 'gamchat.settings.v1';

/**
 * Save identity keys in hardware-backed SecureStore on iOS/Android.
 * On web preview, falls back to localStorage (with clear user notice in Settings).
 */
export async function saveIdentity(identity: LocalIdentity): Promise<void> {
  const serialized = JSON.stringify(identity);
  if (Platform.OS === 'web') {
    await AsyncStorage.setItem(IDENTITY_KEY, serialized);
    return;
  }
  await SecureStore.setItemAsync(IDENTITY_KEY, serialized, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function loadIdentity(): Promise<LocalIdentity | null> {
  const raw =
    Platform.OS === 'web'
      ? await AsyncStorage.getItem(IDENTITY_KEY)
      : await SecureStore.getItemAsync(IDENTITY_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LocalIdentity;
  } catch {
    return null;
  }
}

export async function saveRooms(rooms: StoredRoom[]): Promise<void> {
  await AsyncStorage.setItem(ROOMS_KEY, JSON.stringify(rooms));
}

export async function saveMessages(messages: Record<string, StoredMessage[]>): Promise<void> {
  await AsyncStorage.setItem(MESSAGES_KEY, JSON.stringify(messages));
}

export async function saveVerifiedPeers(verified: Record<string, number>): Promise<void> {
  await AsyncStorage.setItem(VERIFIED_KEY, JSON.stringify(verified));
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export async function loadAllState(): Promise<PersistedState> {
  const [identity, roomsRaw, messagesRaw, verifiedRaw, settingsRaw] = await Promise.all([
    loadIdentity(),
    AsyncStorage.getItem(ROOMS_KEY),
    AsyncStorage.getItem(MESSAGES_KEY),
    AsyncStorage.getItem(VERIFIED_KEY),
    AsyncStorage.getItem(SETTINGS_KEY),
  ]);

  return {
    identity,
    rooms: safeParse<StoredRoom[]>(roomsRaw, []),
    messages: safeParse<Record<string, StoredMessage[]>>(messagesRaw, {}),
    verifiedPeers: safeParse<Record<string, number>>(verifiedRaw, {}),
    settings: {
      ...DEFAULT_SETTINGS,
      ...safeParse<Partial<AppSettings>>(settingsRaw, {}),
    },
  };
}

export async function clearAllLocalData(): Promise<void> {
  await Promise.all([
    Platform.OS === 'web'
      ? AsyncStorage.removeItem(IDENTITY_KEY)
      : SecureStore.deleteItemAsync(IDENTITY_KEY),
    AsyncStorage.removeItem(ROOMS_KEY),
    AsyncStorage.removeItem(MESSAGES_KEY),
    AsyncStorage.removeItem(VERIFIED_KEY),
    AsyncStorage.removeItem(SETTINGS_KEY),
  ]);
}

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
