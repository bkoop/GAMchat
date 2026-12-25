import {
  base64UrlToBytes,
  bytesToBase64Url,
  concatBytes,
  constantTimeEqual,
  randomBytes,
} from './encoding.js';
import {
  decryptSymmetric,
  digestBytesBase64Url,
  encryptSymmetric,
} from './crypto.js';
import { PROTOCOL_VERSION } from './identity.js';
import type { MediaAttachmentDescriptor, MediaChunkEnvelope } from './messages.js';

/** 16 KB raw slice (~21.3 KB base64url) stays safely under WebRTC SCTP limits. */
export const MEDIA_CHUNK_SIZE = 16 * 1024;
/** Maximum allowed attachment size (25 MB) to protect mobile memory. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export interface PreparedMediaTransfer {
  descriptor: MediaAttachmentDescriptor;
  chunks: MediaChunkEnvelope[];
}

/**
 * Encrypt an attachment (image, file, or voice note) with a fresh 32-byte key
 * and split the ciphertext into WebRTC-safe chunks.
 */
export function prepareEncryptedMediaTransfer(params: {
  roomToken: string;
  senderId: string;
  fileName: string;
  mimeType: string;
  data: Uint8Array;
  durationMs?: number;
  waveform?: number[];
  chunkSize?: number;
}): PreparedMediaTransfer {
  const chunkSize = params.chunkSize ?? MEDIA_CHUNK_SIZE;
  if (params.data.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new Error(`Attachment exceeds maximum size of ${MAX_ATTACHMENT_BYTES} bytes.`);
  }
  if (chunkSize <= 0) {
    throw new Error('Chunk size must be positive.');
  }

  const transferId = `tx_${bytesToBase64Url(randomBytes(12))}`;
  const { key, nonce, ciphertext } = encryptSymmetric(params.data);
  const sha256 = digestBytesBase64Url(ciphertext);

  const total = Math.max(1, Math.ceil(ciphertext.byteLength / chunkSize));
  const chunks: MediaChunkEnvelope[] = [];
  for (let i = 0; i < total; i++) {
    const slice = ciphertext.slice(i * chunkSize, (i + 1) * chunkSize);
    chunks.push({
      v: PROTOCOL_VERSION,
      kind: 'media_chunk',
      roomToken: params.roomToken,
      senderId: params.senderId,
      transferId,
      index: i,
      total,
      data: bytesToBase64Url(slice),
    });
  }

  const descriptor: MediaAttachmentDescriptor = {
    transferId,
    fileName: params.fileName,
    mimeType: params.mimeType,
    byteLength: params.data.byteLength,
    mediaKey: bytesToBase64Url(key),
    nonce: bytesToBase64Url(nonce),
    sha256,
    durationMs: params.durationMs,
    waveform: params.waveform,
  };

  return { descriptor, chunks };
}

interface TransferBuffer {
  total: number;
  chunks: Map<number, Uint8Array>;
  receivedAt: number;
}

/**
 * Reassembles incoming encrypted media chunks, verifies the full ciphertext
 * SHA-256 digest, and decrypts using the key carried in the E2EE chat message.
 */
export class MediaTransferAssembler {
  private readonly buffers = new Map<string, TransferBuffer>();
  private readonly completed = new Map<string, Uint8Array>();

  /**
   * Store a chunk. Returns `{ complete: true }` once all chunks for `transferId`
   * have arrived (note: chunks may arrive before or after the chat descriptor).
   */
  addChunk(chunk: MediaChunkEnvelope): { received: number; total: number; complete: boolean } {
    if (chunk.total <= 0 || chunk.index < 0 || chunk.index >= chunk.total) {
      throw new Error('Invalid media chunk bounds.');
    }

    let buf = this.buffers.get(chunk.transferId);
    if (!buf) {
      buf = { total: chunk.total, chunks: new Map(), receivedAt: Date.now() };
      this.buffers.set(chunk.transferId, buf);
    }
    if (buf.total !== chunk.total) {
      throw new Error('Mismatched total chunk count for transfer.');
    }

    buf.chunks.set(chunk.index, base64UrlToBytes(chunk.data));
    const complete = buf.chunks.size === buf.total;
    if (complete) {
      const ordered: Uint8Array[] = [];
      for (let i = 0; i < buf.total; i++) {
        ordered.push(buf.chunks.get(i)!);
      }
      this.completed.set(chunk.transferId, concatBytes(...ordered));
      this.buffers.delete(chunk.transferId);
    }
    return { received: complete ? buf.total : buf.chunks.size, total: buf.total, complete };
  }

  hasCompleted(transferId: string): boolean {
    return this.completed.has(transferId);
  }

  getProgress(transferId: string): { received: number; total: number } | null {
    if (this.completed.has(transferId)) return { received: 1, total: 1 };
    const buf = this.buffers.get(transferId);
    if (!buf) return null;
    return { received: buf.chunks.size, total: buf.total };
  }

  /**
   * Verify SHA-256 integrity of the assembled ciphertext and decrypt it.
   * Returns `null` if chunks are still missing. Throws on integrity or auth failure.
   */
  decryptTransfer(descriptor: MediaAttachmentDescriptor): Uint8Array | null {
    const ciphertext = this.completed.get(descriptor.transferId);
    if (!ciphertext) return null;

    const expectedHash = base64UrlToBytes(descriptor.sha256);
    const actualHash = base64UrlToBytes(digestBytesBase64Url(ciphertext));
    if (!constantTimeEqual(expectedHash, actualHash)) {
      this.completed.delete(descriptor.transferId);
      throw new Error('Media ciphertext SHA-256 integrity check failed.');
    }

    const key = base64UrlToBytes(descriptor.mediaKey);
    const nonce = base64UrlToBytes(descriptor.nonce);
    const plaintext = decryptSymmetric(ciphertext, key, nonce);
    this.completed.delete(descriptor.transferId);
    return plaintext;
  }

  /** Remove stale partial transfers older than `maxAgeMs`. */
  prune(maxAgeMs = 10 * 60 * 1000, now = Date.now()): void {
    for (const [id, buf] of this.buffers.entries()) {
      if (now - buf.receivedAt > maxAgeMs) {
        this.buffers.delete(id);
      }
    }
  }
}
