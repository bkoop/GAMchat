import { useMemo, useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ArrowLeft, Check, Copy, Link2, QrCode, ScanLine } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { CameraView, useCameraPermissions } from 'expo-camera';
import {
  createSignedInvite,
  encodeInviteLink,
  parseAndVerifyInvite,
  type LocalIdentity,
  type SignedInvite,
} from '@gamchat/protocol';
import { QRCodeView } from '../components/QRCodeView';
import { colors, radius, spacing } from '../theme';
import type { StoredRoom } from '../types';

interface InviteScreenProps {
  identity: LocalIdentity;
  signalingUrl: string;
  room?: StoredRoom;
  onBack: () => void;
  onAcceptInvite: (invite: SignedInvite) => void;
}

export function InviteScreen({
  identity,
  signalingUrl,
  room,
  onBack,
  onAcceptInvite,
}: InviteScreenProps) {
  const [tab, setTab] = useState<'share' | 'join'>('share');
  const [pasteText, setPasteText] = useState('');
  const [copied, setCopied] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cameraPerm, requestCameraPerm] = useCameraPermissions();

  const inviteLink = useMemo(() => {
    const invite = createSignedInvite(identity, {
      kind: room ? room.kind : 'dm',
      roomId: room?.roomId,
      roomName: room?.name,
      signalingUrl,
    });
    return encodeInviteLink(invite);
  }, [identity, room, signalingUrl]);

  const handleCopy = async () => {
    await Clipboard.setStringAsync(inviteLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleVerifyAndJoin = (raw: string) => {
    const result = parseAndVerifyInvite(raw);
    if (!result.ok) {
      Alert.alert('Invalid invite', result.reason);
      return;
    }
    if (result.invite.inviter.peerId === identity.peerId) {
      Alert.alert('That is your own invite', 'Share this link or QR code with a friend instead.');
      return;
    }
    setScanning(false);
    onAcceptInvite(result.invite);
  };

  const handleStartScan = async () => {
    if (Platform.OS === 'web') {
      Alert.alert('Use paste on Web', 'Paste your friend’s gamchat://invite link below.');
      return;
    }
    if (!cameraPerm?.granted) {
      const res = await requestCameraPerm();
      if (!res.granted) {
        Alert.alert('Camera required', 'Allow camera access to scan QR invites.');
        return;
      }
    }
    setScanning(true);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Pressable onPress={onBack} style={styles.backBtn}>
          <ArrowLeft size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title}>{room ? `Invite to ${room.name}` : 'Invite or Join'}</Text>
        <View style={{ width: 38 }} />
      </View>

      <View style={styles.tabs}>
        <Pressable
          onPress={() => setTab('share')}
          style={[styles.tabBtn, tab === 'share' && styles.tabBtnActive]}
        >
          <QrCode size={15} color={tab === 'share' ? colors.accentText : colors.textSecondary} />
          <Text style={[styles.tabText, tab === 'share' && styles.tabTextActive]}>Share QR</Text>
        </Pressable>
        <Pressable
          onPress={() => setTab('join')}
          style={[styles.tabBtn, tab === 'join' && styles.tabBtnActive]}
        >
          <Link2 size={15} color={tab === 'join' ? colors.accentText : colors.textSecondary} />
          <Text style={[styles.tabText, tab === 'join' && styles.tabTextActive]}>Scan / Join</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {tab === 'share' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {room ? `Signed ${room.kind === 'group' ? 'group' : 'chat'} invite` : 'Your personal DM invite'}
            </Text>
            <Text style={styles.cardSub}>
              Cryptographically signed with your Ed25519 key. Expires in 7 days.
            </Text>

            <View style={styles.qrWrap}>
              <QRCodeView value={inviteLink} size={210} />
            </View>

            <Pressable
              onPress={() => void handleCopy()}
              style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }]}
            >
              {copied ? (
                <Check size={17} color={colors.accentText} />
              ) : (
                <Copy size={17} color={colors.accentText} />
              )}
              <Text style={styles.primaryBtnText}>
                {copied ? 'Invite Link Copied' : 'Copy Signed Invite Link'}
              </Text>
            </Pressable>
            <Text style={styles.linkPreview} numberOfLines={2}>
              {inviteLink}
            </Text>
          </View>
        ) : scanning ? (
          <View style={styles.scannerWrap}>
            <CameraView
              style={styles.camera}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={(ev) => handleVerifyAndJoin(ev.data)}
            />
            <Pressable onPress={() => setScanning(false)} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>Cancel Scanner</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Join a friend&apos;s circle</Text>
            <Text style={styles.cardSub}>
              Scan their QR code or paste a signed <Text style={styles.mono}>gamchat://invite</Text> link.
            </Text>

            <Pressable onPress={() => void handleStartScan()} style={styles.secondaryBtn}>
              <ScanLine size={17} color={colors.text} />
              <Text style={styles.secondaryBtnText}>Scan Invite QR Code</Text>
            </Pressable>

            <View style={styles.dividerRow}>
              <View style={styles.divider} />
              <Text style={styles.dividerText}>or paste link</Text>
              <View style={styles.divider} />
            </View>

            <TextInput
              value={pasteText}
              onChangeText={setPasteText}
              placeholder="gamchat://invite?data=..."
              placeholderTextColor={colors.textMuted}
              style={styles.pasteInput}
              multiline
              autoCapitalize="none"
              autoCorrect={false}
            />

            <Pressable
              onPress={() => handleVerifyAndJoin(pasteText)}
              disabled={!pasteText.trim()}
              style={({ pressed }) => [
                styles.primaryBtn,
                (!pasteText.trim() || pressed) && { opacity: 0.7 },
              ]}
            >
              <Text style={styles.primaryBtnText}>Verify Signature & Join</Text>
            </Pressable>
          </View>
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
  tabs: {
    flexDirection: 'row',
    gap: 8,
    margin: spacing.lg,
    padding: 4,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: radius.sm,
  },
  tabBtnActive: {
    backgroundColor: colors.accent,
  },
  tabText: { color: colors.textSecondary, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: colors.accentText, fontWeight: '700' },
  content: { paddingHorizontal: spacing.lg, paddingBottom: 32 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: 14,
  },
  cardTitle: { color: colors.text, fontSize: 18, fontWeight: '700', textAlign: 'center' },
  cardSub: { color: colors.textSecondary, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  qrWrap: { alignItems: 'center', marginVertical: 6 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.accent,
    paddingVertical: 13,
    borderRadius: radius.md,
  },
  primaryBtnText: { color: colors.accentText, fontSize: 15, fontWeight: '700' },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 13,
    borderRadius: radius.md,
  },
  secondaryBtnText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  linkPreview: {
    color: colors.textMuted,
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    textAlign: 'center',
  },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  divider: { flex: 1, height: 1, backgroundColor: colors.border },
  dividerText: { color: colors.textMuted, fontSize: 12 },
  pasteInput: {
    minHeight: 90,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 12,
    color: colors.text,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  mono: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', color: colors.accent },
  scannerWrap: { gap: 14 },
  camera: { height: 340, borderRadius: radius.xl, overflow: 'hidden' },
});
