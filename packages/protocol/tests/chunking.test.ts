import { describe, expect, it } from 'vitest';
import {
  MediaTransferAssembler,
  base64UrlToBytes,
  bytesToBase64Url,
  prepareEncryptedMediaTransfer,
} from '../src/index.js';

describe('encrypted chunked media transfers', () => {
  it('chunks, reassembles out-of-order, verifies SHA-256, and decrypts', () => {
    const data = new Uint8Array(50_000);
    for (let i = 0; i < data.length; i++) data[i] = i % 251;

    const prepared = prepareEncryptedMediaTransfer({
      roomToken: 'room_tok_123456',
      senderId: 'alice_peer_id',
      fileName: 'voice-note.m4a',
      mimeType: 'audio/mp4',
      data,
      durationMs: 4200,
      waveform: [0.2, 0.8, 0.5, 0.9],
      chunkSize: 16_384,
    });

    expect(prepared.chunks.length).toBeGreaterThan(2);
    expect(prepared.descriptor.durationMs).toBe(4200);

    const assembler = new MediaTransferAssembler();
    // Deliver in reverse order to prove order-independence.
    for (const chunk of [...prepared.chunks].reverse()) {
      assembler.addChunk(chunk);
    }

    const decrypted = assembler.decryptTransfer(prepared.descriptor);
    expect(decrypted).toEqual(data);
  });

  it('rejects corrupted media chunks via SHA-256 verification', () => {
    const data = new Uint8Array(1024).fill(7);
    const prepared = prepareEncryptedMediaTransfer({
      roomToken: 'room_tok_abcdef',
      senderId: 'bob_peer_id',
      fileName: 'photo.jpg',
      mimeType: 'image/jpeg',
      data,
    });

    const badChunk = { ...prepared.chunks[0]! };
    const raw = base64UrlToBytes(badChunk.data);
    raw[0]! ^= 0xff;
    badChunk.data = bytesToBase64Url(raw);

    const assembler = new MediaTransferAssembler();
    assembler.addChunk(badChunk);

    expect(() => assembler.decryptTransfer(prepared.descriptor)).toThrow(/SHA-256/);
  });
});
