import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  canonicalJson,
  concatBytes,
  randomBytes,
  utf8ToBytes,
} from './encoding.js';

export const PROTOCOL_VERSION = 1;
export const DEFAULT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/** Public identity shared with friends via QR code, invite link, or peer handshake. */
export interface PublicIdentity {
  peerId: string;
  displayName: string;
  /** Base64url-encoded 32-byte Ed25519 public signing key. */
  signingPublicKey: string;
  /** Base64url-encoded 32-byte X25519 public key-agreement key. */
  encryptionPublicKey: string;
}

/** Full local identity including private keys (store ONLY in secure device storage). */
export interface LocalIdentity extends PublicIdentity {
  /** Base64url-encoded 32-byte Ed25519 private signing key. */
  signingPrivateKey: string;
  /** Base64url-encoded 32-byte X25519 private key-agreement key. */
  encryptionPrivateKey: string;
  createdAt: number;
}

/** Signed invite payload exchanged via QR code or `gamchat://invite?data=...` URL. */
export interface InvitePayload {
  v: number;
  kind: 'dm' | 'group';
  roomId: string;
  roomName?: string;
  inviter: PublicIdentity;
  signalingUrl?: string;
  createdAt: number;
  expiresAt: number;
  nonce: string;
}

export interface SignedInvite extends InvitePayload {
  signature: string;
}

/**
 * Derive a deterministic 128-bit Peer ID from an Ed25519 public key.
 */
export function derivePeerId(signingPublicKey: Uint8Array): string {
  const hash = sha256(concatBytes(utf8ToBytes('gamchat:id:v1:'), signingPublicKey));
  return bytesToBase64Url(hash.slice(0, 16));
}

/**
 * Hash a room identifier before sending it to the signaling server so the
 * relay never learns plaintext group names or room IDs.
 */
export function deriveRoomToken(roomId: string): string {
  const hash = sha256(concatBytes(utf8ToBytes('gamchat:room:v1:'), utf8ToBytes(roomId)));
  return bytesToBase64Url(hash);
}

/**
 * Derive a deterministic DM room ID shared by two peers regardless of order.
 */
export function deriveDmRoomId(peerIdA: string, peerIdB: string): string {
  const [first, second] = [peerIdA, peerIdB].sort();
  return `dm:${first}:${second}`;
}

/**
 * Generate a new random room ID for a private friend group.
 */
export function generateRoomId(): string {
  return `grp_${bytesToBase64Url(randomBytes(24))}`;
}

/**
 * Generate a fresh local Ed25519 + X25519 identity pair.
 */
export function generateIdentity(displayName: string): LocalIdentity {
  const trimmed = displayName.trim();
  if (trimmed.length === 0 || trimmed.length > 64) {
    throw new Error('Display name must be between 1 and 64 characters.');
  }

  const signingPriv = randomBytes(32);
  const signingPub = ed25519.getPublicKey(signingPriv);
  const encryptionPriv = randomBytes(32);
  const encryptionPub = x25519.getPublicKey(encryptionPriv);

  return {
    peerId: derivePeerId(signingPub),
    displayName: trimmed,
    signingPublicKey: bytesToBase64Url(signingPub),
    encryptionPublicKey: bytesToBase64Url(encryptionPub),
    signingPrivateKey: bytesToBase64Url(signingPriv),
    encryptionPrivateKey: bytesToBase64Url(encryptionPriv),
    createdAt: Date.now(),
  };
}

/**
 * Strip private keys from a LocalIdentity before sharing with peers.
 */
export function toPublicIdentity(identity: LocalIdentity): PublicIdentity {
  return {
    peerId: identity.peerId,
    displayName: identity.displayName,
    signingPublicKey: identity.signingPublicKey,
    encryptionPublicKey: identity.encryptionPublicKey,
  };
}

/**
 * Validate that a PublicIdentity has properly sized keys and a matching Peer ID.
 */
export function validatePublicIdentity(value: unknown): value is PublicIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.peerId !== 'string' || typeof v.displayName !== 'string') return false;
  if (typeof v.signingPublicKey !== 'string' || typeof v.encryptionPublicKey !== 'string') {
    return false;
  }
  if (v.displayName.trim().length === 0 || v.displayName.length > 64) return false;
  try {
    const signPub = base64UrlToBytes(v.signingPublicKey);
    const encPub = base64UrlToBytes(v.encryptionPublicKey);
    if (signPub.byteLength !== 32 || encPub.byteLength !== 32) return false;
    return derivePeerId(signPub) === v.peerId;
  } catch {
    return false;
  }
}

/**
 * Sign arbitrary UTF-8 bytes with a LocalIdentity's Ed25519 key.
 */
export function signData(identity: LocalIdentity, data: Uint8Array): string {
  const priv = base64UrlToBytes(identity.signingPrivateKey);
  const sig = ed25519.sign(data, priv);
  return bytesToBase64Url(sig);
}

/**
 * Verify an Ed25519 signature against a PublicIdentity.
 */
export function verifySignature(
  publicIdentity: PublicIdentity,
  data: Uint8Array,
  signatureBase64Url: string
): boolean {
  try {
    const pub = base64UrlToBytes(publicIdentity.signingPublicKey);
    const sig = base64UrlToBytes(signatureBase64Url);
    if (pub.byteLength !== 32 || sig.byteLength !== 64) return false;
    return ed25519.verify(sig, data, pub);
  } catch {
    return false;
  }
}

/**
 * Compute a Signal-style 60-digit Safety Number (12 groups of 5 digits) for
 * out-of-band key verification between two peers.
 * Both peers always compute the exact same number regardless of order.
 */
export function computeSafetyNumber(peerA: PublicIdentity, peerB: PublicIdentity): string {
  const matA = concatBytes(
    base64UrlToBytes(peerA.signingPublicKey),
    base64UrlToBytes(peerA.encryptionPublicKey)
  );
  const matB = concatBytes(
    base64UrlToBytes(peerB.signingPublicKey),
    base64UrlToBytes(peerB.encryptionPublicKey)
  );

  // Lexicographically sort so both sides get the identical digest.
  const firstFirst = compareBytes(matA, matB) <= 0;
  const combined = firstFirst
    ? concatBytes(utf8ToBytes('gamchat:safety:v1:'), matA, matB)
    : concatBytes(utf8ToBytes('gamchat:safety:v1:'), matB, matA);

  // Iterated SHA-256 stretching (fast on mobile while giving 64+ bytes of entropy).
  const d1 = sha256(combined);
  const d2 = sha256(concatBytes(d1, combined));
  const stream = concatBytes(d1, d2); // 64 bytes

  const groups: string[] = [];
  for (let i = 0; i < 12; i++) {
    const offset = i * 5;
    // Read 40-bit unsigned integer mod 100000
    const n =
      ((stream[offset]! * 0x100000000) +
        (stream[offset + 1]! * 0x1000000) +
        (stream[offset + 2]! * 0x10000) +
        (stream[offset + 3]! * 0x100) +
        stream[offset + 4]!) %
      100_000;
    groups.push(String(n).padStart(5, '0'));
  }
  return groups.join(' ');
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return a.length - b.length;
}

/**
 * Compute a short human-readable identity fingerprint (16 hex chars grouped).
 */
export function computeShortFingerprint(publicIdentity: PublicIdentity): string {
  const digest = sha256(
    concatBytes(
      utf8ToBytes('gamchat:fp:v1:'),
      base64UrlToBytes(publicIdentity.signingPublicKey),
      base64UrlToBytes(publicIdentity.encryptionPublicKey)
    )
  );
  const chars = Array.from(digest.slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return chars.match(/.{1,4}/g)?.join(' ') ?? chars;
}

/**
 * Create a cryptographically signed invite payload for a DM or group chat.
 */
export function createSignedInvite(
  identity: LocalIdentity,
  options: {
    kind: 'dm' | 'group';
    roomId?: string;
    roomName?: string;
    signalingUrl?: string;
    ttlMs?: number;
  }
): SignedInvite {
  const now = Date.now();
  const roomId = options.roomId ?? (options.kind === 'group' ? generateRoomId() : `dm_invite_${bytesToBase64Url(randomBytes(12))}`);
  const payload: InvitePayload = {
    v: PROTOCOL_VERSION,
    kind: options.kind,
    roomId,
    roomName: options.roomName?.trim() || undefined,
    inviter: toPublicIdentity(identity),
    signalingUrl: options.signalingUrl?.trim() || undefined,
    createdAt: now,
    expiresAt: now + (options.ttlMs ?? DEFAULT_INVITE_TTL_MS),
    nonce: bytesToBase64Url(randomBytes(16)),
  };

  const canonical = utf8ToBytes(`gamchat:invite:v1:${canonicalJson(payload)}`);
  const signature = signData(identity, canonical);
  return { ...payload, signature };
}

/**
 * Encode a SignedInvite into a compact `gamchat://invite?data=...` URL.
 */
export function encodeInviteLink(invite: SignedInvite): string {
  const encoded = bytesToBase64Url(utf8ToBytes(JSON.stringify(invite)));
  return `gamchat://invite?data=${encoded}`;
}

/**
 * Parse and cryptographically verify an invite link or raw JSON invite string.
 */
export function parseAndVerifyInvite(
  input: string,
  now = Date.now()
): { ok: true; invite: SignedInvite } | { ok: false; reason: string } {
  let rawJson: string;
  const trimmed = input.trim();

  if (trimmed.startsWith('gamchat://invite')) {
    const match = /[?&]data=([A-Za-z0-9_-]+)/.exec(trimmed);
    if (!match || !match[1]) {
      return { ok: false, reason: 'Invite link is missing data parameter.' };
    }
    try {
      rawJson = new TextDecoder().decode(base64UrlToBytes(match[1]));
    } catch {
      return { ok: false, reason: 'Invite link encoding is corrupted.' };
    }
  } else {
    rawJson = trimmed;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, reason: 'Invite payload is not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'Invite payload must be an object.' };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.v !== PROTOCOL_VERSION) {
    return { ok: false, reason: `Unsupported invite protocol version: ${String(obj.v)}` };
  }
  if (obj.kind !== 'dm' && obj.kind !== 'group') {
    return { ok: false, reason: 'Invalid invite kind.' };
  }
  if (typeof obj.roomId !== 'string' || obj.roomId.length < 4 || obj.roomId.length > 128) {
    return { ok: false, reason: 'Invalid room identifier.' };
  }
  if (!validatePublicIdentity(obj.inviter)) {
    return { ok: false, reason: 'Invalid inviter identity or Peer ID mismatch.' };
  }
  if (typeof obj.createdAt !== 'number' || typeof obj.expiresAt !== 'number') {
    return { ok: false, reason: 'Invalid invite timestamps.' };
  }
  if (obj.expiresAt < now) {
    return { ok: false, reason: 'This invite link has expired.' };
  }
  if (typeof obj.nonce !== 'string' || obj.nonce.length < 8) {
    return { ok: false, reason: 'Missing invite nonce.' };
  }
  if (typeof obj.signature !== 'string') {
    return { ok: false, reason: 'Missing invite signature.' };
  }

  const payload: InvitePayload = {
    v: obj.v,
    kind: obj.kind,
    roomId: obj.roomId,
    roomName: typeof obj.roomName === 'string' ? obj.roomName : undefined,
    inviter: obj.inviter,
    signalingUrl: typeof obj.signalingUrl === 'string' ? obj.signalingUrl : undefined,
    createdAt: obj.createdAt,
    expiresAt: obj.expiresAt,
    nonce: obj.nonce,
  };

  const canonical = utf8ToBytes(`gamchat:invite:v1:${canonicalJson(payload)}`);
  if (!verifySignature(payload.inviter, canonical, obj.signature)) {
    return { ok: false, reason: 'Invite signature verification failed.' };
  }

  return { ok: true, invite: { ...payload, signature: obj.signature } };
}
