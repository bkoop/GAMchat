import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createSignalingServer, type SignalingServerHandle } from '../src/server.js';

let server: SignalingServerHandle | null = null;
const openSockets: WebSocket[] = [];

function connect(port: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    openSockets.push(ws);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function nextMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for message')), 3000);
    ws.once('message', (data) => {
      clearTimeout(timer);
      resolve(JSON.parse(data.toString()) as Record<string, unknown>);
    });
  });
}

async function startServer(opts = {}): Promise<number> {
  server = createSignalingServer({ heartbeatIntervalMs: 0, ...opts });
  await new Promise<void>((resolve) => server!.httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.httpServer.address();
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
  return addr.port;
}

afterEach(async () => {
  for (const ws of openSockets.splice(0)) {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  }
  if (server) {
    await server.close();
    server = null;
  }
});

describe('createSignalingServer', () => {
  it('responds ok on /health with zero storage indicator', async () => {
    const port = await startServer();
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.status).toBe('ok');
    expect(json.storage).toBe('none');
    expect(json.rooms).toBe(0);
  });

  it('pairs two peers in the same hashed room and relays SDP/ICE', async () => {
    const port = await startServer();
    const roomToken = 'room_token_1234567890';
    const alice = await connect(port);
    const bob = await connect(port);

    alice.send(JSON.stringify({ type: 'join', roomToken, peerId: 'alice_peer_id' }));
    expect(await nextMessage(alice)).toEqual({ type: 'peers', roomToken, peers: [] });

    const aliceJoinedPromise = nextMessage(alice);
    bob.send(JSON.stringify({ type: 'join', roomToken, peerId: 'bob_peer_id' }));
    expect(await nextMessage(bob)).toEqual({
      type: 'peers',
      roomToken,
      peers: ['alice_peer_id'],
    });
    expect(await aliceJoinedPromise).toEqual({
      type: 'peer-joined',
      roomToken,
      peerId: 'bob_peer_id',
    });

    const bobOfferPromise = nextMessage(bob);
    alice.send(
      JSON.stringify({ type: 'offer', roomToken, to: 'bob_peer_id', sdp: 'v=0-offer-sdp' })
    );
    expect(await bobOfferPromise).toEqual({
      type: 'offer',
      roomToken,
      from: 'alice_peer_id',
      sdp: 'v=0-offer-sdp',
    });

    const aliceAnswerPromise = nextMessage(alice);
    bob.send(
      JSON.stringify({ type: 'answer', roomToken, to: 'alice_peer_id', sdp: 'v=0-answer-sdp' })
    );
    expect(await aliceAnswerPromise).toEqual({
      type: 'answer',
      roomToken,
      from: 'bob_peer_id',
      sdp: 'v=0-answer-sdp',
    });

    const aliceIcePromise = nextMessage(alice);
    bob.send(
      JSON.stringify({
        type: 'ice',
        roomToken,
        to: 'alice_peer_id',
        candidate: { candidate: 'candidate:1 1 udp 2130706431 127.0.0.1 5000 typ host' },
      })
    );
    expect(await aliceIcePromise).toMatchObject({
      type: 'ice',
      roomToken,
      from: 'bob_peer_id',
    });
  });

  it('enforces maxRoomSize and cleans up rooms when peers leave', async () => {
    const port = await startServer({ maxRoomSize: 2 });
    const roomToken = 'small_room_token_123';
    const a = await connect(port);
    const b = await connect(port);
    const c = await connect(port);

    a.send(JSON.stringify({ type: 'join', roomToken, peerId: 'peer_aaaa_1' }));
    await nextMessage(a);
    b.send(JSON.stringify({ type: 'join', roomToken, peerId: 'peer_bbbb_2' }));
    await nextMessage(b);
    await nextMessage(a); // peer-joined

    c.send(JSON.stringify({ type: 'join', roomToken, peerId: 'peer_cccc_3' }));
    const err = await nextMessage(c);
    expect(err).toMatchObject({ type: 'error', code: 'ROOM_FULL' });

    const aLeftPromise = nextMessage(a);
    b.send(JSON.stringify({ type: 'leave', roomToken }));
    expect(await aLeftPromise).toEqual({
      type: 'peer-left',
      roomToken,
      peerId: 'peer_bbbb_2',
    });

    a.send(JSON.stringify({ type: 'leave', roomToken }));
    await new Promise((r) => setTimeout(r, 50));
    expect(server!.getStats().rooms).toBe(0);
  });

  it('rejects malformed messages and enforces rate limits', async () => {
    const port = await startServer({ rateLimitMax: 3, rateLimitWindowMs: 5000 });
    const ws = await connect(port);

    ws.send('not-json');
    expect(await nextMessage(ws)).toMatchObject({ type: 'error', code: 'INVALID_MESSAGE' });

    ws.send(JSON.stringify({ type: 'join', roomToken: 'bad!', peerId: 'ok_peer_1234' }));
    expect(await nextMessage(ws)).toMatchObject({ type: 'error', code: 'INVALID_MESSAGE' });

    ws.send(JSON.stringify({ type: 'ping' }));
    expect(await nextMessage(ws)).toEqual({ type: 'pong' });

    ws.send(JSON.stringify({ type: 'ping' }));
    expect(await nextMessage(ws)).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
  });
});
