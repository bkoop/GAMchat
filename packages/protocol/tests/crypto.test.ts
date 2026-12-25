import { describe, expect, it } from 'vitest';
import {
  bytesToUtf8,
  createSenderKey,
  decryptPairwiseJson,
  decryptSymmetric,
  decryptWithSenderKey,
  encryptPairwiseJson,
  encryptSymmetric,
  encryptWithSenderKey,
  generateIdentity,
  toPublicIdentity,
  utf8ToBytes,
} from '../src/index.js';

describe('E2EE crypto primitives', () => {
  it('encrypts and decrypts pairwise DM payloads with AAD binding', () => {
    const alice = generateIdentity('Alice');
    const bob = generateIdentity('Bob');
    const eve = generateIdentity('Eve');

    const payload = { text: 'Meet at 8pm at the taco truck' };
    const encrypted = encryptPairwiseJson(
      alice,
      toPublicIdentity(bob),
      payload,
      'room-ctx',
      'aad-v1'
    );

    const decrypted = decryptPairwiseJson<typeof payload>(
      bob,
      toPublicIdentity(alice),
      encrypted,
      'room-ctx',
      'aad-v1'
    );
    expect(decrypted).toEqual(payload);

    // Wrong AAD must fail authentication.
    expect(() =>
      decryptPairwiseJson(bob, toPublicIdentity(alice), encrypted, 'room-ctx', 'tampered-aad')
    ).toThrow();

    // Third party cannot decrypt.
    expect(() =>
      decryptPairwiseJson(eve, toPublicIdentity(alice), encrypted, 'room-ctx', 'aad-v1')
    ).toThrow();
  });

  it('encrypts and decrypts group messages using epoch Sender Keys', () => {
    const keyEpoch1 = createSenderKey('grp_1', 'alice', 1);
    const keyEpoch2 = createSenderKey('grp_1', 'alice', 2);

    const msg = utf8ToBytes('Secret group plan');
    const aad = utf8ToBytes('group-aad');
    const blob = encryptWithSenderKey(keyEpoch1, 'm1', msg, aad);

    expect(bytesToUtf8(decryptWithSenderKey(keyEpoch1, 'm1', blob, aad))).toBe(
      'Secret group plan'
    );

    // Different messageId or rotated epoch key cannot decrypt.
    expect(() => decryptWithSenderKey(keyEpoch1, 'm2', blob, aad)).toThrow();
    expect(() => decryptWithSenderKey(keyEpoch2, 'm1', blob, aad)).toThrow();
  });

  it('encrypts and decrypts binary media symmetrically', () => {
    const raw = new Uint8Array([0, 1, 2, 3, 254, 255, 42, 99]);
    const { key, nonce, ciphertext } = encryptSymmetric(raw);
    expect(ciphertext.byteLength).toBe(raw.byteLength + 16); // Poly1305 tag
    expect(decryptSymmetric(ciphertext, key, nonce)).toEqual(raw);

    const flipped = new Uint8Array(ciphertext);
    flipped[0]! ^= 0x01;
    expect(() => decryptSymmetric(flipped, key, nonce)).toThrow();
  });
});
