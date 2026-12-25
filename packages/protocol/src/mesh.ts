import {
  bytesToBase64Url,
  bytesToUtf8,
  randomBytes,
  utf8ToBytes,
} from './encoding.js';
import {
  createSenderKey,
  decryptPairwiseJson,
  decryptWithSenderKey,
  encryptPairwiseJson,
  encryptWithSenderKey,
  type SenderKeyState,
} from './crypto.js';
import {
  PROTOCOL_VERSION,
  deriveRoomToken,
  validatePublicIdentity,
  type LocalIdentity,
  type PublicIdentity,
} from './identity.js';
import {
  buildEnvelopeAad,
  createHelloEnvelope,
  isWireEnvelope,
  signEnvelope,
  verifyEnvelopeSignature,
  type ChatMessageContent,
  type ChatPayload,
  type MediaAttachmentDescriptor,
  type WireEnvelope,
} from './messages.js';
import {
  MediaTransferAssembler,
  prepareEncryptedMediaTransfer,
} from './chunking.js';

export interface PeerTransport {
  /** Send a serialized JSON wire envelope to a connected peer. */
  sendToPeer(peerId: string, payload: string): boolean;
  /** List currently connected peer IDs for a room. */
  getConnectedPeers(roomToken: string): string[];
}

export interface RoomConfig {
  roomId: string;
  kind: 'dm' | 'group';
  /** Known/approved member public identities indexed by peerId. */
  members: Map<string, PublicIdentity>;
  /** Local sender key epoch for group rooms. */
  myEpoch: number;
}

export interface MeshSessionEvents {
  onPeerAuthenticated?: (roomId: string, peer: PublicIdentity) => void;
  onMessage?: (roomId: string, sender: PublicIdentity, payload: ChatPayload) => void;
  onReceipt?: (roomId: string, senderId: string, messageId: string, status: 'delivered' | 'read') => void;
  onTyping?: (roomId: string, senderId: string, isTyping: boolean) => void;
  onMediaReady?: (
    roomId: string,
    transferId: string,
    descriptor: MediaAttachmentDescriptor,
    data: Uint8Array
  ) => void;
  onMediaProgress?: (roomId: string, transferId: string, received: number, total: number) => void;
  onSecurityAlert?: (roomId: string, peerId: string, reason: string) => void;
}

/**
 * Transport-agnostic E2EE P2P mesh protocol session.
 *
 * Manages signed peer handshakes, pairwise DM encryption, group Sender Keys,
 * epoch rotation, chunked media assembly, and an encrypted offline outbox that
 * flushes automatically when peers connect.
 */
export class MeshSession {
  private readonly identity: LocalIdentity;
  private readonly transport: PeerTransport;
  private readonly events: MeshSessionEvents;
  private readonly rooms = new Map<string, RoomConfig>();
  private readonly roomTokenToId = new Map<string, string>();
  private readonly mySenderKeys = new Map<string, SenderKeyState>(); // roomId -> SenderKeyState
  private readonly peerSenderKeys = new Map<string, SenderKeyState>(); // `${roomId}:${senderId}:${epoch}`
  private readonly outbox = new Map<string, Array<{ targetPeerId?: string; envelope: WireEnvelope }>>();
  private readonly mediaAssembler = new MediaTransferAssembler();
  private readonly pendingDescriptors = new Map<string, { roomId: string; descriptor: MediaAttachmentDescriptor }>();

  constructor(identity: LocalIdentity, transport: PeerTransport, events: MeshSessionEvents = {}) {
    this.identity = identity;
    this.transport = transport;
    this.events = events;
  }

  /** Register a DM or group room with this session. */
  registerRoom(roomId: string, kind: 'dm' | 'group', initialMembers: PublicIdentity[] = []): string {
    const token = deriveRoomToken(roomId);
    let room = this.rooms.get(roomId);
    if (!room) {
      room = {
        roomId,
        kind,
        members: new Map(),
        myEpoch: 1,
      };
      this.rooms.set(roomId, room);
      this.roomTokenToId.set(token, roomId);
    }
    for (const m of initialMembers) {
      if (m.peerId !== this.identity.peerId) {
        room.members.set(m.peerId, m);
      }
    }
    if (kind === 'group' && !this.mySenderKeys.has(roomId)) {
      this.mySenderKeys.set(roomId, createSenderKey(roomId, this.identity.peerId, room.myEpoch));
    }
    return token;
  }

  /** Approve/add a friend's public identity to a room. */
  addMember(roomId: string, member: PublicIdentity): void {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error(`Unknown room: ${roomId}`);
    if (member.peerId === this.identity.peerId) return;
    room.members.set(member.peerId, member);
    if (room.kind === 'group') {
      this.distributeSenderKeyTo(room, member);
    }
  }

  /**
   * Remove a member from a group and rotate our Sender Key epoch so the
   * removed peer cannot decrypt future messages.
   */
  removeMemberAndRotate(roomId: string, peerId: string): number {
    const room = this.rooms.get(roomId);
    if (!room || room.kind !== 'group') throw new Error(`Not a group room: ${roomId}`);
    room.members.delete(peerId);
    return this.rotateGroupSenderKey(roomId);
  }

  /** Rotate our Sender Key epoch and distribute the fresh key to all remaining members. */
  rotateGroupSenderKey(roomId: string): number {
    const room = this.rooms.get(roomId);
    if (!room || room.kind !== 'group') throw new Error(`Not a group room: ${roomId}`);
    room.myEpoch += 1;
    this.mySenderKeys.set(roomId, createSenderKey(roomId, this.identity.peerId, room.myEpoch));
    for (const member of room.members.values()) {
      this.distributeSenderKeyTo(room, member);
    }
    return room.myEpoch;
  }

  /** Called when a WebRTC DataChannel opens to a remote peer. */
  onPeerConnected(roomId: string, peerId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const token = deriveRoomToken(roomId);
    const hello = createHelloEnvelope(this.identity, token);
    this.transport.sendToPeer(peerId, JSON.stringify(hello));

    const known = room.members.get(peerId);
    if (known && room.kind === 'group') {
      this.distributeSenderKeyTo(room, known);
    }
    this.flushOutbox(roomId, peerId);
  }

  /**
   * Encrypt and send a chat message (text, image descriptor, file, voice note, reaction).
   * If peers are offline, envelopes are stored in the encrypted in-memory outbox.
   */
  sendMessage(
    roomId: string,
    content: ChatMessageContent,
    messageId = `msg_${bytesToBase64Url(randomBytes(12))}`
  ): ChatPayload {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error(`Unknown room: ${roomId}`);
    const token = deriveRoomToken(roomId);
    const sentAt = Date.now();
    const payload: ChatPayload = { messageId, roomId, sentAt, content };

    if (room.kind === 'dm') {
      const recipients = Array.from(room.members.values());
      if (recipients.length === 0) {
        throw new Error('Cannot send DM without a recipient identity.');
      }
      const recipient = recipients[0]!;
      const aad = buildEnvelopeAad({
        v: PROTOCOL_VERSION,
        kind: 'dm',
        roomToken: token,
        senderId: this.identity.peerId,
        recipientId: recipient.peerId,
        messageId,
        timestamp: sentAt,
      });
      const encrypted = encryptPairwiseJson(this.identity, recipient, payload, token, aad);
      const env = signEnvelope(this.identity, {
        v: PROTOCOL_VERSION,
        kind: 'dm',
        roomToken: token,
        messageId,
        senderId: this.identity.peerId,
        recipientId: recipient.peerId,
        timestamp: sentAt,
        encrypted,
      });
      this.sendOrQueue(roomId, env, recipient.peerId);
    } else {
      let senderKey = this.mySenderKeys.get(roomId);
      if (!senderKey) {
        senderKey = createSenderKey(roomId, this.identity.peerId, room.myEpoch);
        this.mySenderKeys.set(roomId, senderKey);
      }
      const aad = buildEnvelopeAad({
        v: PROTOCOL_VERSION,
        kind: 'group',
        roomToken: token,
        senderId: this.identity.peerId,
        epoch: senderKey.epoch,
        messageId,
        timestamp: sentAt,
      });
      const encrypted = encryptWithSenderKey(
        senderKey,
        messageId,
        utf8ToBytes(JSON.stringify(payload)),
        utf8ToBytes(aad)
      );
      const env = signEnvelope(this.identity, {
        v: PROTOCOL_VERSION,
        kind: 'group',
        roomToken: token,
        messageId,
        senderId: this.identity.peerId,
        epoch: senderKey.epoch,
        timestamp: sentAt,
        encrypted,
      });

      const connected = this.transport.getConnectedPeers(token);
      if (connected.length === 0) {
        this.enqueue(roomId, { envelope: env });
      } else {
        const serialized = JSON.stringify(env);
        let deliveredToAllKnown = true;
        for (const peerId of connected) {
          if (room.members.has(peerId)) {
            this.transport.sendToPeer(peerId, serialized);
          }
        }
        for (const memberId of room.members.keys()) {
          if (!connected.includes(memberId)) {
            deliveredToAllKnown = false;
            this.enqueue(roomId, { targetPeerId: memberId, envelope: env });
          }
        }
        if (deliveredToAllKnown && room.members.size === 0) {
          this.enqueue(roomId, { envelope: env });
        }
      }
    }

    return payload;
  }

  /**
   * Encrypt, chunk, and transmit a media attachment (image, file, voice note)
   * followed by the E2EE chat message referencing its media key and SHA-256 hash.
   */
  sendMediaMessage(params: {
    roomId: string;
    kind: 'image' | 'file' | 'voice';
    fileName: string;
    mimeType: string;
    data: Uint8Array;
    caption?: string;
    durationMs?: number;
    waveform?: number[];
  }): ChatPayload {
    const room = this.rooms.get(params.roomId);
    if (!room) throw new Error(`Unknown room: ${params.roomId}`);
    const token = deriveRoomToken(params.roomId);

    const prepared = prepareEncryptedMediaTransfer({
      roomToken: token,
      senderId: this.identity.peerId,
      fileName: params.fileName,
      mimeType: params.mimeType,
      data: params.data,
      durationMs: params.durationMs,
      waveform: params.waveform,
    });

    const connected = this.transport.getConnectedPeers(token);
    for (const chunk of prepared.chunks) {
      const serialized = JSON.stringify(chunk);
      let sentAny = false;
      for (const peerId of connected) {
        if (room.members.has(peerId)) {
          sentAny = this.transport.sendToPeer(peerId, serialized) || sentAny;
        }
      }
      if (!sentAny) {
        this.enqueue(params.roomId, { envelope: chunk });
      }
    }

    const content: ChatMessageContent =
      params.kind === 'image'
        ? { type: 'image', caption: params.caption, attachment: prepared.descriptor }
        : params.kind === 'voice'
          ? { type: 'voice', attachment: prepared.descriptor }
          : { type: 'file', attachment: prepared.descriptor };

    return this.sendMessage(params.roomId, content);
  }

  /** Send an encrypted read or delivery receipt. */
  sendReceipt(roomId: string, messageId: string, status: 'delivered' | 'read'): void {
    const token = deriveRoomToken(roomId);
    const env = signEnvelope(this.identity, {
      v: PROTOCOL_VERSION,
      kind: 'receipt',
      roomToken: token,
      senderId: this.identity.peerId,
      messageId,
      status,
      timestamp: Date.now(),
    });
    const serialized = JSON.stringify(env);
    for (const peerId of this.transport.getConnectedPeers(token)) {
      this.transport.sendToPeer(peerId, serialized);
    }
  }

  /** Broadcast a lightweight signed typing indicator over WebRTC. */
  sendTyping(roomId: string, isTyping: boolean): void {
    const token = deriveRoomToken(roomId);
    const env = signEnvelope(this.identity, {
      v: PROTOCOL_VERSION,
      kind: 'typing',
      roomToken: token,
      senderId: this.identity.peerId,
      isTyping,
      timestamp: Date.now(),
    });
    const serialized = JSON.stringify(env);
    for (const peerId of this.transport.getConnectedPeers(token)) {
      this.transport.sendToPeer(peerId, serialized);
    }
  }

  /** Handle a raw JSON message received over a WebRTC DataChannel. */
  handleIncoming(fromPeerId: string, rawPayload: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawPayload);
    } catch {
      return;
    }
    if (!isWireEnvelope(parsed)) return;

    const roomId = this.roomTokenToId.get(parsed.roomToken);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    if (!room) return;

    if (parsed.kind === 'hello') {
      if (!validatePublicIdentity(parsed.sender) || parsed.sender.peerId !== fromPeerId) {
        this.events.onSecurityAlert?.(roomId, fromPeerId, 'Invalid peer identity proof in hello.');
        return;
      }
      if (!verifyEnvelopeSignature(parsed.sender, parsed)) {
        this.events.onSecurityAlert?.(roomId, fromPeerId, 'Hello signature verification failed.');
        return;
      }
      const existing = room.members.get(fromPeerId);
      if (
        existing &&
        (existing.signingPublicKey !== parsed.sender.signingPublicKey ||
          existing.encryptionPublicKey !== parsed.sender.encryptionPublicKey)
      ) {
        this.events.onSecurityAlert?.(
          roomId,
          fromPeerId,
          'Peer public keys changed unexpectedly! Re-verify safety number.'
        );
        return;
      }
      room.members.set(fromPeerId, parsed.sender);
      this.events.onPeerAuthenticated?.(roomId, parsed.sender);
      if (room.kind === 'group') {
        this.distributeSenderKeyTo(room, parsed.sender);
      }
      this.flushOutbox(roomId, fromPeerId);
      return;
    }

    if (parsed.kind === 'media_chunk') {
      try {
        const res = this.mediaAssembler.addChunk(parsed);
        this.events.onMediaProgress?.(roomId, parsed.transferId, res.received, res.total);
        if (res.complete) {
          this.tryCompleteMedia(parsed.transferId);
        }
      } catch (err) {
        this.events.onSecurityAlert?.(roomId, fromPeerId, (err as Error).message);
      }
      return;
    }

    const sender = room.members.get(parsed.senderId);
    if (!sender || parsed.senderId !== fromPeerId) return;
    if (!verifyEnvelopeSignature(sender, parsed)) {
      this.events.onSecurityAlert?.(roomId, fromPeerId, `Invalid ${parsed.kind} signature.`);
      return;
    }

    switch (parsed.kind) {
      case 'sender_key': {
        if (parsed.recipientId !== this.identity.peerId) return;
        const aad = buildEnvelopeAad({
          v: parsed.v,
          kind: 'sender_key',
          roomToken: parsed.roomToken,
          senderId: parsed.senderId,
          recipientId: parsed.recipientId,
          epoch: parsed.epoch,
          timestamp: parsed.timestamp,
        });
        try {
          const sk = decryptPairwiseJson<SenderKeyState>(
            this.identity,
            sender,
            parsed.encrypted,
            parsed.roomToken,
            aad
          );
          if (sk.groupId === roomId && sk.senderId === sender.peerId && sk.epoch === parsed.epoch) {
            this.peerSenderKeys.set(this.senderKeySlot(roomId, sender.peerId, sk.epoch), sk);
          }
        } catch {
          this.events.onSecurityAlert?.(roomId, fromPeerId, 'Failed to decrypt sender key.');
        }
        return;
      }

      case 'dm': {
        if (parsed.recipientId !== this.identity.peerId) return;
        const aad = buildEnvelopeAad({
          v: parsed.v,
          kind: 'dm',
          roomToken: parsed.roomToken,
          senderId: parsed.senderId,
          recipientId: parsed.recipientId,
          messageId: parsed.messageId,
          timestamp: parsed.timestamp,
        });
        try {
          const payload = decryptPairwiseJson<ChatPayload>(
            this.identity,
            sender,
            parsed.encrypted,
            parsed.roomToken,
            aad
          );
          this.registerDescriptorIfMedia(roomId, payload);
          this.events.onMessage?.(roomId, sender, payload);
          this.sendReceipt(roomId, payload.messageId, 'delivered');
        } catch {
          this.events.onSecurityAlert?.(roomId, fromPeerId, 'Failed to decrypt DM envelope.');
        }
        return;
      }

      case 'group': {
        const sk = this.peerSenderKeys.get(this.senderKeySlot(roomId, sender.peerId, parsed.epoch));
        if (!sk) {
          this.events.onSecurityAlert?.(
            roomId,
            fromPeerId,
            `Missing sender key for epoch ${parsed.epoch}.`
          );
          return;
        }
        const aad = buildEnvelopeAad({
          v: parsed.v,
          kind: 'group',
          roomToken: parsed.roomToken,
          senderId: parsed.senderId,
          epoch: parsed.epoch,
          messageId: parsed.messageId,
          timestamp: parsed.timestamp,
        });
        try {
          const plain = decryptWithSenderKey(sk, parsed.messageId, parsed.encrypted, utf8ToBytes(aad));
          const payload = JSON.parse(bytesToUtf8(plain)) as ChatPayload;
          this.registerDescriptorIfMedia(roomId, payload);
          this.events.onMessage?.(roomId, sender, payload);
          this.sendReceipt(roomId, payload.messageId, 'delivered');
        } catch {
          this.events.onSecurityAlert?.(roomId, fromPeerId, 'Failed to decrypt group envelope.');
        }
        return;
      }

      case 'receipt':
        this.events.onReceipt?.(roomId, sender.peerId, parsed.messageId, parsed.status);
        return;

      case 'typing':
        this.events.onTyping?.(roomId, sender.peerId, parsed.isTyping);
        return;
    }
  }

  getOutboxCount(roomId: string): number {
    return this.outbox.get(roomId)?.length ?? 0;
  }

  private distributeSenderKeyTo(room: RoomConfig, recipient: PublicIdentity): void {
    const sk = this.mySenderKeys.get(room.roomId);
    if (!sk) return;
    const token = deriveRoomToken(room.roomId);
    const timestamp = Date.now();
    const aad = buildEnvelopeAad({
      v: PROTOCOL_VERSION,
      kind: 'sender_key',
      roomToken: token,
      senderId: this.identity.peerId,
      recipientId: recipient.peerId,
      epoch: sk.epoch,
      timestamp,
    });
    const encrypted = encryptPairwiseJson(this.identity, recipient, sk, token, aad);
    const env = signEnvelope(this.identity, {
      v: PROTOCOL_VERSION,
      kind: 'sender_key',
      roomToken: token,
      senderId: this.identity.peerId,
      recipientId: recipient.peerId,
      epoch: sk.epoch,
      timestamp,
      encrypted,
    });
    this.transport.sendToPeer(recipient.peerId, JSON.stringify(env));
  }

  private registerDescriptorIfMedia(roomId: string, payload: ChatPayload): void {
    const c = payload.content;
    if (c.type === 'image' || c.type === 'file' || c.type === 'voice') {
      this.pendingDescriptors.set(c.attachment.transferId, { roomId, descriptor: c.attachment });
      this.tryCompleteMedia(c.attachment.transferId);
    }
  }

  private tryCompleteMedia(transferId: string): void {
    const entry = this.pendingDescriptors.get(transferId);
    if (!entry || !this.mediaAssembler.hasCompleted(transferId)) return;
    try {
      const plaintext = this.mediaAssembler.decryptTransfer(entry.descriptor);
      if (plaintext) {
        this.pendingDescriptors.delete(transferId);
        this.events.onMediaReady?.(entry.roomId, transferId, entry.descriptor, plaintext);
      }
    } catch (err) {
      this.events.onSecurityAlert?.(entry.roomId, 'media', (err as Error).message);
    }
  }

  private sendOrQueue(roomId: string, envelope: WireEnvelope, targetPeerId: string): void {
    const sent = this.transport.sendToPeer(targetPeerId, JSON.stringify(envelope));
    if (!sent) {
      this.enqueue(roomId, { targetPeerId, envelope });
    }
  }

  private enqueue(
    roomId: string,
    item: { targetPeerId?: string; envelope: WireEnvelope }
  ): void {
    let list = this.outbox.get(roomId);
    if (!list) {
      list = [];
      this.outbox.set(roomId, list);
    }
    list.push(item);
  }

  private flushOutbox(roomId: string, peerId: string): void {
    const list = this.outbox.get(roomId);
    if (!list || list.length === 0) return;
    const remaining: typeof list = [];
    for (const item of list) {
      if (!item.targetPeerId || item.targetPeerId === peerId) {
        const sent = this.transport.sendToPeer(peerId, JSON.stringify(item.envelope));
        if (!sent) remaining.push(item);
      } else {
        remaining.push(item);
      }
    }
    if (remaining.length === 0) {
      this.outbox.delete(roomId);
    } else {
      this.outbox.set(roomId, remaining);
    }
  }

  private senderKeySlot(roomId: string, senderId: string, epoch: number): string {
    return `${roomId}:${senderId}:${epoch}`;
  }
}
