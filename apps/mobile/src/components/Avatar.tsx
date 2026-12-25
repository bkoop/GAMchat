import { StyleSheet, Text, View } from 'react-native';
import { avatarColorForId, colors } from '../theme';

interface AvatarProps {
  id: string;
  name: string;
  size?: number;
  online?: boolean;
  isGroup?: boolean;
}

export function Avatar({ id, name, size = 44, online, isGroup }: AvatarProps) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || '?';

  const bg = avatarColorForId(id);

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      <View
        style={[
          styles.circle,
          {
            width: size,
            height: size,
            borderRadius: isGroup ? size * 0.3 : size / 2,
            backgroundColor: `${bg}28`,
            borderColor: `${bg}70`,
          },
        ]}
      >
        <Text style={[styles.initials, { color: bg, fontSize: size * 0.36 }]}>{initials}</Text>
      </View>
      {typeof online === 'boolean' && (
        <View
          style={[
            styles.dot,
            {
              width: Math.max(10, size * 0.25),
              height: Math.max(10, size * 0.25),
              borderRadius: 99,
              backgroundColor: online ? colors.accent : colors.textMuted,
            },
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
  },
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  initials: {
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  dot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    borderWidth: 2,
    borderColor: colors.bg,
  },
});
