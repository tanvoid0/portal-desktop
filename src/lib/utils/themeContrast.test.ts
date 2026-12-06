// QA-200: error text must be readable in both themes. These read the real tokens out of
// src/app.css (no app, no browser) and check WCAG contrast, so a later palette edit that
// brings back dark-red-on-near-black fails here instead of in front of a user.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../app.css', import.meta.url), 'utf8');

type Rgb = [number, number, number];
type Theme = Record<string, string>;

/** Body of the first rule whose selector is exactly `selector` (brace-matched). */
function ruleBody(selector: string): string {
  const open = new RegExp(`(?:^|\\n)\\s*${selector.replace('.', '\\.')}\\s*\\{`).exec(css);
  if (!open) throw new Error(`no ${selector} rule in app.css`);
  const start = open.index + open[0].length;
  let depth = 1;
  for (let i = start; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(start, i);
  }
  throw new Error(`unclosed ${selector} rule in app.css`);
}

function declarations(body: string): Theme {
  const out: Theme = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const light: Theme = declarations(ruleBody(':root'));
const dark: Theme = { ...light, ...declarations(ruleBody('.dark')) };

/** `--x: var(--y)` aliases are followed; the result is a bare "H S% L%" triple. */
function token(theme: Theme, name: string): string {
  let value = theme[name];
  for (let hops = 0; value?.startsWith('var(--'); hops++) {
    if (hops > 8) throw new Error(`alias loop at --${name}`);
    value = theme[/var\(--([a-z0-9-]+)\)/.exec(value)![1]];
  }
  if (!value) throw new Error(`--${name} is not defined`);
  return value;
}

function rgb(theme: Theme, name: string): Rgb {
  const [h, s, l] = token(theme, name)
    .match(/[\d.]+/g)!
    .map(Number);
  const [sat, lig] = [s / 100, l / 100];
  const chroma = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = chroma * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lig - chroma / 2;
  const [r, g, b] = [
    [chroma, x, 0],
    [x, chroma, 0],
    [0, chroma, x],
    [0, x, chroma],
    [x, 0, chroma],
    [chroma, 0, x],
  ][Math.floor(h / 60) % 6];
  return [r + m, g + m, b + m].map((c) => c * 255) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

/** `colour` at `alpha` over `under`: what bg-destructive/10 paints. */
function over(colour: Rgb, alpha: number, under: Rgb): Rgb {
  return colour.map((c, i) => c * alpha + under[i] * (1 - alpha)) as Rgb;
}

const WHITE: Rgb = [255, 255, 255];
const AA = 4.5;
const themes: [string, Theme][] = [
  ['light', light],
  ['dark', dark],
];
// The three backgrounds named in QA-200, plus the two used for hovered rows and chips.
const surfaces = ['background', 'card', 'popover', 'muted', 'accent'];

describe.each(themes)('%s theme: error text', (_name, theme) => {
  it.each(surfaces)('text-destructive on %s is AA', (surface) => {
    expect(contrast(rgb(theme, 'destructive'), rgb(theme, surface))).toBeGreaterThanOrEqual(AA);
  });

  it.each(surfaces)('text-status-error on %s is AA', (surface) => {
    expect(contrast(rgb(theme, 'status-error'), rgb(theme, surface))).toBeGreaterThanOrEqual(AA);
  });

  it('text-status-error on bg-status-error-bg is AA', () => {
    expect(
      contrast(rgb(theme, 'status-error'), rgb(theme, 'status-error-bg'))
    ).toBeGreaterThanOrEqual(AA);
  });

  // `bg-destructive/10 text-destructive` chips and `data-highlighted:bg-destructive/20`
  // menu rows paint the text over its own tint.
  it.each(['background', 'card', 'popover'])(
    'text-destructive on bg-destructive/10 and /20 over %s is AA',
    (surface) => {
      const fg = rgb(theme, 'destructive');
      for (const alpha of [0.1, 0.2]) {
        expect(contrast(fg, over(fg, alpha, rgb(theme, surface)))).toBeGreaterThanOrEqual(AA);
      }
    }
  );
});

describe('destructive fills keep a readable label', () => {
  it('light: white label on the solid button and on its hover/90', () => {
    const fill = rgb(light, 'destructive');
    for (const surface of ['background', 'card']) {
      expect(contrast(WHITE, fill)).toBeGreaterThanOrEqual(AA);
      expect(contrast(WHITE, over(fill, 0.9, rgb(light, surface)))).toBeGreaterThanOrEqual(AA);
    }
  });

  // Vendored button.svelte / badge.svelte: `dark:bg-destructive/60` and `/70` under text-white.
  // The compiled CSS orders `dark:` after `hover:`, so in dark the /60 fill also holds on hover.
  it.each([0.6, 0.7])('dark: white label on bg-destructive/%s', (alpha) => {
    const fill = rgb(dark, 'destructive');
    for (const surface of ['background', 'card', 'popover', 'muted']) {
      expect(contrast(WHITE, over(fill, alpha, rgb(dark, surface)))).toBeGreaterThanOrEqual(AA);
    }
  });

  // App code: `bg-destructive text-destructive-foreground hover:bg-destructive/90`.
  it.each(themes)(
    '%s: destructive-foreground on the solid fill and on hover/90',
    (_name, theme) => {
      const [fill, label] = [rgb(theme, 'destructive'), rgb(theme, 'destructive-foreground')];
      expect(contrast(label, fill)).toBeGreaterThanOrEqual(AA);
      expect(contrast(label, over(fill, 0.9, rgb(theme, 'card')))).toBeGreaterThanOrEqual(AA);
    }
  );
});
