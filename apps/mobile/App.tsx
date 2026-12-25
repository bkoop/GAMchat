import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Linking from 'expo-linking';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  MeshSession,
  deriveRoomToken,
  generateIdentity,
  generateRoomId,
  parseAndVerifyInvite,
  type ChatPayload,
  type LocalIdentity,
  type SignedInvite,
} from '@gamchat/protocol';
import { initializeCryptoRng } from './src/crypto/rng';
import {
  clearAllLocalData,
  loadAllState,
  saveIdentity,
  saveMessages,
  saveRooms,
  saveSettings,
  saveVerifiedPeers,
} from './src/storage/store';
import { WebRTCMeshTransport } from './src/transport/webrtc';
import { bytesToDataUri } from './src/utils/media';
import { colors } from './src/theme';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type ScreenRoute,
  type SignalingStatus,
  type StoredMessage,
  type StoredRoom,
} from './src/types';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { ChatsScreen } from './src/screens/ChatsScreen';
import { ChatRoomScreen } from './src/screens/ChatRoomScreen';
import { InviteScreen } from './src/screens/InviteScreen';
import { VerifyScreen } from './src/screens/VerifyScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';

initializeCryptoRng();

function previewTextForPayload(payload: ChatPayload): string {
  switch (payload.content.type) {
    case 'text':
      return payload.content.text;
    case 'image':
      return payload.content.caption ? `Photo: ${payload.content.caption}` : 'Encrypted photo';
    case 'file':
      return `File: ${payload.content.attachment.fileName}`;
    case 'voice':
      return 'Encrypted voice note';
    case 'reaction':
      return `Reacted ${payload.content.emoji}`;
    case 'system':
      return payload.content.text;
  }
}

export default function App() {
  const [hydrated, setHydrated] = useState(false);
  const [identity, setIdentity] = useState<LocalIdentity | null>(null);
  const [rooms, setRooms] = useState<StoredRoom[]>([]);
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, StoredMessage[]>>({});
  const [verifiedPeers, setVerifiedPeers] = useState<Record<string, number>>({});
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const [route, setRoute] = useState<ScreenRoute>({ name: 'chats' });
  const [signalingStatus, setSignalingStatus] = useState<SignalingStatus>('disconnected');
  const [signalingError, setSignalingError] = useState<string | undefined>(undefined);
  const [connectedPeersByRoom, setConnectedPeersByRoom] = useState<Record<string, string[]>>({});
  const [typingByRoom, setTypingByRoom] = useState<Record<string, string[]>>({});

  const transportRef = useRef<WebRTCMeshTransport | null>(null);
  const meshRef = useRef<MeshSession | null>(null);
  const routeRef = useRef<ScreenRoute>(route);
  const roomTokenToIdRef = useRef<Map<string, string>>(new Map());
  const roomsRef = useRef<StoredRoom[]>(rooms);
  routeRef.current = route;
  roomsRef.current = rooms;

  const appendMessage = useCallback((roomId: string, msg: StoredMessage, previewText: string) => {
    setMessagesByRoom((prev) => {
      const existing = prev[roomId] ?? [];
      if (existing.some((m) => m.id === msg.id)) return prev;
      const next = { ...prev, [roomId]: [...existing, msg] };
      void saveMessages(next);
      return next;
    });
    setRooms((prev) => {
      const isViewing = routeRef.current.name === 'room' && routeRef.current.roomId === roomId;
      const next = prev.map((r) =>
        r.roomId === roomId
          ? {
              ...r,
              lastMessageText: previewText,
              lastMessageAt: msg.sentAt,
              unreadCount: !msg.isMine && !isViewing ? r.unreadCount + 1 : r.unreadCount,
            }
          : r
      );
      void saveRooms(next);
      return next;
    });
  }, []);

  // Hydrate persisted state on launch.
  useEffect(() => {
    let active = true;
    void loadAllState().then((state) => {
      if (!active) return;
      setIdentity(state.identity);
      setRooms(state.rooms);
      setMessagesByRoom(state.messages);
      setVerifiedPeers(state.verifiedPeers);
      setSettings(state.settings);
      setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Initialize P2P MeshSession + WebRTC transport once identity is ready.
  useEffect(() => {
    if (!hydrated || !identity) return;

    const tokenToRoom = new Map<string, string>();
    roomTokenToIdRef.current = tokenToRoom;

    const transport = new WebRTCMeshTransport(identity.peerId, settings, {
      onSignalingStatus: (status, error) => {
        setSignalingStatus(status);
        setSignalingError(error);
      },
      onPeerChannelOpen: (roomToken, peerId) => {
        const roomId = tokenToRoom.get(roomToken);
        if (!roomId) return;
        setConnectedPeersByRoom((prev) => {
          const list = prev[roomId] ?? [];
          if (list.includes(peerId)) return prev;
          return { ...prev, [roomId]: [...list, peerId] };
        });
        meshRef.current?.onPeerConnected(roomId, peerId);
      },
      onPeerChannelClose: (roomToken, peerId) => {
        const roomId = tokenToRoom.get(roomToken);
        if (!roomId) return;
        setConnectedPeersByRoom((prev) => ({
          ...prev,
          [roomId]: (prev[roomId] ?? []).filter((id) => id !== peerId),
        }));
      },
      onDataMessage: (peerId, payload) => {
        meshRef.current?.handleIncoming(peerId, payload);
      },
    });

    const mesh = new MeshSession(identity, transport, {
      onPeerAuthenticated: (roomId, peer) => {
        setRooms((prev) => {
          const next = prev.map((r) => {
            if (r.roomId !== roomId) return r;
            const exists = r.members.some((m) => m.peerId === peer.peerId);
            const members = exists
              ? r.members.map((m) => (m.peerId === peer.peerId ? peer : m))
              : [...r.members, peer];
            return { ...r, members };
          });
          void saveRooms(next);
          return next;
        });
      },
      onMessage: (roomId, sender, payload) => {
        if (payload.content.type === 'reaction') return;
        const msg: StoredMessage = {
          id: payload.messageId,
          roomId,
          senderId: sender.peerId,
          senderName: sender.displayName,
          isMine: false,
          kind: payload.content.type,
          text: payload.content.type === 'text' || payload.content.type === 'system' ? payload.content.text : undefined,
          caption: payload.content.type === 'image' ? payload.content.caption : undefined,
          attachment:
            payload.content.type === 'image' ||
            payload.content.type === 'file' ||
            payload.content.type === 'voice'
              ? payload.content.attachment
              : undefined,
          sentAt: payload.sentAt,
          status: 'delivered',
        };
        appendMessage(roomId, msg, previewTextForPayload(payload));
      },
      onReceipt: (roomId, _senderId, messageId, status) => {
        setMessagesByRoom((prev) => {
          const list = prev[roomId];
          if (!list) return prev;
          const nextList = list.map((m) => (m.id === messageId ? { ...m, status } : m));
          const next = { ...prev, [roomId]: nextList };
          void saveMessages(next);
          return next;
        });
      },
      onTyping: (roomId, senderId, isTyping) => {
        setTypingByRoom((prev) => {
          const current = new Set(prev[roomId] ?? []);
          if (isTyping) current.add(senderId);
          else current.delete(senderId);
          return { ...prev, [roomId]: Array.from(current) };
        });
      },
      onMediaProgress: (roomId, transferId, received, total) => {
        setMessagesByRoom((prev) => {
          const list = prev[roomId];
          if (!list) return prev;
          return {
            ...prev,
            [roomId]: list.map((m) =>
              m.attachment?.transferId === transferId
                ? { ...m, transferProgress: { received, total } }
                : m
            ),
          };
        });
      },
      onMediaReady: (roomId, transferId, descriptor, data) => {
        const localUri = bytesToDataUri(data, descriptor.mimeType);
        setMessagesByRoom((prev) => {
          const list = prev[roomId];
          if (!list) return prev;
          const next = {
            ...prev,
            [roomId]: list.map((m) =>
              m.attachment?.transferId === transferId
                ? { ...m, localUri, transferProgress: undefined }
                : m
            ),
          };
          void saveMessages(next);
          return next;
        });
      },
      onSecurityAlert: (_roomId, _peerId, reason) => {
        Alert.alert('Security alert', reason);
      },
    });

    transportRef.current = transport;
    meshRef.current = mesh;

    for (const room of roomsRef.current) {
      const token = mesh.registerRoom(room.roomId, room.kind, room.members);
      tokenToRoom.set(token, room.roomId);
      transport.joinRoom(token);
    }

    transport.connect();

    return () => {
      transport.dispose();
      transportRef.current = null;
      meshRef.current = null;
    };
  }, [hydrated, identity?.peerId, appendMessage]);

  // Keep transport settings synced when user updates self-hosted signaling URL.
  useEffect(() => {
    transportRef.current?.updateSettings(settings);
  }, [settings]);

  const handleAcceptInvite = useCallback(
    (invite: SignedInvite) => {
      if (!identity) return;
      const roomName =
        invite.kind === 'group' ? invite.roomName ?? 'Friend Group' : invite.inviter.displayName;

      setRooms((prev) => {
        const existing = prev.find((r) => r.roomId === invite.roomId);
        let next: StoredRoom[];
        if (existing) {
          const hasMember = existing.members.some((m) => m.peerId === invite.inviter.peerId);
          next = prev.map((r) =>
            r.roomId === invite.roomId
              ? {
                  ...r,
                  members: hasMember ? r.members : [...r.members, invite.inviter],
                }
              : r
          );
        } else {
          const created: StoredRoom = {
            roomId: invite.roomId,
            kind: invite.kind,
            name: roomName,
            members: [invite.inviter],
            unreadCount: 0,
            epoch: 1,
            createdAt: Date.now(),
          };
          next = [created, ...prev];
        }
        void saveRooms(next);
        return next;
      });

      if (meshRef.current && transportRef.current) {
        const token = meshRef.current.registerRoom(invite.roomId, invite.kind, [invite.inviter]);
        roomTokenToIdRef.current.set(token, invite.roomId);
        meshRef.current.addMember(invite.roomId, invite.inviter);
        transportRef.current.joinRoom(token);
      }

      if (invite.signalingUrl && invite.signalingUrl !== settings.signalingUrl) {
        const nextSettings = { ...settings, signalingUrl: invite.signalingUrl };
        setSettings(nextSettings);
        void saveSettings(nextSettings);
      }

      appendMessage(
        invite.roomId,
        {
          id: `sys_join_${Date.now()}`,
          roomId: invite.roomId,
          senderId: 'system',
          senderName: 'System',
          isMine: false,
          kind: 'system',
          text: `Joined via ${invite.inviter.displayName}'s signed invite. Messages are E2EE.`,
          sentAt: Date.now(),
          status: 'delivered',
        },
        'Joined encrypted chat'
      );

      setRoute({ name: 'room', roomId: invite.roomId });
    },
    [appendMessage, identity, settings]
  );

  // Handle incoming `gamchat://invite?data=...` deep links.
  useEffect(() => {
    if (!hydrated || !identity) return;
    const handleUrl = (url: string) => {
      if (!url.startsWith('gamchat://invite')) return;
      const parsed = parseAndVerifyInvite(url);
      if (parsed.ok) {
        handleAcceptInvite(parsed.invite);
      } else {
        Alert.alert('Invalid invite link', parsed.reason);
      }
    };

    void Linking.getInitialURL().then((url) => {
      if (url) handleUrl(url);
    });
    const sub = Linking.addEventListener('url', ({ url }) => handleUrl(url));
    return () => sub.remove();
  }, [hydrated, identity, handleAcceptInvite]);

  const handleCreateIdentity = async (displayName: string) => {
    const newIdentity = generateIdentity(displayName);
    await saveIdentity(newIdentity);
    setIdentity(newIdentity);
  };

  const handleCreateGroup = (name: string) => {
    if (!identity) return;
    const roomId = generateRoomId();
    const room: StoredRoom = {
      roomId,
      kind: 'group',
      name,
      members: [],
      unreadCount: 0,
      epoch: 1,
      createdAt: Date.now(),
    };
    setRooms((prev) => {
      const next = [room, ...prev];
      void saveRooms(next);
      return next;
    });
    if (meshRef.current && transportRef.current) {
      const token = meshRef.current.registerRoom(roomId, 'group', []);
      roomTokenToIdRef.current.set(token, roomId);
      transportRef.current.joinRoom(token);
    }
    appendMessage(
      roomId,
      {
        id: `sys_create_${Date.now()}`,
        roomId,
        senderId: 'system',
        senderName: 'System',
        isMine: false,
        kind: 'system',
        text: 'Group created locally with E2EE Sender Keys. Tap QR to invite friends.',
        sentAt: Date.now(),
        status: 'delivered',
      },
      'Encrypted group created'
    );
    setRoute({ name: 'room', roomId });
  };

  const handleOpenRoom = (roomId: string) => {
    setRooms((prev) => {
      const next = prev.map((r) => (r.roomId === roomId ? { ...r, unreadCount: 0 } : r));
      void saveRooms(next);
      return next;
    });
    setRoute({ name: 'room', roomId });
  };

  const handleSendText = (roomId: string, text: string) => {
    if (!identity || !meshRef.current) return;
    const payload = meshRef.current.sendMessage(roomId, { type: 'text', text });
    const hasConnectedPeers = (connectedPeersByRoom[roomId]?.length ?? 0) > 0;
    appendMessage(
      roomId,
      {
        id: payload.messageId,
        roomId,
        senderId: identity.peerId,
        senderName: identity.displayName,
        isMine: true,
        kind: 'text',
        text,
        sentAt: payload.sentAt,
        status: hasConnectedPeers ? 'sent' : 'queued',
      },
      text
    );
  };

  const handleSendMedia = (
    roomId: string,
    params: {
      kind: 'image' | 'file' | 'voice';
      fileName: string;
      mimeType: string;
      data: Uint8Array;
      localUri?: string;
      durationMs?: number;
      waveform?: number[];
    }
  ) => {
    if (!identity || !meshRef.current) return;
    const payload = meshRef.current.sendMediaMessage({
      roomId,
      kind: params.kind,
      fileName: params.fileName,
      mimeType: params.mimeType,
      data: params.data,
      durationMs: params.durationMs,
      waveform: params.waveform,
    });
    const hasConnectedPeers = (connectedPeersByRoom[roomId]?.length ?? 0) > 0;
    appendMessage(
      roomId,
      {
        id: payload.messageId,
        roomId,
        senderId: identity.peerId,
        senderName: identity.displayName,
        isMine: true,
        kind: params.kind,
        attachment:
          payload.content.type === 'image' ||
          payload.content.type === 'file' ||
          payload.content.type === 'voice'
            ? payload.content.attachment
            : undefined,
        localUri: params.localUri ?? bytesToDataUri(params.data, params.mimeType),
        sentAt: payload.sentAt,
        status: hasConnectedPeers ? 'sent' : 'queued',
      },
      previewTextForPayload(payload)
    );
  };

  const handleToggleVerifyPeer = (peerId: string) => {
    setVerifiedPeers((prev) => {
      const next = { ...prev };
      if (next[peerId]) delete next[peerId];
      else next[peerId] = Date.now();
      void saveVerifiedPeers(next);
      return next;
    });
  };

  const handleRotateGroupKeys = (roomId: string) => {
    if (!meshRef.current) return;
    const epoch = meshRef.current.rotateGroupSenderKey(roomId);
    setRooms((prev) => {
      const next = prev.map((r) => (r.roomId === roomId ? { ...r, epoch } : r));
      void saveRooms(next);
      return next;
    });
    appendMessage(
      roomId,
      {
        id: `sys_rot_${Date.now()}`,
        roomId,
        senderId: 'system',
        senderName: 'System',
        isMine: false,
        kind: 'system',
        text: `Group Sender Key rotated to epoch #${epoch}.`,
        sentAt: Date.now(),
        status: 'delivered',
      },
      `Keys rotated (#${epoch})`
    );
  };

  const handleRemoveMember = (roomId: string, peerId: string) => {
    if (!meshRef.current) return;
    const epoch = meshRef.current.removeMemberAndRotate(roomId, peerId);
    setRooms((prev) => {
      const next = prev.map((r) =>
        r.roomId === roomId
          ? { ...r, epoch, members: r.members.filter((m) => m.peerId !== peerId) }
          : r
      );
      void saveRooms(next);
      return next;
    });
    appendMessage(
      roomId,
      {
        id: `sys_rm_${Date.now()}`,
        roomId,
        senderId: 'system',
        senderName: 'System',
        isMine: false,
        kind: 'system',
        text: `Member removed and Sender Key rotated to epoch #${epoch}.`,
        sentAt: Date.now(),
        status: 'delivered',
      },
      'Member removed · keys rotated'
    );
  };

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    void saveSettings(next);
  };

  const handleResetAll = async () => {
    transportRef.current?.dispose();
    await clearAllLocalData();
    setIdentity(null);
    setRooms([]);
    setMessagesByRoom({});
    setVerifiedPeers({});
    setSettings(DEFAULT_SETTINGS);
    setConnectedPeersByRoom({});
    setTypingByRoom({});
    setRoute({ name: 'chats' });
  };

  const activeRoom = useMemo(() => {
    if (route.name === 'room' || route.name === 'verify') {
      return rooms.find((r) => r.roomId === route.roomId);
    }
    if (route.name === 'invite' && route.roomId) {
      return rooms.find((r) => r.roomId === route.roomId);
    }
    return undefined;
  }, [rooms, route]);

  // Helper used for cleanup clarity
  useEffect(() => {
    for (const r of rooms) {
      const tok = deriveRoomToken(r.roomId);
      roomTokenToIdRef.current.set(tok, r.roomId);
    }
  }, [rooms]);

  if (!hydrated) {
    return (
      <View style={styles.splash}>
        <StatusBar style="light" />
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {!identity ? (
        <OnboardingScreen onCreateIdentity={handleCreateIdentity} />
      ) : route.name === 'chats' ? (
        <ChatsScreen
          myName={identity.displayName}
          rooms={rooms}
          connectedPeersByRoom={connectedPeersByRoom}
          verifiedPeers={verifiedPeers}
          signalingStatus={signalingStatus}
          signalingError={signalingError}
          onOpenRoom={handleOpenRoom}
          onCreateGroup={handleCreateGroup}
          onOpenInvite={(roomId) => setRoute({ name: 'invite', roomId })}
          onOpenSettings={() => setRoute({ name: 'settings' })}
        />
      ) : route.name === 'room' && activeRoom ? (
        <ChatRoomScreen
          room={activeRoom}
          messages={messagesByRoom[activeRoom.roomId] ?? []}
          onlinePeers={connectedPeersByRoom[activeRoom.roomId] ?? []}
          typingPeerIds={typingByRoom[activeRoom.roomId] ?? []}
          allVerified={
            activeRoom.members.length > 0 &&
            activeRoom.members.every((m) => Boolean(verifiedPeers[m.peerId]))
          }
          onBack={() => setRoute({ name: 'chats' })}
          onOpenInvite={() => setRoute({ name: 'invite', roomId: activeRoom.roomId })}
          onOpenVerify={() => setRoute({ name: 'verify', roomId: activeRoom.roomId })}
          onSendText={(text) => handleSendText(activeRoom.roomId, text)}
          onSendMedia={(params) => handleSendMedia(activeRoom.roomId, params)}
          onTyping={(isTyping) => meshRef.current?.sendTyping(activeRoom.roomId, isTyping)}
        />
      ) : route.name === 'invite' ? (
        <InviteScreen
          identity={identity}
          signalingUrl={settings.signalingUrl}
          room={activeRoom}
          onBack={() =>
            route.roomId
              ? setRoute({ name: 'room', roomId: route.roomId })
              : setRoute({ name: 'chats' })
          }
          onAcceptInvite={handleAcceptInvite}
        />
      ) : route.name === 'verify' && activeRoom ? (
        <VerifyScreen
          identity={identity}
          room={activeRoom}
          verifiedPeers={verifiedPeers}
          onBack={() => setRoute({ name: 'room', roomId: activeRoom.roomId })}
          onToggleVerifyPeer={handleToggleVerifyPeer}
          onRotateGroupKeys={() => handleRotateGroupKeys(activeRoom.roomId)}
          onRemoveMember={(peerId) => handleRemoveMember(activeRoom.roomId, peerId)}
        />
      ) : route.name === 'settings' ? (
        <SettingsScreen
          identity={identity}
          settings={settings}
          signalingStatus={signalingStatus}
          onBack={() => setRoute({ name: 'chats' })}
          onSaveSettings={handleSaveSettings}
          onReconnect={() => transportRef.current?.reconnect()}
          onResetAll={() => void handleResetAll()}
        />
      ) : (
        <ChatsScreen
          myName={identity.displayName}
          rooms={rooms}
          connectedPeersByRoom={connectedPeersByRoom}
          verifiedPeers={verifiedPeers}
          signalingStatus={signalingStatus}
          signalingError={signalingError}
          onOpenRoom={handleOpenRoom}
          onCreateGroup={handleCreateGroup}
          onOpenInvite={(roomId) => setRoute({ name: 'invite', roomId })}
          onOpenSettings={() => setRoute({ name: 'settings' })}
        />
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
