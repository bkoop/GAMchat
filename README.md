# GAMchat

Decentralized, end-to-end encrypted peer-to-peer group chat for friends—built with **React Native / Expo**, **WebRTC**, and **`@noble` cryptography**.

No central message database. No accounts or phone numbers. Just invite your friends via QR code or signed link and chat directly peer-to-peer.

## Features

- **Pure P2P WebRTC mesh**: Messages, images, files, and voice notes travel directly between friends' devices over WebRTC DataChannels.
- **End-to-end encryption**:
  - Ed25519 identity & envelope signatures
  - X25519 ECDH + HKDF-SHA256 + XChaCha20-Poly1305 for direct messages and key wrapping
  - Per-epoch Sender Keys for encrypted group chats with one-tap key rotation
  - 60-digit Safety Numbers for out-of-band key verification
- **Encrypted media & voice notes**: Files, images, and voice notes are encrypted client-side with per-attachment keys, split into 16 KB chunks, and SHA-256 verified upon reassembly.
- **Invite-only friend circles**: Cryptographically signed QR codes and `gamchat://invite?...` links with expiration timestamps.
- **Local-only storage & offline outbox**: Identity keys live in device secure storage (`expo-secure-store`); queued messages flush automatically when friends come back online.
- **Self-hostable signaling**: Includes an ultra-lightweight, zero-database WebSocket signaling server (`apps/signaling`) with Docker support.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full protocol specification and threat model.

## Project Structure

```
GAMchat/
├── packages/protocol   # @gamchat/protocol — pure TS crypto, chunking, signaling & P2P mesh
├── apps/signaling      # @gamchat/signaling — stateless in-memory WebRTC signaling relay
└── apps/mobile         # @gamchat/mobile — React Native / Expo app (iOS, Android, Web)
```

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Run tests & typechecks

```bash
npm test
npm run typecheck
```

### 3. Run the signaling server

```bash
npm run signaling:dev
```

Or with Docker:

```bash
docker build -t gamchat-signaling apps/signaling
docker run -p 8787:8787 gamchat-signaling
```

Default health endpoint: `http://localhost:8787/health`  
Default WebSocket URL: `ws://localhost:8787` (configure a `wss://` URL in **Settings** inside the app for friends over the internet).

### 4. Install on Android (no computer needed)

Every push to `main` runs the **Build Android APK** GitHub Action and attaches a standalone **`GAMchat.apk`** to the **`android-latest`** release:

1. Open [Releases](https://github.com/bkoop/GAMchat/releases) on your Android phone.
2. Download **`GAMchat.apk`** and tap it to install (allow "Install unknown apps" once).
3. In **Settings → Signaling Server**, enter your deployed `wss://...` signaling URL (or `ws://<LAN-IP>:8787` on home Wi-Fi).

> You can also trigger a fresh build anytime from the **Actions** tab (**Build Android APK → Run workflow**).

### 5. Run the mobile app locally (dev build)

Because `react-native-webrtc` includes native code, use an **Expo Development Build** for full P2P WebRTC on iOS/Android:

```bash
cd apps/mobile
npx expo prebuild
npx expo run:ios   # or npx expo run:android
```

You can also preview the UI on Web using browser-native `RTCPeerConnection`:

```bash
npm run mobile:web
```

## Security Status

GAMchat uses audited `@noble` cryptographic primitives (`@noble/curves`, `@noble/ciphers`, `@noble/hashes`) and is designed for small trusted friend groups. It has **not** undergone an independent third-party security audit yet. Please review [ARCHITECTURE.md](./ARCHITECTURE.md#limitations--trade-offs) for current trade-offs and roadmap items.

## License

MIT
