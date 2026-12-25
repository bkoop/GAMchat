import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Lock, Radio, ShieldCheck, Smartphone } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius, spacing } from '../theme';

interface OnboardingScreenProps {
  onCreateIdentity: (displayName: string) => Promise<void>;
}

export function OnboardingScreen({ onCreateIdentity }: OnboardingScreenProps) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleContinue = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Pick a display name for your friend group.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreateIdentity(trimmed);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.hero}>
          <View style={styles.logoBadge}>
            <ShieldCheck size={32} color={colors.accent} />
          </View>
          <Text style={styles.title}>GAMchat</Text>
          <Text style={styles.subtitle}>
            Private, decentralized group messaging built directly between your friends&apos; devices.
          </Text>
        </View>

        <View style={styles.features}>
          <FeatureRow
            icon={<Radio size={18} color={colors.accent} />}
            title="Direct peer-to-peer"
            desc="Messages and voice notes flow over WebRTC—no central database."
          />
          <FeatureRow
            icon={<Lock size={18} color={colors.accent} />}
            title="End-to-end encrypted"
            desc="Ed25519 + X25519 + XChaCha20-Poly1305 with safety number checks."
          />
          <FeatureRow
            icon={<Smartphone size={18} color={colors.accent} />}
            title="Zero accounts or phone numbers"
            desc="Your identity keys are generated and stored right on this device."
          />
        </View>

        <View style={styles.form}>
          <Text style={styles.label}>Display name</Text>
          <TextInput
            value={name}
            onChangeText={(t) => {
              setName(t);
              if (error) setError(null);
            }}
            placeholder="e.g. Alex"
            placeholderTextColor={colors.textMuted}
            style={styles.input}
            autoCapitalize="words"
            maxLength={40}
            returnKeyType="done"
            onSubmitEditing={() => void handleContinue()}
          />
          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <Pressable
            onPress={() => void handleContinue()}
            disabled={busy}
            style={({ pressed }) => [
              styles.button,
              (pressed || busy) && { opacity: 0.85 },
            ]}
          >
            <Text style={styles.buttonText}>
              {busy ? 'Generating keys…' : 'Create Local Identity'}
            </Text>
          </Pressable>
          <Text style={styles.hint}>
            Keys stay on this device. Invite friends anytime with a QR code or link.
          </Text>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function FeatureRow({
  icon,
  title,
  desc,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
}) {
  return (
    <View style={styles.featureRow}>
      <View style={styles.featureIcon}>{icon}</View>
      <View style={styles.featureText}>
        <Text style={styles.featureTitle}>{title}</Text>
        <Text style={styles.featureDesc}>{desc}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  container: {
    flex: 1,
    justifyContent: 'space-between',
    padding: spacing.xl,
  },
  hero: {
    alignItems: 'center',
    gap: 10,
    marginTop: spacing.xl,
  },
  logoBadge: {
    width: 68,
    height: 68,
    borderRadius: 22,
    backgroundColor: colors.accentDim,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  title: {
    fontSize: 32,
    fontWeight: '800',
    color: colors.text,
    letterSpacing: -0.6,
  },
  subtitle: {
    fontSize: 15,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 22,
    maxWidth: 320,
  },
  features: {
    gap: 14,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  featureIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  featureText: {
    flex: 1,
    gap: 2,
  },
  featureTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  featureDesc: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  form: {
    gap: 10,
    marginBottom: spacing.md,
  },
  label: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 16,
    color: colors.text,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
  },
  button: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  buttonText: {
    color: colors.accentText,
    fontSize: 16,
    fontWeight: '700',
  },
  hint: {
    color: colors.textMuted,
    fontSize: 12,
    textAlign: 'center',
  },
});
