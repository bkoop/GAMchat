export const colors = {
  bg: '#0C0F14',
  surface: '#141922',
  surfaceElevated: '#1C2330',
  border: '#252E3F',
  borderSubtle: '#1E2634',

  text: '#F2F5FA',
  textSecondary: '#98A4BA',
  textMuted: '#66738A',

  accent: '#10B981', // calm encrypted emerald
  accentDim: 'rgba(16, 185, 129, 0.14)',
  accentText: '#052E1D',

  outgoingBubble: '#12382D',
  outgoingBorder: '#1E5B49',
  incomingBubble: '#181F2B',
  incomingBorder: '#242E40',

  verified: '#34D399',
  warning: '#F59E0B',
  warningDim: 'rgba(245, 158, 11, 0.14)',
  danger: '#EF4444',
  dangerDim: 'rgba(239, 68, 68, 0.14)',
  info: '#60A5FA',
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  full: 999,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

export function avatarColorForId(id: string): string {
  const palette = [
    '#10B981',
    '#3B82F6',
    '#8B5CF6',
    '#F59E0B',
    '#EC4899',
    '#14B8A6',
    '#6366F1',
    '#F97316',
  ];
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return palette[Math.abs(hash) % palette.length]!;
}
