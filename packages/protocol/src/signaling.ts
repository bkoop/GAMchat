/**
 * Typed WebSocket signaling protocol between GAMchat peers and the stateless
 * signaling server.
 *
 * Privacy property: clients only send hashed `roomToken` values, never group
 * names, user display names, public identity keys, or chat content.
 */

export interface SignalingPeerJoin {
  type: 'join';
  roomToken: string;
  peerId: string;
}

export interface SignalingPeerLeave {
  type: 'leave';
  roomToken: string;
}

export interface SignalingOffer {
  type: 'offer';
  roomToken: string;
  to: string;
  sdp: string;
}

export interface SignalingAnswer {
  type: 'answer';
  roomToken: string;
  to: string;
  sdp: string;
}

export interface SignalingIceCandidate {
  type: 'ice';
  roomToken: string;
  to: string;
  candidate: {
    candidate: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
    usernameFragment?: string | null;
  };
}

export interface SignalingPing {
  type: 'ping';
}

export type ClientSignalingMessage =
  | SignalingPeerJoin
  | SignalingPeerLeave
  | SignalingOffer
  | SignalingAnswer
  | SignalingIceCandidate
  | SignalingPing;

export interface ServerPeersList {
  type: 'peers';
  roomToken: string;
  peers: string[];
}

export interface ServerPeerJoined {
  type: 'peer-joined';
  roomToken: string;
  peerId: string;
}

export interface ServerPeerLeft {
  type: 'peer-left';
  roomToken: string;
  peerId: string;
}

export interface ServerRelayedOffer {
  type: 'offer';
  roomToken: string;
  from: string;
  sdp: string;
}

export interface ServerRelayedAnswer {
  type: 'answer';
  roomToken: string;
  from: string;
  sdp: string;
}

export interface ServerRelayedIce {
  type: 'ice';
  roomToken: string;
  from: string;
  candidate: SignalingIceCandidate['candidate'];
}

export interface ServerError {
  type: 'error';
  code:
    | 'INVALID_MESSAGE'
    | 'RATE_LIMITED'
    | 'ROOM_FULL'
    | 'PEER_NOT_FOUND'
    | 'NOT_IN_ROOM'
    | 'PAYLOAD_TOO_LARGE';
  message: string;
}

export interface ServerPong {
  type: 'pong';
}

export type ServerSignalingMessage =
  | ServerPeersList
  | ServerPeerJoined
  | ServerPeerLeft
  | ServerRelayedOffer
  | ServerRelayedAnswer
  | ServerRelayedIce
  | ServerError
  | ServerPong;

const TOKEN_RE = /^[A-Za-z0-9_-]{8,128}$/;

export function isValidSignalingToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_RE.test(value);
}

/**
 * Validate untrusted JSON parsed into a ClientSignalingMessage.
 */
export function parseClientSignalingMessage(raw: unknown): ClientSignalingMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const msg = raw as Record<string, unknown>;

  switch (msg.type) {
    case 'ping':
      return { type: 'ping' };
    case 'join':
      if (!isValidSignalingToken(msg.roomToken) || !isValidSignalingToken(msg.peerId)) {
        return null;
      }
      return { type: 'join', roomToken: msg.roomToken, peerId: msg.peerId };
    case 'leave':
      if (!isValidSignalingToken(msg.roomToken)) return null;
      return { type: 'leave', roomToken: msg.roomToken };
    case 'offer':
    case 'answer':
      if (
        !isValidSignalingToken(msg.roomToken) ||
        !isValidSignalingToken(msg.to) ||
        typeof msg.sdp !== 'string' ||
        msg.sdp.length === 0 ||
        msg.sdp.length > 48_000
      ) {
        return null;
      }
      return { type: msg.type, roomToken: msg.roomToken, to: msg.to, sdp: msg.sdp };
    case 'ice': {
      if (!isValidSignalingToken(msg.roomToken) || !isValidSignalingToken(msg.to)) {
        return null;
      }
      const cand = msg.candidate;
      if (!cand || typeof cand !== 'object' || Array.isArray(cand)) return null;
      const c = cand as Record<string, unknown>;
      if (typeof c.candidate !== 'string' || c.candidate.length > 2048) return null;
      return {
        type: 'ice',
        roomToken: msg.roomToken,
        to: msg.to,
        candidate: {
          candidate: c.candidate,
          sdpMid: typeof c.sdpMid === 'string' || c.sdpMid === null ? c.sdpMid : undefined,
          sdpMLineIndex:
            typeof c.sdpMLineIndex === 'number' || c.sdpMLineIndex === null
              ? c.sdpMLineIndex
              : undefined,
          usernameFragment:
            typeof c.usernameFragment === 'string' || c.usernameFragment === null
              ? c.usernameFragment
              : undefined,
        },
      };
    }
    default:
      return null;
  }
}
