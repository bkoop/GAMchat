/**
 * Encoding, decoding, and CSPRNG utilities for @gamchat/protocol.
 *
 * Pure TypeScript with zero Node-only or native-only dependencies so it runs
 * identically in React Native (Hermes), Node.js, and browsers.
 */

export type RandomBytesFn = (length: number) => Uint8Array;

let customRandomBytes: RandomBytesFn | null = null;

/**
 * Override the CSPRNG used across @gamchat/protocol.
 * On React Native / Expo, call `setRandomBytesProvider(Crypto.getRandomBytes)`
 * during app startup before generating keys or encrypting messages.
 */
export function setRandomBytesProvider(fn: RandomBytesFn): void {
  customRandomBytes = fn;
}

/**
 * Generate cryptographically secure random bytes.
 */
export function randomBytes(length: number): Uint8Array {
  if (length <= 0) {
    throw new Error(`Invalid random length: ${length}`);
  }
  if (customRandomBytes) {
    const out = customRandomBytes(length);
    if (out.byteLength !== length) {
      throw new Error(`CSPRNG returned ${out.byteLength} bytes, expected ${length}`);
    }
    return new Uint8Array(out);
  }
  const webCrypto = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    const out = new Uint8Array(length);
    webCrypto.getRandomValues(out);
    return out;
  }
  throw new Error(
    'No CSPRNG available. Call setRandomBytesProvider() with expo-crypto or Node crypto.randomBytes.'
  );
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function utf8ToBytes(str: string): Uint8Array {
  return textEncoder.encode(str);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

export function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const arr of arrays) total += arr.byteLength;
  const result = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    result.set(arr, offset);
    offset += arr.byteLength;
  }
  return result;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new Error('Invalid hex string length');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) {
      throw new Error('Invalid hex character');
    }
    out[i] = byte;
  }
  return out;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;
}
B64_LOOKUP['-'.charCodeAt(0)] = 62;
B64_LOOKUP['_'.charCodeAt(0)] = 63;

/**
 * URL-safe base64 encoding without padding (RFC 4648 §5).
 * Implemented manually so it works reliably on Hermes without Buffer/btoa quirks.
 */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < len ? bytes[i + 1]! : 0;
    const b2 = i + 2 < len ? bytes[i + 2]! : 0;

    out += B64_CHARS[b0 >> 2];
    out += B64_CHARS[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (i + 1 < len) {
      out += B64_CHARS[((b1 & 0x0f) << 2) | (b2 >> 6)];
    }
    if (i + 2 < len) {
      out += B64_CHARS[b2 & 0x3f];
    }
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * Decode standard or URL-safe base64 (with or without padding).
 */
export function base64UrlToBytes(input: string): Uint8Array {
  const clean = input.replace(/=+$/, '').replace(/\s+/g, '');
  if (clean.length === 0) return new Uint8Array(0);
  if (clean.length % 4 === 1) {
    throw new Error('Invalid base64url string length');
  }

  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < clean.length; i += 4) {
    const c0 = lookupB64(clean.charCodeAt(i));
    const c1 = lookupB64(clean.charCodeAt(i + 1));
    const c2 = i + 2 < clean.length ? lookupB64(clean.charCodeAt(i + 2)) : 0;
    const c3 = i + 3 < clean.length ? lookupB64(clean.charCodeAt(i + 3)) : 0;

    out[outIdx++] = (c0 << 2) | (c1 >> 4);
    if (i + 2 < clean.length) {
      out[outIdx++] = ((c1 & 0x0f) << 4) | (c2 >> 2);
    }
    if (i + 3 < clean.length) {
      out[outIdx++] = ((c2 & 0x03) << 6) | c3;
    }
  }
  return out;
}

function lookupB64(code: number): number {
  if (code >= 128) throw new Error('Invalid base64url character');
  const val = B64_LOOKUP[code]!;
  if (val === 255) throw new Error('Invalid base64url character');
  return val;
}

/**
 * Constant-time byte array equality check.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

/**
 * Canonical deterministic JSON serialization (sorted object keys recursively).
 * Used for signing envelopes and invites consistently across JS engines.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort();
  return (
    '{' +
    keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',') +
    '}'
  );
}
