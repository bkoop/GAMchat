import { canonicalJson, utf8ToBytes } from './encoding.js';
import type { EncryptedBlob, PairwiseCiphertext } from './crypto.js';
import {
  PROTOCOL_VERSION,
  signData,
  verifySignature,
  type LocalIdentity,
  type PublicIdentity,
} from './identity.js';

/** Reference to an encrypted chunked attachment sent inside an E2EE chat message. */
export interface MediaAttachmentDescriptor {
  transferId: string;
  fileName: string;
  mimeType: string;
  /** Unencrypted plaintext size in bytes (for UI display). */
  byteLength: number;
  /** Base64url 32-byte XChaCha20-Poly1305 key. */
  mediaKey: string;
  /** Base64url 24-byte nonce. */
  nonce: string;
  /** Base64url SHA-256 digest of the full encrypted ciphertext. */
  sha256: string;
  /** Optional voice note or video duration in milliseconds. */
  durationMs?: number;
  /** Optional normalized waveform bars (0..1) for voice notes. */
  waveform?: number[];
}

export type ChatMessageContent =
  | { type: 'text'; text: string }
  | { type: 'image'; caption?: string; attachment: MediaAttachmentDescriptor }
  | { type: 'file'; attachment: MediaAttachmentDescriptor }
  | { type: 'voice'; attachment: MediaAttachmentDescriptor }
  | { type: 'reaction'; targetMessageId: string; emoji: string }
  | { type: 'system'; text: string };

export interface ChatPayload {
  messageId: string;
  roomId: string;
  sentAt: number;
  content: ChatMessageContent;
}

export interface SignedHelloEnvelope {
  v: number;
  kind: 'hello';
  roomToken: string;
  sender: PublicIdentity;
  timestamp: number;
  signature: string;
}

export interface SignedDmEnvelope {
  v: number;
  kind: 'dm';
  roomToken: string;
  messageId: string;
  senderId: string;
  recipientId: string;
  timestamp: number;
  encrypted: PairwiseCiphertext;
  signature: string;
}

export interface SignedGroupEnvelope {
  v: number;
  kind: 'group';
  roomToken: string;
  messageId: string;
  senderId: string;
  epoch: number;
  timestamp: number;
  encrypted: EncryptedBlob;
  signature: string;
}

export interface SignedSenderKeyEnvelope {
  v: number;
  kind: 'sender_key';
  roomToken: string;
  senderId: string;
  recipientId: string;
  epoch: number;
  timestamp: number;
  encrypted: PairwiseCiphertext;
  signature: string;
}

export interface SignedReceiptEnvelope {
  v: number;
  kind: 'receipt';
  roomToken: string;
  senderId: string;
  messageId: string;
  status: 'delivered' | 'read';
  timestamp: number;
  signature: string;
}

export interface SignedTypingEnvelope {
  v: number;
  kind: 'typing';
  roomToken: string;
  senderId: string;
  isTyping: boolean;
  timestamp: number;
  signature: string;
}

export interface MediaChunkEnvelope {
  v: number;
  kind: 'media_chunk';
  roomToken: string;
  senderId: string;
  transferId: string;
  index: number;
  total: number;
  /** Base64url encrypted slice. */
  data: string;
}

export type WireEnvelope =
  | SignedHelloEnvelope
  | SignedDmEnvelope
  | SignedGroupEnvelope
  | SignedSenderKeyEnvelope
  | SignedReceiptEnvelope
  | SignedTypingEnvelope
  | MediaChunkEnvelope;

export function buildEnvelopeAad(fields: {
  v: number;
  kind: string;
  roomToken: string;
  senderId: string;
  recipientId?: string;
  epoch?: number;
  messageId?: string;
  timestamp: number;
}): string {
  return `gamchat:aad:v1:${canonicalJson(fields)}`;
}

function envelopeSigningBytes(envelope: Omit<Exclude<WireEnvelope, MediaChunkEnvelope>, 'signature'>): Uint8Array {
  return utf8ToBytes(`gamchat:env:v1:${canonicalJson(envelope)}`);
}

export function signEnvelope<T extends Omit<Exclude<WireEnvelope, MediaChunkEnvelope>, 'signature'>>(
  identity: LocalIdentity,
  unsigned: T
): T & { signature: string } {
  return {
    ...unsigned,
    signature: signData(identity, envelopeSigningBytes(unsigned)),
  };
}

export function verifyEnvelopeSignature(
  sender: PublicIdentity,
  envelope: Exclude<WireEnvelope, MediaChunkEnvelope>
): boolean {
  const { signature, ...unsigned } = envelope;
  return verifySignature(
    sender,
    envelopeSigningBytes(unsigned as Omit<Exclude<WireEnvelope, MediaChunkEnvelope>, 'signature'>),
    signature
  );
}

export function createHelloEnvelope(
  identity: LocalIdentity,
  roomToken: string
): SignedHelloEnvelope {
  return signEnvelope(identity, {
    v: PROTOCOL_VERSION,
    kind: 'hello',
    roomToken,
    sender: {
      peerId: identity.peerId,
      displayName: identity.displayName,
      signingPublicKey: identity.signingPublicKey,
      encryptionPublicKey: identity.encryptionPublicKey,
    },
    timestamp: Date.now(),
  });
}

export function isWireEnvelope(raw: unknown): raw is WireEnvelope {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (obj.v !== PROTOCOL_VERSION) return false;
  if (typeof obj.roomToken !== 'string') return false;
  return (
    obj.kind === 'hello' ||
    obj.kind === 'dm' ||
    obj.kind === 'group' ||
    obj.kind === 'sender_key' ||
    obj.kind === 'receipt' ||
    obj.kind === 'typing' ||
    obj.kind === 'media_chunk'
  );
}
