import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fills, hueOf, hues, ink, palettes, type ColorToken } from '../src/tokens.ts';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const surfaces: ColorToken[] = ['canvas', 'rail', 'surface', 'surfaceRaised', 'surfaceHover'];

// WCAG 2.2 AA: 4.5:1 for text, 3:1 for essential graphics such as icons, focus rings and control edges.
const text: ColorToken[] = ['text', 'textMuted', 'accentText', 'danger'];
const graphics: ColorToken[] = ['focus', 'success', 'warning', 'danger', ...hues];

for (const [theme, palette] of Object.entries(palettes)) {
  test(`${theme}: text is readable on every surface`, () => {
    for (const surface of surfaces) {
      for (const token of text) {
        const ratio = contrast(palette[token], palette[surface]);
        assert.ok(ratio >= 4.5, `${token} on ${surface} is ${ratio.toFixed(2)}`);
      }
    }
  });

  test(`${theme}: primary action label is readable`, () => {
    const ratio = contrast(palette.onAccent, palette.accent);
    assert.ok(ratio >= 4.5, ratio.toFixed(2));
  });

  test(`${theme}: graphics and control edges are distinguishable`, () => {
    for (const surface of surfaces) {
      for (const token of graphics) {
        const ratio = contrast(palette[token], palette[surface]);
        assert.ok(ratio >= 3, `${token} on ${surface} is ${ratio.toFixed(2)}`);
      }
    }
    for (const surface of ['canvas', 'surface'] as const) {
      const ratio = contrast(palette.borderStrong, palette[surface]);
      assert.ok(ratio >= 3, `borderStrong on ${surface} is ${ratio.toFixed(2)}`);
    }
  });
}

test('text on a filled block is readable', () => {
  for (const hue of hues) {
    const ratio = contrast(ink, fills[hue]);
    assert.ok(ratio >= 4.5, `ink on ${hue} is ${ratio.toFixed(2)}`);
  }
});

test('a hue depends only on the ID', () => {
  const id = '019b6f2e-0000-7000-8000-000000000001';
  assert.equal(hueOf(id), hueOf(id));
  assert.ok(hues.includes(hueOf('')));
});
