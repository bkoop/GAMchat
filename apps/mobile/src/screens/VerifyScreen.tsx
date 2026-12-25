import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ArrowLeft,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  UserMinus,
} from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  computeSafetyNumber,
  toPublicIdentity,
  type LocalIdentity,
} from '@gamchat/protocol';
import { Avatar } from '../components/Avatar';
import { colors, radius, spacing } from '../theme';
import type { StoredRoom } from '../types';

interface VerifyScreenProps {
  identity: LocalIdentity;
  room: StoredRoom;
  verifiedPeers: Record<string, number>;
  onBack: () => void;
  onToggleVerifyPeer: (peerId: string) => void;
  onRotateGroupKeys: () => void;
  onRemoveMember: (peerId: string) => void;
}

export function VerifyScreen({
  identity,
  room,
  verifiedPeers,
  onBack,
  onToggleVerifyPeer,
  onRotateGroupKeys,
  onRemoveMember,
}: VerifyScreenProps) {
  const myPub = toPublicIdentity(identity);

  const confirmRemove = (peerId: string, name: string) => {
    Alert.alert(
      `Remove ${name}?`,
      'This removes them from the group and immediately rotates your Sender Key epoch so they cannot decrypt future messages.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove & Rotate', style: 'destructive', onPress: () => onRemoveMember(peerId) },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Pressable onPress={onBack} style={styles.backBtn}>
          <ArrowLeft size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title}>Security & Keys</Text>
        <View style={{ width: 38 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.infoBox}>
          <ShieldCheck size={22} color={colors.accent} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={styles.infoTitle}>End-to-end encrypted</Text>
            <Text style={styles.infoSub}>
              Compare the 60-digit safety number with each friend in person or on a call to rule out key interception.
            </Text>
          </View>
        </View>

        {room.kind === 'group' && (
          <View style={styles.card}>
            <View style={styles.cardRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>Group Sender Key</Text>
                <Text style={styles.cardSub}>Current key epoch: #{room.epoch}</Text>
              </View>
              <Pressable onPress={onRotateGroupKeys} style={styles.rotateBtn}>
                <RefreshCw size={15} color={colors.accentText} />
                <Text style={styles.rotateText}>Rotate</Text>
              </Pressable>
            </View>
          </View>
        )}

        <Text style={styles.sectionLabel}>
          Members ({room.members.length})
        </Text>

        {room.members.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.cardSub}>
              No friends have joined this room yet. Share an invite QR code to add them.
            </Text>
          </View>
        ) : (
          room.members.map((member) => {
            const safetyNumber = computeSafetyNumber(myPub, member);
            const isVerified = Boolean(verifiedPeers[member.peerId]);
            return (
              <View key={member.peerId} style={styles.card}>
                <View style={styles.memberHeader}>
                  <Avatar id={member.peerId} name={member.displayName} size={42} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.memberName}>{member.displayName}</Text>
                    <Text style={styles.peerId} numberOfLines={1}>
                      ID: {member.peerId}
                    </Text>
                  </View>
                  {isVerified ? (
                    <ShieldCheck size={20} color={colors.verified} />
                  ) : (
                    <ShieldOff size={18} color={colors.textMuted} />
                  )}
                </View>

                <View style={styles.safetyBox}>
                  <Text style={styles.safetyLabel}>Safety number</Text>
                  <Text style={styles.safetyDigits}>{safetyNumber}</Text>
                </View>

                <View style={styles.actions}>
                  <Pressable
                    onPress={() => onToggleVerifyPeer(member.peerId)}
                    style={[
                      styles.verifyBtn,
                      isVerified && styles.verifyBtnActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.verifyBtnText,
                        isVerified && { color: colors.verified },
                      ]}
                    >
                      {isVerified ? 'Verified ✓' : 'Mark as Verified'}
                    </Text>
                  </Pressable>
                  {room.kind === 'group' && (
                    <Pressable
                      onPress={() => confirmRemove(member.peerId, member.displayName)}
                      style={styles.removeBtn}
                      accessibilityLabel={`Remove ${member.displayName}`}
                    >
                      <UserMinus size={17} color={colors.danger} />
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.sm,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  backBtn: { padding: 8 },
  title: { color: colors.text, fontSize: 17, fontWeight: '700' },
  content: { padding: spacing.lg, gap: 12 },
  infoBox: {
    flexDirection: 'row',
    gap: 12,
    backgroundColor: colors.accentDim,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.32)',
    borderRadius: radius.lg,
    padding: spacing.md,
    alignItems: 'flex-start',
  },
  infoTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  infoSub: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  sectionLabel: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    marginTop: 6,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: 12,
  },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  cardSub: { color: colors.textSecondary, fontSize: 13 },
  rotateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.accent,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.md,
  },
  rotateText: { color: colors.accentText, fontSize: 13, fontWeight: '700' },
  memberHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  memberName: { color: colors.text, fontSize: 16, fontWeight: '700' },
  peerId: {
    color: colors.textMuted,
    fontSize: 12,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  safetyBox: {
    backgroundColor: colors.bg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: 12,
    gap: 6,
  },
  safetyLabel: { color: colors.textMuted, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6 },
  safetyDigits: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 22,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    letterSpacing: 0.5,
  },
  actions: { flexDirection: 'row', gap: 8 },
  verifyBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
  },
  verifyBtnActive: {
    backgroundColor: colors.accentDim,
    borderColor: 'rgba(16,185,129,0.45)',
  },
  verifyBtnText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  removeBtn: {
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.dangerDim,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.35)',
  },
});
