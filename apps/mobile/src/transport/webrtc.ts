import { Platform } from 'react-native';
import type {
  ClientSignalingMessage,
  PeerTransport,
  ServerSignalingMessage,
} from '@gamchat/protocol';
import type { AppSettings, SignalingStatus } from '../types';

interface RTCLikeCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

interface RTCLikeDataChannel {
  readyState: string;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: string }) => void) | null;
}

interface RTCLikePeerConnection {
  localDescription: { sdp: string; type: string } | null;
  connectionState?: string;
  createDataChannel(label: string, opts?: { ordered?: boolean }): RTCLikeDataChannel;
  createOffer(): Promise<{ sdp: string; type: string }>;
  createAnswer(): Promise<{ sdp: string; type: string }>;
  setLocalDescription(desc: unknown): Promise<void>;
  setRemoteDescription(desc: unknown): Promise<void>;
  addIceCandidate(candidate: unknown): Promise<void>;
  close(): void;
  onicecandidate: ((ev: { candidate: RTCLikeCandidate | null }) => void) | null;
  ondatachannel: ((ev: { channel: RTCLikeDataChannel }) => void) | null;
  onconnectionstatechange: (() => void) | null;
}

interface WebRTCConstructors {
  RTCPeerConnection: new (config: { iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> }) => RTCLikePeerConnection;
  RTCSessionDescription: new (init: { type: string; sdp: string }) => unknown;
  RTCIceCandidate: new (init: RTCLikeCandidate) => unknown;
}

function loadWebRTC(): WebRTCConstructors | null {
  if (Platform.OS === 'web') {
    const g = globalThis as Record<string, unknown>;
    if (g.RTCPeerConnection && g.RTCSessionDescription && g.RTCIceCandidate) {
      return {
        RTCPeerConnection: g.RTCPeerConnection as WebRTCConstructors['RTCPeerConnection'],
        RTCSessionDescription: g.RTCSessionDescription as WebRTCConstructors['RTCSessionDescription'],
        RTCIceCandidate: g.RTCIceCandidate as WebRTCConstructors['RTCIceCandidate'],
      };
    }
    return null;
  }

  try {
    // Dynamic require so Expo Go (without native WebRTC binary) degrades gracefully
    // instead of crashing on launch. Use an Expo Development Build for full P2P.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-webrtc') as Partial<WebRTCConstructors>;
    if (mod.RTCPeerConnection && mod.RTCSessionDescription && mod.RTCIceCandidate) {
      return mod as WebRTCConstructors;
    }
    return null;
  } catch {
    return null;
  }
}

export interface WebRTCMeshCallbacks {
  onSignalingStatus: (status: SignalingStatus, error?: string) => void;
  onPeerChannelOpen: (roomToken: string, peerId: string) => void;
  onPeerChannelClose: (roomToken: string, peerId: string) => void;
  onDataMessage: (peerId: string, payload: string) => void;
}

interface PeerLink {
  roomToken: string;
  peerId: string;
  pc: RTCLikePeerConnection;
  dc: RTCLikeDataChannel | null;
}

/**
 * Real WebRTC DataChannel + WebSocket signaling adapter.
 *
 * Uses polite/impolite glare handling based on lexicographical peerId ordering
 * so simultaneous offers between two friends always resolve deterministically.
 */
export class WebRTCMeshTransport implements PeerTransport {
  private readonly myPeerId: string;
  private readonly callbacks: WebRTCMeshCallbacks;
  private readonly webrtc: WebRTCConstructors | null;
  private settings: AppSettings;
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  private readonly joinedRooms = new Set<string>();
  private readonly links = new Map<string, PeerLink>(); // `${roomToken}:${peerId}`
  private readonly activePeerToChannel = new Map<string, RTCLikeDataChannel>();

  constructor(myPeerId: string, settings: AppSettings, callbacks: WebRTCMeshCallbacks) {
    this.myPeerId = myPeerId;
    this.settings = settings;
    this.callbacks = callbacks;
    this.webrtc = loadWebRTC();
  }

  get isWebRTCAvailable(): boolean {
    return this.webrtc !== null;
  }

  updateSettings(settings: AppSettings): void {
    const changed =
      settings.signalingUrl !== this.settings.signalingUrl ||
      settings.turnServerUrl !== this.settings.turnServerUrl;
    this.settings = settings;
    if (changed) {
      this.reconnect();
    }
  }

  connect(): void {
    if (this.disposed) return;
    if (!this.webrtc) {
      this.callbacks.onSignalingStatus(
        'error',
        'WebRTC native module unavailable (use an Expo Development Build or Web preview).'
      );
      return;
    }

    this.closeSocket();
    this.callbacks.onSignalingStatus('connecting');

    try {
      const ws = new WebSocket(this.settings.signalingUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.callbacks.onSignalingStatus('connected');
        for (const roomToken of this.joinedRooms) {
          this.sendSignal({ type: 'join', roomToken, peerId: this.myPeerId });
        }
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws || typeof event.data !== 'string') return;
        let msg: ServerSignalingMessage;
        try {
          msg = JSON.parse(event.data) as ServerSignalingMessage;
        } catch {
          return;
        }
        void this.handleSignal(msg);
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        this.callbacks.onSignalingStatus('error', 'Unable to reach signaling server.');
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (!this.disposed) {
          this.callbacks.onSignalingStatus('disconnected');
          this.scheduleReconnect();
        }
      };
    } catch (err) {
      this.callbacks.onSignalingStatus('error', (err as Error).message);
      this.scheduleReconnect();
    }
  }

  reconnect(): void {
    this.clearReconnect();
    this.closeAllLinks();
    this.connect();
  }

  joinRoom(roomToken: string): void {
    this.joinedRooms.add(roomToken);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.sendSignal({ type: 'join', roomToken, peerId: this.myPeerId });
    }
  }

  leaveRoom(roomToken: string): void {
    this.joinedRooms.delete(roomToken);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.sendSignal({ type: 'leave', roomToken });
    }
    for (const [key, link] of this.links.entries()) {
      if (link.roomToken === roomToken) {
        this.closeLink(key);
      }
    }
  }

  sendToPeer(peerId: string, payload: string): boolean {
    const dc = this.activePeerToChannel.get(peerId);
    if (!dc || dc.readyState !== 'open') return false;
    try {
      dc.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  getConnectedPeers(roomToken: string): string[] {
    const result: string[] = [];
    for (const link of this.links.values()) {
      if (link.roomToken === roomToken && link.dc?.readyState === 'open') {
        result.push(link.peerId);
      }
    }
    return result;
  }

  dispose(): void {
    this.disposed = true;
    this.clearReconnect();
    this.closeAllLinks();
    this.closeSocket();
  }

  private buildIceServers() {
    const servers: Array<{ urls: string | string[]; username?: string; credential?: string }> =
      this.settings.stunServers.map((url) => ({ urls: url }));
    if (this.settings.turnServerUrl?.trim()) {
      servers.push({
        urls: this.settings.turnServerUrl.trim(),
        username: this.settings.turnUsername,
        credential: this.settings.turnCredential,
      });
    }
    return servers;
  }

  private sendSignal(msg: ClientSignalingMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private async handleSignal(msg: ServerSignalingMessage): Promise<void> {
    if (!this.webrtc) return;

    switch (msg.type) {
      case 'peers':
        for (const peerId of msg.peers) {
          if (peerId !== this.myPeerId && this.myPeerId > peerId) {
            await this.initiateOffer(msg.roomToken, peerId);
          }
        }
        return;

      case 'peer-joined':
        if (msg.peerId !== this.myPeerId && this.myPeerId > msg.peerId) {
          await this.initiateOffer(msg.roomToken, msg.peerId);
        }
        return;

      case 'peer-left':
        this.closeLink(this.linkKey(msg.roomToken, msg.peerId));
        return;

      case 'offer': {
        const link = this.getOrCreateLink(msg.roomToken, msg.from);
        await link.pc.setRemoteDescription(
          new this.webrtc.RTCSessionDescription({ type: 'offer', sdp: msg.sdp })
        );
        const answer = await link.pc.createAnswer();
        await link.pc.setLocalDescription(answer);
        this.sendSignal({
          type: 'answer',
          roomToken: msg.roomToken,
          to: msg.from,
          sdp: answer.sdp,
        });
        return;
      }

      case 'answer': {
        const link = this.links.get(this.linkKey(msg.roomToken, msg.from));
        if (!link) return;
        await link.pc.setRemoteDescription(
          new this.webrtc.RTCSessionDescription({ type: 'answer', sdp: msg.sdp })
        );
        return;
      }

      case 'ice': {
        const link = this.links.get(this.linkKey(msg.roomToken, msg.from));
        if (!link) return;
        try {
          await link.pc.addIceCandidate(new this.webrtc.RTCIceCandidate(msg.candidate));
        } catch {
          // Ignore late ICE candidates arriving after connection completes.
        }
        return;
      }

      case 'error':
        this.callbacks.onSignalingStatus('error', msg.message);
        return;

      case 'pong':
        return;
    }
  }

  private async initiateOffer(roomToken: string, peerId: string): Promise<void> {
    const link = this.getOrCreateLink(roomToken, peerId);
    if (!link.dc) {
      const dc = link.pc.createDataChannel('gamchat-e2ee', { ordered: true });
      this.attachDataChannel(link, dc);
    }
    const offer = await link.pc.createOffer();
    await link.pc.setLocalDescription(offer);
    this.sendSignal({
      type: 'offer',
      roomToken,
      to: peerId,
      sdp: offer.sdp,
    });
  }

  private getOrCreateLink(roomToken: string, peerId: string): PeerLink {
    const key = this.linkKey(roomToken, peerId);
    const existing = this.links.get(key);
    if (existing) return existing;
    if (!this.webrtc) throw new Error('WebRTC unavailable');

    const pc = new this.webrtc.RTCPeerConnection({ iceServers: this.buildIceServers() });
    const link: PeerLink = { roomToken, peerId, pc, dc: null };
    this.links.set(key, link);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.sendSignal({
          type: 'ice',
          roomToken,
          to: peerId,
          candidate: {
            candidate: ev.candidate.candidate,
            sdpMid: ev.candidate.sdpMid,
            sdpMLineIndex: ev.candidate.sdpMLineIndex,
            usernameFragment: ev.candidate.usernameFragment,
          },
        });
      }
    };

    pc.ondatachannel = (ev) => {
      this.attachDataChannel(link, ev.channel);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.closeLink(key);
      }
    };

    return link;
  }

  private attachDataChannel(link: PeerLink, dc: RTCLikeDataChannel): void {
    link.dc = dc;
    dc.onopen = () => {
      this.activePeerToChannel.set(link.peerId, dc);
      this.callbacks.onPeerChannelOpen(link.roomToken, link.peerId);
    };
    dc.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        this.callbacks.onDataMessage(link.peerId, ev.data);
      }
    };
    dc.onclose = () => {
      if (this.activePeerToChannel.get(link.peerId) === dc) {
        this.activePeerToChannel.delete(link.peerId);
      }
      this.callbacks.onPeerChannelClose(link.roomToken, link.peerId);
    };
  }

  private closeLink(key: string): void {
    const link = this.links.get(key);
    if (!link) return;
    this.links.delete(key);
    if (link.dc && this.activePeerToChannel.get(link.peerId) === link.dc) {
      this.activePeerToChannel.delete(link.peerId);
    }
    try {
      link.dc?.close();
    } catch {
      // ignore
    }
    try {
      link.pc.close();
    } catch {
      // ignore
    }
    this.callbacks.onPeerChannelClose(link.roomToken, link.peerId);
  }

  private closeAllLinks(): void {
    for (const key of Array.from(this.links.keys())) {
      this.closeLink(key);
    }
  }

  private closeSocket(): void {
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnect();
    this.reconnectTimer = setTimeout(() => {
      if (!this.disposed) this.connect();
    }, 3500);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private linkKey(roomToken: string, peerId: string): string {
    return `${roomToken}:${peerId}`;
  }
}
