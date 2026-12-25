import { useState } from 'react';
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
import { ArrowLeft, Check, Copy, RefreshCw, Trash2 } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { computeShortFingerprint, toPublicIdentity, type LocalIdentity } from '@gamchat/protocol';
import { colors, radius, spacing } from '../theme';
import type { AppSettings, SignalingStatus } from '../types';

interface SettingsScreenProps {
  identity: LocalIdentity;
  settings: AppSettings;
  signalingStatus: SignalingStatus;
  onBack: () => void;
  onSaveSettings: (next: AppSettings) => void;
  onReconnect: () => void;
  onResetAll: () => void;
}

export function SettingsScreen({
  identity,
  settings,
  signalingStatus,
  onBack,
  onSaveSettings,
  onReconnect,
  onResetAll,
}: SettingsScreenProps) {
  const [signalingUrl, setSignalingUrl] = useState(settings.signalingUrl);
  const [turnServerUrl, setTurnServerUrl] = useState(settings.turnServerUrl ?? '');
  const [turnUsername, setTurnUsername] = useState(settings.turnUsername ?? '');
  const [turnCredential, setTurnCredential] = useState(settings.turnCredential ?? '');
  const [saved, setSaved] = useState(false);

  const fingerprint = computeShortFingerprint(toPublicIdentity(identity));

  const handleSave = () => {
    const cleanUrl = signalingUrl.trim();
    if (!cleanUrl.startsWith('ws://') && !cleanUrl.startsWith('wss://')) {
      Alert.alert('Invalid URL', 'Signaling URL must start with ws:// or wss://');
      return;
    }
    onSaveSettings({
      ...settings,
      signalingUrl: cleanUrl,
      turnServerUrl: turnServerUrl.trim() || undefined,
      turnUsername: turnUsername.trim() || undefined,
      turnCredential: turnCredential.trim() || undefined,
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  };

  const handleReset = () => {
    Alert.alert(
      'Delete local identity & chats?',
      'Because GAMchat has no central database, deleting local data cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete Everything', style: 'destructive', onPress: onResetAll },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Pressable onPress={onBack} style={styles.backBtn}>
          <ArrowLeft size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title}>Settings</Text>
        <View style={{ width: 38 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Your Device Identity</Text>
          <Text style={styles.fieldLabel}>Display Name</Text>
          <Text style={styles.fieldValue}>{identity.displayName}</Text>

          <Text style={styles.fieldLabel}>Fingerprint</Text>
          <Pressable
            onPress={() => void Clipboard.setStringAsync(fingerprint)}
            style={styles.copyRow}
          >
            <Text style={styles.mono}>{fingerprint}</Text>
            <Copy size={15} color={colors.textSecondary} />
          </Pressable>

          <Text style={styles.fieldLabel}>Peer ID</Text>
          <Text style={styles.monoSmall}>{identity.peerId}</Text>
          {Platform.OS === 'web' && (
            <Text style={styles.note}>
              Web preview stores keys in browser localStorage. Native iOS/Android builds use hardware-backed SecureStore.
            </Text>
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Signaling Server (Self-Host)</Text>
            <Text style={styles.statusChip}>{signalingStatus}</Text>
          </View>
          <Text style={styles.cardSub}>
            Only relays temporary WebRTC handshakes using hashed room IDs—never stores messages.
          </Text>

          <Text style={styles.fieldLabel}>WebSocket URL</Text>
          <TextInput
            value={signalingUrl}
            onChangeText={setSignalingUrl}
            placeholder="wss://signal.yourdomain.com"
            placeholderTextColor={colors.textMuted}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
          />

          <Text style={styles.fieldLabel}>Optional TURN Server (for strict NATs)</Text>
          <TextInput
            value={turnServerUrl}
            onChangeText={setTurnServerUrl}
            placeholder="turn:turn.yourdomain.com:3478"
            placeholderTextColor={colors.textMuted}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {turnServerUrl.trim().length > 0 && (
            <View style={styles.turnRow}>
              <TextInput
                value={turnUsername}
                onChangeText={setTurnUsername}
                placeholder="TURN username"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { flex: 1 }]}
                autoCapitalize="none"
              />
              <TextInput
                value={turnCredential}
                onChangeText={setTurnCredential}
                placeholder="TURN secret"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { flex: 1 }]}
                secureTextEntry
                autoCapitalize="none"
              />
            </View>
          )}

          <View style={styles.buttonRow}>
            <Pressable onPress={handleSave} style={styles.primaryBtn}>
              {saved ? <Check size={16} color={colors.accentText} /> : null}
              <Text style={styles.primaryBtnText}>{saved ? 'Saved' : 'Save & Apply'}</Text>
            </Pressable>
            <Pressable onPress={onReconnect} style={styles.secondaryBtn}>
              <RefreshCw size={16} color={colors.text} />
              <Text style={styles.secondaryBtnText}>Reconnect</Text>
            </Pressable>
          </View>
        </View>

        <View style={[styles.card, { borderColor: 'rgba(239,68,68,0.35)' }]}>
          <Text style={[styles.cardTitle, { color: colors.danger }]}>Danger Zone</Text>
          <Pressable onPress={handleReset} style={styles.dangerBtn}>
            <Trash2 size={16} color={colors.danger} />
            <Text style={styles.dangerText}>Wipe Local Keys & History</Text>
          </Pressable>
        </View>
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
  content: { padding: spacing.lg, gap: 14 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: 10,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  cardSub: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  statusChip: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'capitalize',
    backgroundColor: colors.accentDim,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  fieldLabel: { color: colors.textMuted, fontSize: 12, fontWeight: '600', marginTop: 4 },
  fieldValue: { color: colors.text, fontSize: 15, fontWeight: '600' },
  copyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  mono: {
    color: colors.accent,
    fontSize: 14,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontWeight: '700',
  },
  monoSmall: {
    color: colors.textSecondary,
    fontSize: 12,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  note: { color: colors.warning, fontSize: 12, lineHeight: 17, marginTop: 4 },
  input: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: colors.text,
    fontSize: 14,
  },
  turnRow: { flexDirection: 'row', gap: 8 },
  buttonRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.accent,
    paddingVertical: 12,
    borderRadius: radius.md,
  },
  primaryBtnText: { color: colors.accentText, fontSize: 14, fontWeight: '700' },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: radius.md,
  },
  secondaryBtnText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  dangerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.dangerDim,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.4)',
    paddingVertical: 12,
    borderRadius: radius.md,
  },
  dangerText: { color: colors.danger, fontSize: 14, fontWeight: '700' },
});
