import { writeFileSync } from 'node:fs';
import {
  controlSize,
  fills,
  fontFamily,
  fontSize,
  ink,
  palettes,
  radius,
  spacing,
  breakpoints,
  touchTarget,
  type Palette,
} from '../src/tokens.ts';

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

const colors = (palette: Palette, indent: string) =>
  Object.entries(palette)
    .map(([name, value]) => `${indent}--color-${kebab(name)}: ${value};`)
    .join('\n');

const sizes = (prefix: string, scale: Record<string, number>) =>
  Object.entries(scale).map(([name, value]) => `  --${prefix}-${name}: ${value / 16}rem;`);

const fillColors = Object.entries(fills).map(([name, value]) => `  --fill-${name}: ${value};`);

// The fontsource variable fonts register themselves under these names.
const family = (name: string) => `'${name} Variable', system-ui, 'Segoe UI', sans-serif`;

const css = `/* Generated from src/tokens.ts by scripts/generate-css.ts. Do not edit. */
:root {
  color-scheme: dark;
${colors(palettes.dark, '  ')}
${fillColors.join('\n')}
  --color-ink: ${ink};
${[...sizes('space', spacing), ...sizes('radius', radius), ...sizes('font', fontSize)].join('\n')}
  --family-body: ${family(fontFamily.body)};
  --family-heading: ${family(fontFamily.heading)};
  --touch-target: ${controlSize / 16}rem;
}

:root[data-theme='light'] {
  color-scheme: light;
${colors(palettes.light, '  ')}
}

@media (prefers-color-scheme: light) {
  :root:not([data-theme]) {
    color-scheme: light;
${colors(palettes.light, '    ')}
  }
}

@media (pointer: coarse), (width < ${breakpoints.medium}px) {
  :root {
    --touch-target: ${touchTarget / 16}rem;
  }
}
`;

writeFileSync(new URL('../tokens.css', import.meta.url), css);
