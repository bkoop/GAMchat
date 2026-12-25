import { describe, expect, it } from 'vitest';
import {
  computeSafetyNumber,
  computeShortFingerprint,
  createSignedInvite,
  deriveRoomToken,
  encodeInviteLink,
  generateIdentity,
  parseAndVerifyInvite,
  toPublicIdentity,
} from '../src/index.js';

describe('identity & signed invites', () => {
  it('generates distinct identities with deterministic peer IDs', () => {
    const alice = generateIdentity('Alice');
    const bob = generateIdentity('Bob');
    expect(alice.peerId).not.toBe(bob.peerId);
    expect(alice.displayName).toBe('Alice');
    expect(toPublicIdentity(alice)).not.toHaveProperty('signingPrivateKey');
    expect(toPublicIdentity(alice)).not.toHaveProperty('encryptionPrivateKey');
  });

  it('computes symmetric 60-digit safety numbers regardless of peer order', () => {
    const alice = toPublicIdentity(generateIdentity('Alice'));
    const bob = toPublicIdentity(generateIdentity('Bob'));
    const ab = computeSafetyNumber(alice, bob);
    const ba = computeSafetyNumber(bob, alice);
    expect(ab).toBe(ba);
    expect(ab.split(' ')).toHaveLength(12);
    expect(ab).toMatch(/^(\d{5} ){11}\d{5}$/);
    expect(computeShortFingerprint(alice)).toMatch(/^[0-9A-F]{4}( [0-9A-F]{4}){3}$/);
  });

  it('hashes room IDs deterministically without exposing plaintext room names', () => {
    const t1 = deriveRoomToken('Friday Night Crew');
    const t2 = deriveRoomToken('Friday Night Crew');
    const t3 = deriveRoomToken('Weekend Hike');
    expect(t1).toBe(t2);
    expect(t1).not.toBe(t3);
    expect(t1).not.toContain('Friday');
  });

  it('creates, encodes, and verifies signed group invite links', () => {
    const alice = generateIdentity('Alice');
    const invite = createSignedInvite(alice, {
      kind: 'group',
      roomName: 'Weekend Crew',
      signalingUrl: 'wss://signal.example.com',
    });
    const link = encodeInviteLink(invite);
    expect(link.startsWith('gamchat://invite?data=')).toBe(true);

    const parsed = parseAndVerifyInvite(link);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.invite.roomName).toBe('Weekend Crew');
      expect(parsed.invite.inviter.peerId).toBe(alice.peerId);
    }
  });

  it('rejects tampered or expired invites', () => {
    const alice = generateIdentity('Alice');
    const invite = createSignedInvite(alice, { kind: 'group', roomName: 'Friends' });
    const tampered = { ...invite, roomName: 'Attackers' };
    expect(parseAndVerifyInvite(JSON.stringify(tampered)).ok).toBe(false);

    const expired = createSignedInvite(alice, { kind: 'dm', ttlMs: -1000 });
    const res = parseAndVerifyInvite(encodeInviteLink(expired));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain('expired');
    }
  });
});
