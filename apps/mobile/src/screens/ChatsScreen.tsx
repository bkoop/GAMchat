import { useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  Lock,
  Plus,
  QrCode,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar } from '../components/Avatar';
import { colors, radius, spacing } from '../theme';
import type { SignalingStatus, StoredRoom } from '../types';
import { formatTime } from '../utils/media';

interface ChatsScreenProps {
  myName: string;
  rooms: StoredRoom[];
  connectedPeersByRoom: Record<string, string[]>;
  verifiedPeers: Record<string, number>;
  signalingStatus: SignalingStatus;
  signalingError?: string;
  onOpenRoom: (roomId: string) => void;
  onCreateGroup: (name: string) => void;
  onOpenInvite: (roomId?: string) => void;
  onOpenSettings: () => void;
}

export function ChatsScreen({
  myName,
  rooms,
  connectedPeersByRoom,
  verifiedPeers,
  signalingStatus,
  signalingError,
  onOpenRoom,
  onCreateGroup,
  onOpenInvite,
  onOpenSettings,
}: ChatsScreenProps) {
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupName, setGroupName] = useState('');

  const statusColor =
    signalingStatus === 'connected'
      ? colors.accent
      : signalingStatus === 'connecting'
        ? colors.warning
        : colors.danger;

  const statusLabel =
    signalingStatus === 'connected'
      ? 'Mesh ready'
      : signalingStatus === 'connecting'
        ? 'Connecting…'
        : 'Offline';

  const handleCreate = () => {
    const trimmed = groupName.trim();
    if (!trimmed) return;
    setGroupName('');
    setGroupModalOpen(false);
    onCreateGroup(trimmed);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>GAMchat</Text>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
            <Text style={styles.statusText}>
              {statusLabel} · {myName}
            </Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          <Pressable
            onPress={() => onOpenInvite()}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.75 }]}
            accessibilityLabel="Invite or join"
          >
            <QrCode size={20} color={colors.text} />
          </Pressable>
          <Pressable
            onPress={onOpenSettings}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.75 }]}
            accessibilityLabel="Settings"
          >
            <Settings size={20} color={colors.text} />
          </Pressable>
        </View>
      </View>

      {signalingError && signalingStatus === 'error' ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{signalingError}</Text>
        </View>
      ) : null}

      <FlatList
        data={rooms}
        keyExtractor={(r) => r.roomId}
        contentContainerStyle={rooms.length === 0 ? styles.emptyList : styles.list}
        ListEmptyComponent={
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <Users size={28} color={colors.accent} />
            </View>
            <Text style={styles.emptyTitle}>Start your private circle</Text>
            <Text style={styles.emptySub}>
              Create an encrypted friend group or scan/paste a friend&apos;s signed invite link to chat directly peer-to-peer.
            </Text>
            <View style={styles.emptyButtons}>
              <Pressable
                onPress={() => setGroupModalOpen(true)}
                style={styles.primaryBtn}
              >
                <Plus size={16} color={colors.accentText} />
                <Text style={styles.primaryBtnText}>New Group</Text>
              </Pressable>
              <Pressable
                onPress={() => onOpenInvite()}
                style={styles.secondaryBtn}
              >
                <QrCode size={16} color={colors.text} />
                <Text style={styles.secondaryBtnText}>Join Invite</Text>
              </Pressable>
            </View>
          </View>
        }
        renderItem={({ item }) => {
          const onlinePeers = connectedPeersByRoom[item.roomId] ?? [];
          const allVerified =
            item.members.length > 0 && item.members.every((m) => Boolean(verifiedPeers[m.peerId]));

          return (
            <Pressable
              onPress={() => onOpenRoom(item.roomId)}
              style={({ pressed }) => [styles.roomRow, pressed && styles.roomRowPressed]}
            >
              <Avatar
                id={item.roomId}
                name={item.name}
                size={48}
                online={onlinePeers.length > 0}
                isGroup={item.kind === 'group'}
              />
              <View style={styles.roomBody}>
                <View style={styles.roomTop}>
                  <View style={styles.roomTitleRow}>
                    <Text style={styles.roomName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    {allVerified ? (
                      <ShieldCheck size={14} color={colors.verified} />
                    ) : (
                      <Lock size={12} color={colors.textMuted} />
                    )}
                  </View>
                  {item.lastMessageAt ? (
                    <Text style={styles.roomTime}>{formatTime(item.lastMessageAt)}</Text>
                  ) : null}
                </View>
                <View style={styles.roomBottom}>
                  <Text style={styles.roomPreview} numberOfLines={1}>
                    {item.lastMessageText ??
                      (onlinePeers.length > 0
                        ? `${onlinePeers.length} peer${onlinePeers.length === 1 ? '' : 's'} connected P2P`
                        : `${item.members.length} member${item.members.length === 1 ? '' : 's'} · waiting for peers`)}
                  </Text>
                  {item.unreadCount > 0 ? (
                    <View style={styles.unreadBadge}>
                      <Text style={styles.unreadText}>{item.unreadCount}</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </Pressable>
          );
        }}
      />

      {rooms.length > 0 && (
        <Pressable
          onPress={() => setGroupModalOpen(true)}
          style={({ pressed }) => [styles.fab, pressed && { opacity: 0.85 }]}
          accessibilityLabel="Create new encrypted group"
        >
          <Plus size={24} color={colors.accentText} />
        </Pressable>
      )}

      <Modal
        visible={groupModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setGroupModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>New Encrypted Group</Text>
            <Text style={styles.modalSub}>
              A random room ID and Sender Key epoch are created locally on your device.
            </Text>
            <TextInput
              value={groupName}
              onChangeText={setGroupName}
              placeholder="e.g. Weekend Crew"
              placeholderTextColor={colors.textMuted}
              style={styles.modalInput}
              autoFocus
              maxLength={48}
              onSubmitEditing={handleCreate}
            />
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setGroupModalOpen(false)}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={handleCreate} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Create</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  title: {
    color: colors.text,
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 99,
  },
  statusText: {
    color: colors.textSecondary,
    fontSize: 12,
  },
  headerActions: {
    flexDirection: 'row',
    gap: 8,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  banner: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.warningDim,
    borderWidth: 1,
    borderColor: 'rgba(245,158,11,0.35)',
  },
  bannerText: {
    color: colors.warning,
    fontSize: 12,
    lineHeight: 17,
  },
  list: {
    paddingVertical: 6,
  },
  emptyList: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
    gap: 12,
  },
  emptyIcon: {
    width: 58,
    height: 58,
    borderRadius: 18,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 19,
    fontWeight: '700',
  },
  emptySub: {
    color: colors.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
  emptyButtons: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.accent,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: radius.md,
  },
  primaryBtnText: {
    color: colors.accentText,
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: radius.md,
  },
  secondaryBtnText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  roomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  roomRowPressed: {
    backgroundColor: colors.surface,
  },
  roomBody: {
    flex: 1,
    gap: 4,
  },
  roomTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  roomTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  roomName: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  roomTime: {
    color: colors.textMuted,
    fontSize: 12,
  },
  roomBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  roomPreview: {
    color: colors.textSecondary,
    fontSize: 13,
    flex: 1,
  },
  unreadBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 99,
    paddingHorizontal: 6,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadText: {
    color: colors.accentText,
    fontSize: 11,
    fontWeight: '800',
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: 12,
  },
  modalTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  modalSub: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  modalInput: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 15,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
});
