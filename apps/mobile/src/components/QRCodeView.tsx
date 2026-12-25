import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import QRCode from 'qrcode';
import { colors } from '../theme';

interface QRCodeViewProps {
  value: string;
  size?: number;
}

/**
 * Pure-JS QR code renderer using `qrcode` matrix + `react-native-svg`.
 * Works identically on iOS, Android, and Web with React 19 / RN 0.89.
 */
export function QRCodeView({ value, size = 220 }: QRCodeViewProps) {
  const matrix = useMemo(() => {
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const data = qr.modules.data;
      const cells: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < count; y++) {
        for (let x = 0; x < count; x++) {
          if (data[y * count + x]) {
            cells.push({ x, y });
          }
        }
      }
      return { count, cells };
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) {
    return (
      <View style={[styles.fallback, { width: size, height: size }]}>
        <Text style={styles.fallbackText}>Invite too large for QR code — copy the link below.</Text>
      </View>
    );
  }

  const quietZone = 2;
  const viewSize = matrix.count + quietZone * 2;

  return (
    <View style={[styles.frame, { width: size + 24, height: size + 24 }]}>
      <Svg width={size} height={size} viewBox={`0 0 ${viewSize} ${viewSize}`}>
        <Rect x={0} y={0} width={viewSize} height={viewSize} fill="#FFFFFF" rx={1} />
        {matrix.cells.map((cell) => (
          <Rect
            key={`${cell.x}-${cell.y}`}
            x={cell.x + quietZone}
            y={cell.y + quietZone}
            width={1.02}
            height={1.02}
            fill="#0C0F14"
          />
        ))}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  fallback: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: 16,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackText: {
    color: colors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
  },
});
