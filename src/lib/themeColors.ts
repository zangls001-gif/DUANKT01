import type { ThemeColors, ThemeMode } from '../types/hub';

export type RequiredThemeColors = Required<ThemeColors>;

export const DEFAULT_LIGHT_THEME_COLORS: RequiredThemeColors = {
  primaryColor: '#18181b',
  buttonColor: '#18181b',
  sidebarColor: '#f4f4f5',
  bgColor: '#ffffff',
  activeItemColor: '#e4e4e7',
};

export const DEFAULT_DARK_THEME_COLORS: RequiredThemeColors = {
  primaryColor: '#f4f4f5',
  buttonColor: '#f4f4f5',
  sidebarColor: '#18181b',
  bgColor: '#09090b',
  activeItemColor: '#27272a',
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeHex(val: string | undefined | null, fallback: string): string {
  if (typeof val === 'string' && HEX_RE.test(val.trim())) {
    return val.trim().toLowerCase();
  }
  return fallback;
}

export function getContrastText(hex: string): string {
  const clean = normalizeHex(hex, '#ffffff').slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.42 ? '#111827' : '#ffffff';
}

export function resolveThemeColors(
  theme: ThemeMode,
  custom?: ThemeColors,
): RequiredThemeColors {
  const defaults = theme === 'dark' ? DEFAULT_DARK_THEME_COLORS : DEFAULT_LIGHT_THEME_COLORS;
  return {
    primaryColor: normalizeHex(custom?.primaryColor, defaults.primaryColor),
    buttonColor: normalizeHex(custom?.buttonColor, defaults.buttonColor),
    sidebarColor: normalizeHex(custom?.sidebarColor, defaults.sidebarColor),
    bgColor: normalizeHex(custom?.bgColor, defaults.bgColor),
    activeItemColor: normalizeHex(custom?.activeItemColor, defaults.activeItemColor),
  };
}

export function applyThemeColorsToRoot(
  theme: ThemeMode,
  custom?: ThemeColors,
): RequiredThemeColors {
  const resolved = resolveThemeColors(theme, custom);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.style.setProperty('--app-primary', resolved.primaryColor);
    root.style.setProperty('--app-primary-text', getContrastText(resolved.primaryColor));
    root.style.setProperty('--app-button', resolved.buttonColor);
    root.style.setProperty('--app-button-text', getContrastText(resolved.buttonColor));
    root.style.setProperty('--app-sidebar', resolved.sidebarColor);
    root.style.setProperty('--app-sidebar-text', getContrastText(resolved.sidebarColor));
    root.style.setProperty('--app-bg', resolved.bgColor);
    root.style.setProperty('--app-bg-text', getContrastText(resolved.bgColor));
    root.style.setProperty('--app-active', resolved.activeItemColor);
    root.style.setProperty('--app-active-text', getContrastText(resolved.activeItemColor));
  }
  return resolved;
}

export function loadStoredThemeColors(): ThemeColors | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem('pkh_theme_colors');
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as ThemeColors;
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function saveStoredThemeColors(colors?: ThemeColors): void {
  if (typeof window === 'undefined') return;
  if (!colors || Object.keys(colors).length === 0) {
    localStorage.removeItem('pkh_theme_colors');
  } else {
    localStorage.setItem('pkh_theme_colors', JSON.stringify(colors));
  }
}
