/**
 * The single source of colour, spacing and type. The web reads the generated
 * `tokens.css`; Android reads these objects directly.
 */

export const palettes = {
  dark: {
    canvas: '#101216',
    surface: '#171a20',
    surfaceRaised: '#1f232b',
    surfaceHover: '#282d37',
    border: '#333a46',
    borderStrong: '#6b7689',
    text: '#eef0f4',
    textMuted: '#a9b2c1',
    accent: '#1e66f0',
    onAccent: '#ffffff',
    accentText: '#74a9ff',
    focus: '#8cb9ff',
    success: '#3ddc97',
    warning: '#ffc247',
    danger: '#ff6b7a',
    today: '#ffb020',
    inbox: '#2fd4e6',
    library: '#b48cff',
    more: '#ff7ab8',
  },
  light: {
    canvas: '#f7f9fc',
    surface: '#ffffff',
    surfaceRaised: '#eef2f8',
    surfaceHover: '#e3e9f3',
    border: '#d3dbe8',
    borderStrong: '#6f7b8f',
    text: '#14171d',
    textMuted: '#4b5566',
    accent: '#0b57d0',
    onAccent: '#ffffff',
    accentText: '#0a4fc2',
    focus: '#0b57d0',
    success: '#0a7a4b',
    warning: '#8a5a00',
    danger: '#c31d34',
    today: '#9a5b00',
    inbox: '#00707e',
    library: '#6d35d4',
    more: '#b81d6c',
  },
} as const;

export type ThemeName = keyof typeof palettes;
export type ColorToken = keyof (typeof palettes)['dark'];
export type Palette = Record<ColorToken, string>;
export type ThemePreference = ThemeName | 'system';
export const themePreferences: readonly ThemePreference[] = ['system', 'dark', 'light'];

export const spacing = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;
export const radius = { control: 6, panel: 10 } as const;
export const fontSize = { small: 13, body: 16, title: 20, heading: 24 } as const;
export const touchTarget = 48;

/** CSS pixel widths from the PRD: single stack below `medium`, inspector pane from `wide`. */
export const breakpoints = { medium: 768, wide: 1280 } as const;
