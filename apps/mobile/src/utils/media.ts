import { base64UrlToBytes, bytesToBase64Url } from '@gamchat/protocol';

/**
 * Convert a local URI (content://, file://, blob:, data:) into raw bytes
 * using standard `fetch` (works on Expo native & web).
 */
export async function readUriAsBytes(uri: string): Promise<Uint8Array> {
  const res = await fetch(uri);
  const buffer = await res.arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * Encode raw decrypted bytes into a data URI for immediate inline image/audio playback.
 */
export function bytesToDataUri(bytes: Uint8Array, mimeType: string): string {
  // Standard base64 (not base64url) is required for RFC 2397 data URIs.
  const b64url = bytesToBase64Url(bytes);
  const std = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = std.padEnd(std.length + ((4 - (std.length % 4)) % 4), '=');
  return `data:${mimeType};base64,${padded}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function dataUriToBytes(dataUri: string): Uint8Array {
  const idx = dataUri.indexOf(',');
  const b64 = idx >= 0 ? dataUri.slice(idx + 1) : dataUri;
  return base64UrlToBytes(b64.replace(/\+/g, '-').replace(/\//g, '_'));
}
