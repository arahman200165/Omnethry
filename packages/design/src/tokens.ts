/**
 * The single source of colour, spacing and type. The web reads the generated
 * `tokens.css`; Android reads these objects directly. See decision 0031.
 */

/** The same in both themes: a solid block of one of these carries `ink` text. */
export const fills = {
  amber: '#f5a21b',
  violet: '#a584f7',
  teal: '#2fbb8c',
  coral: '#f56a56',
  cyan: '#3fb6d8',
} as const;

/** Text and icons on a fill. */
export const ink = '#0b0b0d';

export const palettes = {
  dark: {
    canvas: '#18181b',
    rail: '#101012',
    surface: '#242428',
    surfaceRaised: '#2e2e34',
    surfaceHover: '#35353c',
    track: '#333339',
    border: '#36363c',
    borderStrong: '#7b7b86',
    text: '#f4f4f6',
    textMuted: '#b4b4bd',
    accent: '#2f80ed',
    onAccent: ink,
    accentText: '#8dbaff',
    focus: '#8dbaff',
    success: '#2fbb8c',
    warning: '#f5a21b',
    danger: '#ff8a78',
    // The same hues where they are drawn as lines and rings on a surface.
    amber: fills.amber,
    violet: fills.violet,
    teal: fills.teal,
    coral: fills.coral,
    cyan: fills.cyan,
  },
  light: {
    canvas: '#f3f3f6',
    rail: '#ffffff',
    surface: '#ffffff',
    surfaceRaised: '#ececf1',
    surfaceHover: '#e4e4e8',
    track: '#e4e4e8',
    border: '#d9d9e0',
    borderStrong: '#82828d',
    text: '#18181b',
    textMuted: '#5b5b66',
    accent: '#2f80ed',
    onAccent: ink,
    accentText: '#1a5fc4',
    focus: '#1a5fc4',
    success: '#126b51',
    warning: '#7a4f00',
    danger: '#b83224',
    amber: '#b86e00',
    violet: '#7c4fd8',
    teal: '#147a5c',
    coral: '#d03c2b',
    cyan: '#0e7c9b',
  },
} as const;

export type ThemeName = keyof typeof palettes;
export type ColorToken = keyof (typeof palettes)['dark'];
export type Palette = Record<ColorToken, string>;
export type ThemePreference = ThemeName | 'system';
export const themePreferences: readonly ThemePreference[] = ['system', 'dark', 'light'];

export type Hue = keyof typeof fills;
export const hues = Object.keys(fills) as Hue[];

/**
 * A hue for something that has no colour of its own, such as a project. It depends only on the ID,
 * so the web and the phone agree and nothing has to be stored. It is a help to the eye: the name is
 * always shown as well.
 */
export function hueOf(id: string): Hue {
  let hash = 0;
  for (let index = 0; index < id.length; index++) hash = (Math.imul(hash, 31) + id.charCodeAt(index)) >>> 0;
  return hues[hash % hues.length]!;
}

export const spacing = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;
export const radius = { small: 8, control: 12, card: 18, panel: 22, pill: 999 } as const;
export const fontSize = { caption: 13, small: 14, body: 16, title: 20, heading: 30, display: 42 } as const;
export const fontFamily = { body: 'Figtree', heading: 'Gabarito' } as const;

/** Android targets. The web uses `controlSize` with a pointer and this with a finger. */
export const touchTarget = 48;
export const controlSize = 44;

/** CSS pixel widths from the PRD: single stack below `medium`, inspector pane from `wide`. */
export const breakpoints = { medium: 768, wide: 1280 } as const;
