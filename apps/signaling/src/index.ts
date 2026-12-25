import { createSignalingServer } from './server.js';

const port = Number.parseInt(process.env.PORT ?? '8787', 10);
const host = process.env.HOST ?? '0.0.0.0';
const maxRoomSize = Number.parseInt(process.env.MAX_ROOM_SIZE ?? '32', 10);
const maxMessageBytes = Number.parseInt(process.env.MAX_MESSAGE_BYTES ?? String(64 * 1024), 10);
const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
  : undefined;

const server = createSignalingServer({
  maxRoomSize,
  maxMessageBytes,
  allowedOrigins,
});

server.httpServer.listen(port, host, () => {
  console.log(`GAMchat signaling server listening on ws://${host}:${port} (health: /health)`);
  console.log(`Privacy mode: zero message storage, in-memory rooms only (maxRoomSize=${maxRoomSize})`);
});

const shutdown = async (signal: string): Promise<void> => {
  console.log(`Received ${signal}, shutting down signaling server...`);
  try {
    await server.close();
    process.exit(0);
  } catch (err) {
    console.error('Error closing signaling server:', err);
    process.exit(1);
  }
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
