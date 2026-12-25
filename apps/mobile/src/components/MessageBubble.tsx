import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Check, CheckCheck, Clock, FileText, Lock, Pause, Play } from 'lucide-react-native';
import { avatarColorForId, colors, radius } from '../theme';
import type { StoredMessage } from '../types';
import { formatBytes, formatDuration, formatTime } from '../utils/media';

interface MessageBubbleProps {
  message: StoredMessage;
  showSenderName: boolean;
  onPlayVoice?: (message: StoredMessage) => void;
  isPlayingVoice?: boolean;
}

const DEFAULT_WAVEFORM = [0.25, 0.55, 0.8, 0.4, 0.9, 0.65, 0.3, 0.75, 0.95, 0.5, 0.35, 0.7, 0.6, 0.4, 0.85, 0.55, 0.3, 0.5];

export function MessageBubble({
  message,
  showSenderName,
  onPlayVoice,
  isPlayingVoice,
}: MessageBubbleProps) {
  const [imageError, setImageError] = useState(false);

  if (message.kind === 'system') {
    return (
      <View style={styles.systemRow}>
        <View style={styles.systemPill}>
          <Lock size={11} color={colors.accent} />
          <Text style={styles.systemText}>{message.text}</Text>
        </View>
      </View>
    );
  }

  const isMine = message.isMine;
  const senderColor = avatarColorForId(message.senderId);

  const renderStatus = () => {
    if (!isMine) return null;
    if (message.status === 'queued') return <Clock size={12} color={colors.textMuted} />;
    if (message.status === 'sent') return <Check size={13} color={colors.textSecondary} />;
    if (message.status === 'delivered') return <CheckCheck size={13} color={colors.textSecondary} />;
    return <CheckCheck size={13} color={colors.accent} />;
  };

  const renderTransferNote = () => {
    if (!message.transferProgress) return null;
    const { received, total } = message.transferProgress;
    if (received >= total) return null;
    const pct = Math.round((received / Math.max(1, total)) * 100);
    return <Text style={styles.progressText}>Decrypting chunks {pct}%…</Text>;
  };

  return (
    <View style={[styles.row, isMine ? styles.rowMine : styles.rowTheirs]}>
      <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs]}>
        {showSenderName && !isMine && (
          <Text style={[styles.senderName, { color: senderColor }]}>{message.senderName}</Text>
        )}

        {message.kind === 'text' && <Text style={styles.bodyText}>{message.text}</Text>}

        {message.kind === 'image' && (
          <View style={styles.mediaWrap}>
            {message.localUri && !imageError ? (
              <Image
                source={{ uri: message.localUri }}
                style={styles.imagePreview}
                resizeMode="cover"
                onError={() => setImageError(true)}
              />
            ) : (
              <View style={styles.imagePlaceholder}>
                <Lock size={18} color={colors.accent} />
                <Text style={styles.placeholderText}>
                  {message.transferProgress
                    ? `Receiving encrypted image…`
                    : message.attachment?.fileName ?? 'Encrypted image'}
                </Text>
                {message.attachment && (
                  <Text style={styles.placeholderSub}>{formatBytes(message.attachment.byteLength)}</Text>
                )}
              </View>
            )}
            {message.caption ? <Text style={styles.captionText}>{message.caption}</Text> : null}
            {renderTransferNote()}
          </View>
        )}

        {message.kind === 'file' && (
          <View style={styles.fileCard}>
            <View style={styles.fileIcon}>
              <FileText size={18} color={colors.accent} />
            </View>
            <View style={styles.fileMeta}>
              <Text style={styles.fileName} numberOfLines={1}>
                {message.attachment?.fileName ?? 'Encrypted file'}
              </Text>
              <Text style={styles.fileSub}>
                {message.attachment ? formatBytes(message.attachment.byteLength) : '—'} · E2EE
              </Text>
              {renderTransferNote()}
            </View>
          </View>
        )}

        {message.kind === 'voice' && (
          <View style={styles.voiceRow}>
            <Pressable
              onPress={() => onPlayVoice?.(message)}
              style={({ pressed }) => [styles.playBtn, pressed && { opacity: 0.8 }]}
              accessibilityLabel={isPlayingVoice ? 'Pause voice note' : 'Play voice note'}
            >
              {isPlayingVoice ? (
                <Pause size={16} color={colors.accentText} />
              ) : (
                <Play size={16} color={colors.accentText} />
              )}
            </Pressable>
            <View style={styles.waveWrap}>
              <View style={styles.waveBars}>
                {(message.attachment?.waveform ?? DEFAULT_WAVEFORM).slice(0, 18).map((bar, idx) => (
                  <View
                    key={idx}
                    style={[
                      styles.waveBar,
                      {
                        height: Math.max(4, Math.min(24, bar * 24)),
                        backgroundColor: isPlayingVoice ? colors.accent : colors.textSecondary,
                      },
                    ]}
                  />
                ))}
              </View>
              <Text style={styles.voiceMeta}>
                {formatDuration(message.attachment?.durationMs ?? 0)} · Encrypted voice note
              </Text>
            </View>
          </View>
        )}

        <View style={styles.metaRow}>
          <Text style={styles.timeText}>{formatTime(message.sentAt)}</Text>
          {renderStatus()}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    marginVertical: 3,
    paddingHorizontal: 12,
  },
  rowMine: {
    justifyContent: 'flex-end',
  },
  rowTheirs: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '82%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  bubbleMine: {
    backgroundColor: colors.outgoingBubble,
    borderColor: colors.outgoingBorder,
    borderBottomRightRadius: 4,
  },
  bubbleTheirs: {
    backgroundColor: colors.incomingBubble,
    borderColor: colors.incomingBorder,
    borderBottomLeftRadius: 4,
  },
  senderName: {
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  bodyText: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 20,
  },
  mediaWrap: {
    gap: 6,
  },
  imagePreview: {
    width: 220,
    height: 165,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  imagePlaceholder: {
    width: 210,
    height: 120,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    gap: 4,
  },
  placeholderText: {
    color: colors.textSecondary,
    fontSize: 12,
    textAlign: 'center',
  },
  placeholderSub: {
    color: colors.textMuted,
    fontSize: 11,
  },
  captionText: {
    color: colors.text,
    fontSize: 14,
  },
  fileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 190,
  },
  fileIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.sm,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileMeta: {
    flex: 1,
    gap: 2,
  },
  fileName: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  fileSub: {
    color: colors.textMuted,
    fontSize: 12,
  },
  voiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 210,
  },
  playBtn: {
    width: 34,
    height: 34,
    borderRadius: radius.full,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waveWrap: {
    flex: 1,
    gap: 4,
  },
  waveBars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    height: 26,
  },
  waveBar: {
    width: 3,
    borderRadius: 2,
  },
  voiceMeta: {
    color: colors.textMuted,
    fontSize: 11,
  },
  progressText: {
    color: colors.accent,
    fontSize: 11,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
    marginTop: 4,
  },
  timeText: {
    color: colors.textMuted,
    fontSize: 11,
  },
  systemRow: {
    alignItems: 'center',
    marginVertical: 10,
    paddingHorizontal: 20,
  },
  systemPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: radius.full,
    backgroundColor: colors.accentDim,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.28)',
  },
  systemText: {
    color: colors.textSecondary,
    fontSize: 12,
    textAlign: 'center',
  },
});
