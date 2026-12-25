import { describe, expect, it } from 'vitest';
import {
  MeshSession,
  deriveRoomToken,
  generateIdentity,
  toPublicIdentity,
  type ChatPayload,
  type PeerTransport,
} from '../src/index.js';

function createInMemoryBus() {
  const sessions = new Map<string, MeshSession>();
  const connected = new Map<string, Set<string>>();

  const makeTransport = (selfId: string): PeerTransport => ({
    sendToPeer(peerId: string, payload: string): boolean {
      const target = sessions.get(peerId);
      const set = connected.get(selfId);
      if (!target || !set?.has(peerId)) return false;
      target.handleIncoming(selfId, payload);
      return true;
    },
    getConnectedPeers(): string[] {
      return Array.from(connected.get(selfId) ?? []);
    },
  });

  const connect = (idA: string, idB: string, roomId: string) => {
    if (!connected.has(idA)) connected.set(idA, new Set());
    if (!connected.has(idB)) connected.set(idB, new Set());
    connected.get(idA)!.add(idB);
    connected.get(idB)!.add(idA);
    sessions.get(idA)!.onPeerConnected(roomId, idB);
    sessions.get(idB)!.onPeerConnected(roomId, idA);
  };

  return { sessions, makeTransport, connect };
}

describe('MeshSession end-to-end', () => {
  it('exchanges encrypted group messages, media, and rotates keys on member removal', () => {
    const aliceId = generateIdentity('Alice');
    const bobId = generateIdentity('Bob');
    const charlieId = generateIdentity('Charlie');

    const bus = createInMemoryBus();
    const bobMessages: ChatPayload[] = [];
    const charlieMessages: ChatPayload[] = [];
    const bobMedia: Uint8Array[] = [];
    const charlieAlerts: string[] = [];

    const alice = new MeshSession(aliceId, bus.makeTransport(aliceId.peerId));
    const bob = new MeshSession(bobId, bus.makeTransport(bobId.peerId), {
      onMessage: (_r, _s, p) => bobMessages.push(p),
      onMediaReady: (_r, _id, _desc, data) => bobMedia.push(data),
    });
    const charlie = new MeshSession(charlieId, bus.makeTransport(charlieId.peerId), {
      onMessage: (_r, _s, p) => charlieMessages.push(p),
      onSecurityAlert: (_r, _p, reason) => charlieAlerts.push(reason),
    });

    bus.sessions.set(aliceId.peerId, alice);
    bus.sessions.set(bobId.peerId, bob);
    bus.sessions.set(charlieId.peerId, charlie);

    const roomId = 'grp_test_friends';
    alice.registerRoom(roomId, 'group', [toPublicIdentity(bobId), toPublicIdentity(charlieId)]);
    bob.registerRoom(roomId, 'group', [toPublicIdentity(aliceId)]);
    charlie.registerRoom(roomId, 'group', [toPublicIdentity(aliceId)]);

    // Connect all peers to Alice.
    bus.connect(aliceId.peerId, bobId.peerId, roomId);
    bus.connect(aliceId.peerId, charlieId.peerId, roomId);

    // Group text message reaches both Bob and Charlie.
    alice.sendMessage(roomId, { type: 'text', text: 'Hey everyone!' });
    expect(bobMessages.at(-1)?.content).toEqual({ type: 'text', text: 'Hey everyone!' });
    expect(charlieMessages.at(-1)?.content).toEqual({ type: 'text', text: 'Hey everyone!' });

    // Encrypted voice note chunks arrive & decrypt on Bob.
    const voiceBytes = new Uint8Array(24_000).fill(55);
    alice.sendMediaMessage({
      roomId,
      kind: 'voice',
      fileName: 'hi.m4a',
      mimeType: 'audio/mp4',
      data: voiceBytes,
      durationMs: 2500,
    });
    expect(bobMedia).toHaveLength(1);
    expect(bobMedia[0]).toEqual(voiceBytes);

    // Remove Charlie and rotate key epoch: Charlie cannot read future messages!
    const nextEpoch = alice.removeMemberAndRotate(roomId, charlieId.peerId);
    expect(nextEpoch).toBe(2);

    const afterCount = charlieMessages.length;
    alice.sendMessage(roomId, { type: 'text', text: 'Surprise party for Charlie!' });
    expect(bobMessages.at(-1)?.content).toEqual({
      type: 'text',
      text: 'Surprise party for Charlie!',
    });
    expect(charlieMessages.length).toBe(afterCount);
    expect(deriveRoomToken(roomId).length).toBeGreaterThan(20);
  });

  it('queues offline DMs and flushes automatically when the friend reconnects', () => {
    const aliceId = generateIdentity('Alice');
    const bobId = generateIdentity('Bob');
    const bus = createInMemoryBus();
    const bobMessages: ChatPayload[] = [];

    const alice = new MeshSession(aliceId, bus.makeTransport(aliceId.peerId));
    const bob = new MeshSession(bobId, bus.makeTransport(bobId.peerId), {
      onMessage: (_r, _s, p) => bobMessages.push(p),
    });

    bus.sessions.set(aliceId.peerId, alice);
    bus.sessions.set(bobId.peerId, bob);

    const roomId = 'dm_alice_bob';
    alice.registerRoom(roomId, 'dm', [toPublicIdentity(bobId)]);
    bob.registerRoom(roomId, 'dm', [toPublicIdentity(aliceId)]);

    // Bob is offline right now -> message queues locally.
    alice.sendMessage(roomId, { type: 'text', text: 'Ping me when you land' });
    expect(alice.getOutboxCount(roomId)).toBe(1);
    expect(bobMessages).toHaveLength(0);

    // Bob comes online -> outbox flushes automatically!
    bus.connect(aliceId.peerId, bobId.peerId, roomId);
    expect(alice.getOutboxCount(roomId)).toBe(0);
    expect(bobMessages).toHaveLength(1);
    expect(bobMessages[0]?.content).toEqual({ type: 'text', text: 'Ping me when you land' });
  });
});
