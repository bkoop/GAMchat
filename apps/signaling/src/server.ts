import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  parseClientSignalingMessage,
  type ServerSignalingMessage,
} from '@gamchat/protocol';

export interface SignalingServerOptions {
  /** Maximum simultaneous peers allowed inside a single hashed room. */
  maxRoomSize?: number;
  /** Maximum incoming WebSocket message size in bytes. */
  maxMessageBytes?: number;
  /** Maximum messages per client inside `rateLimitWindowMs`. */
  rateLimitMax?: number;
  /** Sliding rate-limit window duration in milliseconds. */
  rateLimitWindowMs?: number;
  /** Heartbeat interval to drop dead sockets (ms). Set 0 to disable. */
  heartbeatIntervalMs?: number;
  /** Optional allowed CORS origins for `/health` and WebSocket upgrades. */
  allowedOrigins?: string[];
}

interface ClientState {
  socket: WebSocket;
  rooms: Map<string, string>; // roomToken -> peerId
  timestamps: number[];
  isAlive: boolean;
}

export interface SignalingServerHandle {
  httpServer: http.Server;
  wss: WebSocketServer;
  getStats: () => { rooms: number; connections: number };
  close: () => Promise<void>;
}

const DEFAULT_MAX_ROOM_SIZE = 32;
const DEFAULT_MAX_MESSAGE_BYTES = 64 * 1024;
const DEFAULT_RATE_LIMIT_MAX = 120;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 10_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * Create a stateless, zero-database WebRTC signaling relay server.
 *
 * The server only tracks active in-memory room memberships keyed by hashed
 * `roomToken` values and forwards SDP/ICE payloads between peers in the same
 * room. It never stores chat messages, media, profiles, or encryption keys.
 */
export function createSignalingServer(options: SignalingServerOptions = {}): SignalingServerHandle {
  const maxRoomSize = options.maxRoomSize ?? DEFAULT_MAX_ROOM_SIZE;
  const maxMessageBytes = options.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES;
  const rateLimitMax = options.rateLimitMax ?? DEFAULT_RATE_LIMIT_MAX;
  const rateLimitWindowMs = options.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const allowedOrigins = options.allowedOrigins ?? null;

  // roomToken -> (peerId -> ClientState)
  const rooms = new Map<string, Map<string, ClientState>>();
  const clients = new Set<ClientState>();

  const sendJson = (socket: WebSocket, message: ServerSignalingMessage): void => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  };

  const leaveRoom = (client: ClientState, roomToken: string): void => {
    const peerId = client.rooms.get(roomToken);
    if (!peerId) return;
    client.rooms.delete(roomToken);

    const room = rooms.get(roomToken);
    if (!room) return;
    if (room.get(peerId) === client) {
      room.delete(peerId);
    }

    if (room.size === 0) {
      rooms.delete(roomToken);
      return;
    }

    const leftMsg: ServerSignalingMessage = {
      type: 'peer-left',
      roomToken,
      peerId,
    };
    for (const peer of room.values()) {
      sendJson(peer.socket, leftMsg);
    }
  };

  const removeClient = (client: ClientState): void => {
    if (!clients.has(client)) return;
    clients.delete(client);
    for (const roomToken of Array.from(client.rooms.keys())) {
      leaveRoom(client, roomToken);
    }
  };

  const isRateLimited = (client: ClientState, now: number): boolean => {
    const cutoff = now - rateLimitWindowMs;
    while (client.timestamps.length > 0 && client.timestamps[0]! <= cutoff) {
      client.timestamps.shift();
    }
    if (client.timestamps.length >= rateLimitMax) {
      return true;
    }
    client.timestamps.push(now);
    return false;
  };

  const handleHttpRequest = (req: IncomingMessage, res: ServerResponse): void => {
    const url = req.url ?? '/';
    if (req.method === 'GET' && (url === '/health' || url === '/')) {
      const body = JSON.stringify({
        status: 'ok',
        service: 'gamchat-signaling',
        rooms: rooms.size,
        connections: clients.size,
        storage: 'none',
      });
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(body);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  };

  const httpServer = http.createServer(handleHttpRequest);

  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: maxMessageBytes,
    verifyClient: allowedOrigins
      ? (info: { origin: string }) => {
          if (!info.origin) return true; // native mobile clients omit Origin
          return allowedOrigins.includes(info.origin);
        }
      : undefined,
  });

  wss.on('connection', (socket: WebSocket) => {
    const client: ClientState = {
      socket,
      rooms: new Map(),
      timestamps: [],
      isAlive: true,
    };
    clients.add(client);

    socket.on('pong', () => {
      client.isAlive = true;
    });

    socket.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      if (isBinary) {
        sendJson(socket, {
          type: 'error',
          code: 'INVALID_MESSAGE',
          message: 'Binary signaling frames are not supported.',
        });
        return;
      }

      if (isRateLimited(client, Date.now())) {
        sendJson(socket, {
          type: 'error',
          code: 'RATE_LIMITED',
          message: 'Too many signaling messages; slow down.',
        });
        return;
      }

      const byteLen = Array.isArray(data)
        ? data.reduce((sum, buf) => sum + buf.byteLength, 0)
        : data.byteLength;
      if (byteLen > maxMessageBytes) {
        sendJson(socket, {
          type: 'error',
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Signaling payload exceeds limit.',
        });
        return;
      }

      let raw: unknown;
      try {
        raw = JSON.parse(data.toString());
      } catch {
        sendJson(socket, {
          type: 'error',
          code: 'INVALID_MESSAGE',
          message: 'Malformed JSON payload.',
        });
        return;
      }

      const msg = parseClientSignalingMessage(raw);
      if (!msg) {
        sendJson(socket, {
          type: 'error',
          code: 'INVALID_MESSAGE',
          message: 'Invalid signaling message schema.',
        });
        return;
      }

      switch (msg.type) {
        case 'ping':
          sendJson(socket, { type: 'pong' });
          return;

        case 'join': {
          const existingPeerId = client.rooms.get(msg.roomToken);
          if (existingPeerId && existingPeerId !== msg.peerId) {
            leaveRoom(client, msg.roomToken);
          }

          let room = rooms.get(msg.roomToken);
          if (!room) {
            room = new Map();
            rooms.set(msg.roomToken, room);
          }

          if (!room.has(msg.peerId) && room.size >= maxRoomSize) {
            sendJson(socket, {
              type: 'error',
              code: 'ROOM_FULL',
              message: `Room has reached the limit of ${maxRoomSize} peers.`,
            });
            return;
          }

          // Replace stale socket if the same peer reconnected cleanly.
          const previous = room.get(msg.peerId);
          if (previous && previous !== client) {
            previous.rooms.delete(msg.roomToken);
            if (previous.socket.readyState === WebSocket.OPEN) {
              previous.socket.close(4000, 'Replaced by newer connection');
            }
          }

          const existingPeers = Array.from(room.keys()).filter((id) => id !== msg.peerId);
          room.set(msg.peerId, client);
          client.rooms.set(msg.roomToken, msg.peerId);

          sendJson(socket, {
            type: 'peers',
            roomToken: msg.roomToken,
            peers: existingPeers,
          });

          const joinedMsg: ServerSignalingMessage = {
            type: 'peer-joined',
            roomToken: msg.roomToken,
            peerId: msg.peerId,
          };
          for (const [id, peer] of room.entries()) {
            if (id !== msg.peerId) {
              sendJson(peer.socket, joinedMsg);
            }
          }
          return;
        }

        case 'leave':
          leaveRoom(client, msg.roomToken);
          return;

        case 'offer':
        case 'answer':
        case 'ice': {
          const senderId = client.rooms.get(msg.roomToken);
          if (!senderId) {
            sendJson(socket, {
              type: 'error',
              code: 'NOT_IN_ROOM',
              message: 'Join the room before sending WebRTC signals.',
            });
            return;
          }

          const room = rooms.get(msg.roomToken);
          const target = room?.get(msg.to);
          if (!target) {
            sendJson(socket, {
              type: 'error',
              code: 'PEER_NOT_FOUND',
              message: 'Target peer is not connected to this room.',
            });
            return;
          }

          if (msg.type === 'offer') {
            sendJson(target.socket, {
              type: 'offer',
              roomToken: msg.roomToken,
              from: senderId,
              sdp: msg.sdp,
            });
          } else if (msg.type === 'answer') {
            sendJson(target.socket, {
              type: 'answer',
              roomToken: msg.roomToken,
              from: senderId,
              sdp: msg.sdp,
            });
          } else {
            sendJson(target.socket, {
              type: 'ice',
              roomToken: msg.roomToken,
              from: senderId,
              candidate: msg.candidate,
            });
          }
          return;
        }
      }
    });

    socket.on('close', () => removeClient(client));
    socket.on('error', () => removeClient(client));
  });

  const heartbeat =
    heartbeatIntervalMs > 0
      ? setInterval(() => {
          for (const client of clients) {
            if (!client.isAlive) {
              client.socket.terminate();
              removeClient(client);
              continue;
            }
            client.isAlive = false;
            client.socket.ping();
          }
        }, heartbeatIntervalMs)
      : null;

  heartbeat?.unref();

  const close = (): Promise<void> =>
    new Promise((resolve, reject) => {
      if (heartbeat) clearInterval(heartbeat);
      for (const client of clients) {
        client.socket.close(1001, 'Server shutting down');
      }
      clients.clear();
      rooms.clear();
      wss.close((wssErr) => {
        if (wssErr) {
          reject(wssErr);
          return;
        }
        httpServer.close((httpErr) => {
          if (httpErr) {
            reject(httpErr);
          } else {
            resolve();
          }
        });
      });
    });

  return {
    httpServer,
    wss,
    getStats: () => ({ rooms: rooms.size, connections: clients.size }),
    close,
  };
}
