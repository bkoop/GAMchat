import type { LocalIdentity, MediaAttachmentDescriptor, PublicIdentity } from '@gamchat/protocol';

export type MessageStatus = 'queued' | 'sent' | 'delivered' | 'read';

export type StoredMessageKind = 'text' | 'image' | 'file' | 'voice' | 'system';

export interface StoredMessage {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  isMine: boolean;
  kind: StoredMessageKind;
  text?: string;
  caption?: string;
  attachment?: MediaAttachmentDescriptor;
  /** Local file URI or data URI once decrypted and cached on device. */
  localUri?: string;
  sentAt: number;
  status: MessageStatus;
  transferProgress?: { received: number; total: number };
}

export interface StoredRoom {
  roomId: string;
  kind: 'dm' | 'group';
  name: string;
  members: PublicIdentity[];
  unreadCount: number;
  epoch: number;
  lastMessageText?: string;
  lastMessageAt?: number;
  createdAt: number;
}

export interface AppSettings {
  signalingUrl: string;
  stunServers: string[];
  turnServerUrl?: string;
  turnUsername?: string;
  turnCredential?: string;
}

export interface PersistedState {
  identity: LocalIdentity | null;
  rooms: StoredRoom[];
  messages: Record<string, StoredMessage[]>; // roomId -> messages
  verifiedPeers: Record<string, number>; // peerId -> verifiedAt timestamp
  settings: AppSettings;
}

export const DEFAULT_SETTINGS: AppSettings = {
  signalingUrl: 'ws://localhost:8787',
  stunServers: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'],
};

export type SignalingStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export type ScreenRoute =
  | { name: 'chats' }
  | { name: 'room'; roomId: string }
  | { name: 'invite'; roomId?: string }
  | { name: 'verify'; roomId: string }
  | { name: 'settings' };
