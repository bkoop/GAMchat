import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  concatBytes,
  randomBytes,
  utf8ToBytes,
} from './encoding.js';
import type { LocalIdentity, PublicIdentity } from './identity.js';

export const SYMMETRIC_KEY_BYTES = 32;
export const XCHACHA_NONCE_BYTES = 24;

export interface EncryptedBlob {
  /** Base64url 24-byte nonce for XChaCha20-Poly1305. */
  nonce: string;
  /** Base64url ciphertext including 16-byte Poly1305 auth tag. */
  ciphertext: string;
}

export interface PairwiseCiphertext extends EncryptedBlob {
  /** Base64url 32-byte random salt fed into HKDF-SHA256. */
  salt: string;
}

export interface SenderKeyState {
  groupId: string;
  senderId: string;
  epoch: number;
  /** Base64url 32-byte symmetric key for this (groupId, senderId, epoch). */
  chainKey: string;
  createdAt: number;
}

/**
 * Derive a pairwise XChaCha20-Poly1305 key using X25519 ECDH + HKDF-SHA256.
 */
function derivePairwiseKey(
  myEncryptionPriv: Uint8Array,
  peerEncryptionPub: Uint8Array,
  salt: Uint8Array,
  context: string
): Uint8Array {
  const sharedSecret = x25519.getSharedSecret(myEncryptionPriv, peerEncryptionPub);
  const info = utf8ToBytes(`gamchat:dm:v1:${context}`);
  return hkdf(sha256, sharedSecret, salt, info, SYMMETRIC_KEY_BYTES);
}

/**
 * Encrypt arbitrary plaintext bytes for a single peer using X25519 + HKDF-SHA256
 * + XChaCha20-Poly1305 with authenticated associated data (AAD).
 */
export function encryptPairwise(
  sender: LocalIdentity,
  recipient: PublicIdentity,
  plaintext: Uint8Array,
  context: string,
  aad: Uint8Array
): PairwiseCiphertext {
  const myPriv = base64UrlToBytes(sender.encryptionPrivateKey);
  const peerPub = base64UrlToBytes(recipient.encryptionPublicKey);
  const salt = randomBytes(32);
  const nonce = randomBytes(XCHACHA_NONCE_BYTES);
  const key = derivePairwiseKey(myPriv, peerPub, salt, context);
  const cipher = xchacha20poly1305(key, nonce, aad);
  const ciphertext = cipher.encrypt(plaintext);
  return {
    salt: bytesToBase64Url(salt),
    nonce: bytesToBase64Url(nonce),
    ciphertext: bytesToBase64Url(ciphertext),
  };
}

/**
 * Decrypt a pairwise XChaCha20-Poly1305 payload sent by `sender`.
 */
export function decryptPairwise(
  recipient: LocalIdentity,
  sender: PublicIdentity,
  encrypted: PairwiseCiphertext,
  context: string,
  aad: Uint8Array
): Uint8Array {
  const myPriv = base64UrlToBytes(recipient.encryptionPrivateKey);
  const senderPub = base64UrlToBytes(sender.encryptionPublicKey);
  const salt = base64UrlToBytes(encrypted.salt);
  const nonce = base64UrlToBytes(encrypted.nonce);
  const ciphertext = base64UrlToBytes(encrypted.ciphertext);
  if (salt.byteLength !== 32) throw new Error('Invalid HKDF salt length');
  if (nonce.byteLength !== XCHACHA_NONCE_BYTES) throw new Error('Invalid nonce length');

  const key = derivePairwiseKey(myPriv, senderPub, salt, context);
  const cipher = xchacha20poly1305(key, nonce, aad);
  return cipher.decrypt(ciphertext);
}

/**
 * Encrypt a UTF-8 JSON object for a single peer.
 */
export function encryptPairwiseJson(
  sender: LocalIdentity,
  recipient: PublicIdentity,
  payload: unknown,
  context: string,
  aadString: string
): PairwiseCiphertext {
  return encryptPairwise(
    sender,
    recipient,
    utf8ToBytes(JSON.stringify(payload)),
    context,
    utf8ToBytes(aadString)
  );
}

/**
 * Decrypt a UTF-8 JSON object sent by a single peer.
 */
export function decryptPairwiseJson<T>(
  recipient: LocalIdentity,
  sender: PublicIdentity,
  encrypted: PairwiseCiphertext,
  context: string,
  aadString: string
): T {
  const plain = decryptPairwise(recipient, sender, encrypted, context, utf8ToBytes(aadString));
  return JSON.parse(bytesToUtf8(plain)) as T;
}

/**
 * Generate a new random group Sender Key for the given (groupId, senderId, epoch).
 */
export function createSenderKey(
  groupId: string,
  senderId: string,
  epoch: number
): SenderKeyState {
  return {
    groupId,
    senderId,
    epoch,
    chainKey: bytesToBase64Url(randomBytes(SYMMETRIC_KEY_BYTES)),
    createdAt: Date.now(),
  };
}

/**
 * Derive a unique per-message symmetric key from a Sender Key epoch + message ID.
 */
function deriveGroupMessageKey(senderKey: SenderKeyState, messageId: string): Uint8Array {
  const chainBytes = base64UrlToBytes(senderKey.chainKey);
  const salt = sha256(concatBytes(utf8ToBytes(senderKey.groupId), utf8ToBytes(':'), utf8ToBytes(messageId)));
  const info = utf8ToBytes(`gamchat:group:v1:${senderKey.senderId}:${senderKey.epoch}`);
  return hkdf(sha256, chainBytes, salt, info, SYMMETRIC_KEY_BYTES);
}

/**
 * Encrypt a group message payload under the sender's current epoch Sender Key.
 */
export function encryptWithSenderKey(
  senderKey: SenderKeyState,
  messageId: string,
  plaintext: Uint8Array,
  aad: Uint8Array
): EncryptedBlob {
  const nonce = randomBytes(XCHACHA_NONCE_BYTES);
  const key = deriveGroupMessageKey(senderKey, messageId);
  const ciphertext = xchacha20poly1305(key, nonce, aad).encrypt(plaintext);
  return {
    nonce: bytesToBase64Url(nonce),
    ciphertext: bytesToBase64Url(ciphertext),
  };
}

/**
 * Decrypt a group message payload using the sender's distributed epoch Sender Key.
 */
export function decryptWithSenderKey(
  senderKey: SenderKeyState,
  messageId: string,
  encrypted: EncryptedBlob,
  aad: Uint8Array
): Uint8Array {
  const nonce = base64UrlToBytes(encrypted.nonce);
  const ciphertext = base64UrlToBytes(encrypted.ciphertext);
  if (nonce.byteLength !== XCHACHA_NONCE_BYTES) throw new Error('Invalid nonce length');
  const key = deriveGroupMessageKey(senderKey, messageId);
  return xchacha20poly1305(key, nonce, aad).decrypt(ciphertext);
}

/**
 * Encrypt raw bytes (images, files, voice notes) with a fresh 32-byte key.
 */
export function encryptSymmetric(plaintext: Uint8Array): {
  key: Uint8Array;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
} {
  const key = randomBytes(SYMMETRIC_KEY_BYTES);
  const nonce = randomBytes(XCHACHA_NONCE_BYTES);
  const ciphertext = xchacha20poly1305(key, nonce).encrypt(plaintext);
  return { key, nonce, ciphertext };
}

/**
 * Decrypt raw bytes encrypted with `encryptSymmetric`.
 */
export function decryptSymmetric(
  ciphertext: Uint8Array,
  key: Uint8Array,
  nonce: Uint8Array
): Uint8Array {
  return xchacha20poly1305(key, nonce).decrypt(ciphertext);
}

/**
 * Compute SHA-256 hex/base64url integrity digest.
 */
export function digestBytesBase64Url(data: Uint8Array): string {
  return bytesToBase64Url(sha256(data));
}
