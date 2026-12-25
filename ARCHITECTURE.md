# GAMchat Architecture

GAMchat is a decentralized, end-to-end encrypted group messaging app designed for small friend circles. Messages, images, files, and voice notes travel **directly peer-to-peer over WebRTC DataChannels**—there is no central message database and no cloud storage holding plaintext or ciphertext.

## High-Level Topology

```
   ┌──────────────┐     WebRTC DataChannel (DTLS + E2EE)     ┌──────────────┐
   │  Friend A    │ ◄──────────────────────────────────────► │  Friend B    │
   │  (Expo app)  │                                          │  (Expo app)  │
   └──────┬───────┘                                          └──────┬───────┘
          │                                                         │
          │  SDP / ICE handshake only (hashed room token)           │
          └────────────────► ┌───────────────────┐ ◄────────────────┘
                             │ Signaling Server  │
                             │ (in-memory, zero  │
                             │  DB, self-host)   │
                             └───────────────────┘
```

- **Mobile app (`apps/mobile`)**: React Native / Expo app (iOS, Android, and Web). Generates and stores keys locally (`expo-secure-store` on native), renders chats, voice notes, images/files, QR invites, and safety-number verification.
- **Protocol & crypto (`packages/protocol`)**: Pure TypeScript, zero native dependencies, audited `@noble` cryptographic primitives (`@noble/curves`, `@noble/ciphers`, `@noble/hashes`).
- **Signaling server (`apps/signaling`)**: Minimal stateless WebSocket relay used *only* to bootstrap WebRTC connections (SDP offers/answers & ICE candidates). Never stores messages, user profiles, friend graphs, or keys. Any friend can self-host it with Docker in one command.

## Cryptographic Design

### 1. Identity & Key Pairs
Each device generates two long-term key pairs locally using a CSPRNG (`expo-crypto` on native, `crypto.getRandomValues` on Web):
- **Ed25519 signing key pair**: Authenticates invites, wire envelopes, sender-key distributions, and peer identities.
- **X25519 key agreement key pair**: Performs ECDH for pairwise DM encryption and wrapping group sender keys.
- **Peer ID**: `base64url(SHA-256("gamchat:id:v1" || ed25519Pub)[0..16])` (128-bit collision-resistant identifier).

### 2. Invite-Only Onboarding & Safety Numbers
- An invite encodes `{ version, type ("dm" | "group"), inviter, roomId?, roomName?, expiresAt, nonce }` plus an **Ed25519 signature** over the canonical payload.
- Invites serialize cleanly to QR codes and deep links (`gamchat://invite?data=...`).
- Recipients verify the signature and expiration *before* accepting or dialing the signaling room.
- **Key Verification (Safety Numbers)**: Between any two friends, GAMchat deterministically derives a **60-digit safety number** (12 groups of 5 digits) from both peers' sorted `(ed25519Pub || x25519Pub)` via SHA-256. Comparing these in person or over a side channel detects man-in-the-middle substitution.

### 3. Direct Message E2EE (Pairwise)
For every 1:1 envelope (and when distributing group sender keys):
1. Compute shared secret `dh = X25519(senderX25519Priv, recipientX25519Pub)`.
2. Generate a fresh random 32-byte salt and derive a one-time symmetric key with `HKDF-SHA256(dh, salt, "gamchat:dm:v1:" || roomHash)`.
3. Encrypt the serialized payload using **XChaCha20-Poly1305** with a fresh 24-byte nonce and associated data (AAD) bound to `{ v, kind, roomHash, senderId, recipientId, timestamp }`.
4. Sign the complete envelope canonical representation with the sender's **Ed25519** private key.

### 4. Group Chat E2EE (Sender Keys)
To avoid re-encrypting large group messages *N* times while supporting dynamic membership:
- Each member generates a random 32-byte **Sender Key** for each `(groupId, epoch)` pair.
- They wrap and send that Sender Key individually to each approved group member using the pairwise X25519 + XChaCha20-Poly1305 channel.
- Group messages are encrypted once under the sender's current epoch key with a derived per-message key (`HKDF-SHA256(chainKey, messageId, "gamchat:group:v1:" || epoch)`), XChaCha20-Poly1305 AEAD, and signed by the sender's Ed25519 key.
- Removing a member or tapping **Rotate Group Keys** increments the epoch and issues fresh Sender Keys only to remaining members.

### 5. Encrypted Media, Files & Voice Notes
- Before transmission, any attachment (photo, file, or voice note) is encrypted with a fresh random **32-byte media key** and **XChaCha20-Poly1305**.
- The ciphertext is split into **16 KB chunks** (`MEDIA_CHUNK_SIZE = 16384`) suitable for WebRTC DataChannels across iOS/Android/Web without SCTP stalls.
- Each chunk carries `{ transferId, index, total, data }`; the receiver verifies the full ciphertext **SHA-256 digest** before decrypting.
- Only inside the E2EE chat message does the sender share `{ transferId, mediaKey, nonce, sha256, mimeType, fileName, byteLength, durationMs? }`.

## Signaling Privacy & Abuse Protection
- Clients derive `roomToken = base64url(SHA-256("gamchat:room:v1:" || roomId))` locally and never send human-readable group names to the signaling server.
- The signaling server enforces:
  - Per-connection message size cap (default 64 KB)
  - Per-connection sliding-window rate limiting
  - Maximum peers per room (default 32)
  - Strict JSON schema validation and zero disk persistence
  - Automatic cleanup of empty rooms and dead sockets via ping/pong heartbeats

## Limitations & Trade-offs
Pure P2P WebRTC minimizes infrastructure and eliminates central message storage, with clear trade-offs:
- **Simultaneous presence**: Both peers must be online to deliver messages directly. GAMchat keeps an encrypted local outbox and flushes automatically on reconnect. (Future extension: optional blind store-and-forward relay blobs.)
- **Symmetric NATs**: Most mobile networks connect via STUN; strict corporate/symmetric NATs may require a self-hosted TURN server (configurable in Settings).
- **Group size**: Full-mesh WebRTC works best for small friend groups (typically 2–12 simultaneous peers).
- **Forward secrecy**: Current Sender Keys rotate on epoch change / member removal; future work can add a full Double Ratchet for per-message asymmetric forward secrecy.
- **Native WebRTC in Expo**: `react-native-webrtc` requires an Expo Development Build (`expo prebuild` / EAS Build) rather than Expo Go.
