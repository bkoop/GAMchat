import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  ArrowLeft,
  Image as ImageIcon,
  Mic,
  Paperclip,
  QrCode,
  Send,
  ShieldCheck,
  Square,
} from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import {
  RecordingPresets,
  createAudioPlayer,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type AudioPlayer,
} from 'expo-audio';
import { MessageBubble } from '../components/MessageBubble';
import { Avatar } from '../components/Avatar';
import { colors, radius, spacing } from '../theme';
import type { StoredMessage, StoredRoom } from '../types';
import { formatDuration, readUriAsBytes } from '../utils/media';

interface ChatRoomScreenProps {
  room: StoredRoom;
  messages: StoredMessage[];
  onlinePeers: string[];
  typingPeerIds: string[];
  allVerified: boolean;
  onBack: () => void;
  onOpenInvite: () => void;
  onOpenVerify: () => void;
  onSendText: (text: string) => void;
  onSendMedia: (params: {
    kind: 'image' | 'file' | 'voice';
    fileName: string;
    mimeType: string;
    data: Uint8Array;
    localUri?: string;
    durationMs?: number;
    waveform?: number[];
  }) => void;
  onTyping: (isTyping: boolean) => void;
}

export function ChatRoomScreen({
  room,
  messages,
  onlinePeers,
  typingPeerIds,
  allVerified,
  onBack,
  onOpenInvite,
  onOpenVerify,
  onSendText,
  onSendMedia,
  onTyping,
}: ChatRoomScreenProps) {
  const [draft, setDraft] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const [playingMessageId, setPlayingMessageId] = useState<string | null>(null);

  const listRef = useRef<FlatList<StoredMessage>>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordStartRef = useRef<number>(0);
  const playerRef = useRef<AudioPlayer | null>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  useEffect(() => {
    if (!isRecording) return;
    const interval = setInterval(() => {
      setRecordMs(Date.now() - recordStartRef.current);
    }, 200);
    return () => clearInterval(interval);
  }, [isRecording]);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      try {
        playerRef.current?.remove();
      } catch {
        // ignore
      }
    };
  }, []);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    onTyping(val.trim().length > 0);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => onTyping(false), 1800);
  };

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setDraft('');
    onTyping(false);
    onSendText(trimmed);
  };

  const handlePickImage = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission needed', 'Allow photo library access to share encrypted images.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.72,
      });
      if (res.canceled || !res.assets[0]) return;
      const asset = res.assets[0];
      const bytes = await readUriAsBytes(asset.uri);
      onSendMedia({
        kind: 'image',
        fileName: asset.fileName ?? `photo-${Date.now()}.jpg`,
        mimeType: asset.mimeType ?? 'image/jpeg',
        data: bytes,
        localUri: asset.uri,
      });
    } catch (err) {
      Alert.alert('Could not send image', (err as Error).message);
    }
  };

  const handlePickFile = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      if (res.canceled || !res.assets[0]) return;
      const asset = res.assets[0];
      const bytes = await readUriAsBytes(asset.uri);
      onSendMedia({
        kind: 'file',
        fileName: asset.name,
        mimeType: asset.mimeType ?? 'application/octet-stream',
        data: bytes,
        localUri: asset.uri,
      });
    } catch (err) {
      Alert.alert('Could not send file', (err as Error).message);
    }
  };

  const handleToggleRecord = async () => {
    try {
      if (!isRecording) {
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) {
          Alert.alert('Permission needed', 'Allow microphone access to send encrypted voice notes.');
          return;
        }
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        recorder.record();
        recordStartRef.current = Date.now();
        setRecordMs(0);
        setIsRecording(true);
      } else {
        await recorder.stop();
        const durationMs = Math.max(500, Date.now() - recordStartRef.current);
        setIsRecording(false);
        const uri = recorder.uri;
        if (!uri) return;
        const bytes = await readUriAsBytes(uri);
        // Generate lightweight visual waveform bars for the bubble.
        const waveform = Array.from({ length: 18 }, (_, i) =>
          Math.max(0.18, Math.min(0.95, 0.35 + Math.abs(Math.sin((i + durationMs) * 0.7)) * 0.6))
        );
        onSendMedia({
          kind: 'voice',
          fileName: `voice-${Date.now()}.m4a`,
          mimeType: 'audio/mp4',
          data: bytes,
          localUri: uri,
          durationMs,
          waveform,
        });
      }
    } catch (err) {
      setIsRecording(false);
      Alert.alert('Voice note error', (err as Error).message);
    }
  };

  const handlePlayVoice = (msg: StoredMessage) => {
    if (!msg.localUri) {
      Alert.alert('Still decrypting', 'Wait for all encrypted audio chunks to arrive.');
      return;
    }
    try {
      if (playingMessageId === msg.id && playerRef.current) {
        playerRef.current.pause();
        setPlayingMessageId(null);
        return;
      }
      playerRef.current?.remove();
      const player = createAudioPlayer(msg.localUri);
      playerRef.current = player;
      setPlayingMessageId(msg.id);
      player.play();
    } catch (err) {
      Alert.alert('Playback error', (err as Error).message);
      setPlayingMessageId(null);
    }
  };

  const subtitle =
    typingPeerIds.length > 0
      ? 'typing…'
      : onlinePeers.length > 0
        ? `${onlinePeers.length} peer${onlinePeers.length === 1 ? '' : 's'} connected P2P · E2EE`
        : `${room.members.length} member${room.members.length === 1 ? '' : 's'} · queued when offline`;

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 4 : 0}
      >
        <View style={styles.header}>
          <Pressable onPress={onBack} style={styles.backBtn} accessibilityLabel="Back to chats">
            <ArrowLeft size={22} color={colors.text} />
          </Pressable>
          <Pressable onPress={onOpenVerify} style={styles.headerInfo}>
            <Avatar
              id={room.roomId}
              name={room.name}
              size={38}
              online={onlinePeers.length > 0}
              isGroup={room.kind === 'group'}
            />
            <View style={styles.headerText}>
              <Text style={styles.roomName} numberOfLines={1}>
                {room.name}
              </Text>
              <Text style={styles.roomSub} numberOfLines={1}>
                {subtitle}
              </Text>
            </View>
          </Pressable>
          <View style={styles.headerActions}>
            <Pressable
              onPress={onOpenVerify}
              style={styles.iconBtn}
              accessibilityLabel="Verify safety numbers"
            >
              <ShieldCheck size={19} color={allVerified ? colors.verified : colors.textSecondary} />
            </Pressable>
            <Pressable
              onPress={onOpenInvite}
              style={styles.iconBtn}
              accessibilityLabel="Invite friends to chat"
            >
              <QrCode size={19} color={colors.text} />
            </Pressable>
          </View>
        </View>

        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.messagesList}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
          renderItem={({ item }) => (
            <MessageBubble
              message={item}
              showSenderName={room.kind === 'group'}
              onPlayVoice={handlePlayVoice}
              isPlayingVoice={playingMessageId === item.id}
            />
          )}
        />

        <View style={styles.composerBar}>
          <Pressable
            onPress={() => void handlePickImage()}
            style={styles.attachBtn}
            accessibilityLabel="Send encrypted photo"
          >
            <ImageIcon size={20} color={colors.textSecondary} />
          </Pressable>
          <Pressable
            onPress={() => void handlePickFile()}
            style={styles.attachBtn}
            accessibilityLabel="Send encrypted file"
          >
            <Paperclip size={19} color={colors.textSecondary} />
          </Pressable>

          {isRecording ? (
            <View style={styles.recordingPill}>
              <View style={styles.recDot} />
              <Text style={styles.recText}>Recording {formatDuration(recordMs)}</Text>
            </View>
          ) : (
            <TextInput
              value={draft}
              onChangeText={handleDraftChange}
              placeholder="Encrypted message…"
              placeholderTextColor={colors.textMuted}
              style={styles.input}
              multiline
              maxLength={4000}
            />
          )}

          {draft.trim().length > 0 && !isRecording ? (
            <Pressable
              onPress={handleSend}
              style={({ pressed }) => [styles.sendBtn, pressed && { opacity: 0.85 }]}
              accessibilityLabel="Send message"
            >
              <Send size={18} color={colors.accentText} />
            </Pressable>
          ) : (
            <Pressable
              onPress={() => void handleToggleRecord()}
              style={({ pressed }) => [
                styles.sendBtn,
                isRecording && { backgroundColor: colors.danger },
                pressed && { opacity: 0.85 },
              ]}
              accessibilityLabel={isRecording ? 'Stop and send voice note' : 'Record voice note'}
            >
              {isRecording ? (
                <Square size={15} color="#FFFFFF" />
              ) : (
                <Mic size={19} color={colors.accentText} />
              )}
            </Pressable>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing.sm,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  backBtn: {
    padding: 8,
  },
  headerInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerText: {
    flex: 1,
  },
  roomName: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  roomSub: {
    color: colors.textSecondary,
    fontSize: 12,
  },
  headerActions: {
    flexDirection: 'row',
    gap: 4,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  messagesList: {
    paddingVertical: 12,
  },
  composerBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  attachBtn: {
    width: 36,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 15,
  },
  recordingPill: {
    flex: 1,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.dangerDim,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.4)',
    borderRadius: radius.xl,
    paddingHorizontal: 14,
  },
  recDot: {
    width: 8,
    height: 8,
    borderRadius: 99,
    backgroundColor: colors.danger,
  },
  recText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
