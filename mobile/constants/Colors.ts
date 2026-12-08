// ─── Abhedya Palette ────────────────────────────────────────────────────────
export const AbhedyaColors = {
  // Brand
  primaryNavy: '#172B4D',
  primaryNavyLight: '#1E3A6E',

  // Status
  emergencyRed: '#D92D20',
  emergencyRedLight: '#FEE4E2',
  safeGreen: '#15803D',
  safeGreenLight: '#DCFCE7',
  warningAmber: '#D97706',
  warningAmberLight: '#FEF3C7',
  infoBlue: '#0369A1',
  infoBlueLight: '#E0F2FE',

  // Surfaces
  background: '#F8FAFC',
  surface: '#FFFFFF',
  surfaceElevated: '#F1F5F9',
  border: '#E2E8F0',
  borderLight: '#F1F5F9',

  // Text
  textPrimary: '#172B4D',
  textSecondary: '#64748B',
  textDisabled: '#94A3B8',
  textOnDark: '#FFFFFF',
  textOnRed: '#FFFFFF',
  textOnGreen: '#FFFFFF',

  // Tab bar
  tabDefault: '#94A3B8',
  tabSelected: '#172B4D',
} as const;

// ─── Risk tiers (zone risk + alert severity) ─────────────────────────────────
export const RiskTierColors = {
  GREEN: { fg: '#15803D', bg: '#DCFCE7', label: 'Low risk' },
  YELLOW: { fg: '#A16207', bg: '#FEF9C3', label: 'Watch' },
  ORANGE: { fg: '#C2410C', bg: '#FFEDD5', label: 'High risk' },
  RED: { fg: '#D92D20', bg: '#FEE4E2', label: 'Severe risk' },
} as const;

// ─── Legacy themed tokens (kept for Themed.tsx / useThemeColor compatibility) ─
const tintColorLight = AbhedyaColors.primaryNavy;
const tintColorDark = '#93C5FD';

export default {
  light: {
    text: AbhedyaColors.textPrimary,
    background: AbhedyaColors.background,
    tint: tintColorLight,
    tabIconDefault: AbhedyaColors.tabDefault,
    tabIconSelected: tintColorLight,
  },
  dark: {
    text: '#F8FAFC',
    background: '#0F172A',
    tint: tintColorDark,
    tabIconDefault: '#475569',
    tabIconSelected: tintColorDark,
  },
};
