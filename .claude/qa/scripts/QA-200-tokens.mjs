// QA-200, no app needed: contrast ratios of the destructive / status-error tokens, computed from
// the real src/app.css. Same maths as src/lib/utils/themeContrast.test.ts (which asserts them).
//   node .claude/qa/scripts/QA-200-tokens.mjs                    # the working tree
//   git show main:src/app.css > before.css; node .claude/qa/scripts/QA-200-tokens.mjs before.css
import { readFileSync } from 'node:fs';

const css = readFileSync(process.argv[2] ?? 'src/app.css', 'utf8');
const body = (sel) => {
  const open = new RegExp(`(?:^|\\n)\\s*${sel.replace('.', '\\.')}\\s*\\{`).exec(css);
  let depth = 1, i = open.index + open[0].length;
  const start = i;
  for (; depth; i++) depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0;
  return css.slice(start, i - 1);
};
const decls = (b) => Object.fromEntries([...b.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const light = decls(body(':root'));
const themes = { light, dark: { ...light, ...decls(body('.dark')) } };

const rgb = (t, name) => {
  let v = t[name];
  while (v.startsWith('var(--')) v = t[/var\(--([a-z0-9-]+)\)/.exec(v)[1]];
  const [h, s, l] = v.match(/[\d.]+/g).map(Number);
  const c = (1 - Math.abs((2 * l) / 100 - 1)) * (s / 100);
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l / 100 - c / 2;
  const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(h / 60) % 6];
  return [r + m, g + m, b + m].map((n) => n * 255);
};
const lum = (c) => {
  const [r, g, b] = c.map((n) => ((n /= 255) <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
};
const over = (f, a, u) => f.map((n, i) => n * a + u[i] * (1 - a));
const row = (what, r) => console.log(`  ${r < 4.5 ? 'FAIL' : 'ok  '} ${r.toFixed(2).padStart(5)}  ${what}`);
const WHITE = [255, 255, 255];

for (const [name, t] of Object.entries(themes)) {
  console.log(`\n${name}: --destructive ${t.destructive}  --destructive-foreground ${t['destructive-foreground']}  --status-error ${t['status-error']}`);
  const d = rgb(t, 'destructive');
  const e = rgb(t, 'status-error');
  for (const s of ['background', 'card', 'popover', 'muted', 'accent']) {
    row(`text-destructive on ${s}`, ratio(d, rgb(t, s)));
  }
  for (const s of ['background', 'card', 'popover']) {
    row(`text-status-error on ${s}`, ratio(e, rgb(t, s)));
  }
  row('text-status-error on status-error-bg', ratio(e, rgb(t, 'status-error-bg')));
  for (const s of ['background', 'card', 'popover']) {
    row(`text-destructive on bg-destructive/10 over ${s}`, ratio(d, over(d, 0.1, rgb(t, s))));
    row(`text-destructive on bg-destructive/20 over ${s}`, ratio(d, over(d, 0.2, rgb(t, s))));
  }
  const card = rgb(t, 'card');
  if (name === 'light') {
    row('button: white label on bg-destructive', ratio(WHITE, d));
    row('button: white label on hover:bg-destructive/90 (card)', ratio(WHITE, over(d, 0.9, card)));
  } else {
    row('button: white label on dark:bg-destructive/60 (card)', ratio(WHITE, over(d, 0.6, card)));
    row('badge:  white label on dark:bg-destructive/70 (card)', ratio(WHITE, over(d, 0.7, card)));
    row('badge:  white label on dark:bg-destructive/70 (muted)', ratio(WHITE, over(d, 0.7, rgb(t, 'muted'))));
  }
  const fg = rgb(t, 'destructive-foreground');
  row('destructive-foreground on bg-destructive', ratio(fg, d));
  row('destructive-foreground on hover:bg-destructive/90 (card)', ratio(fg, over(d, 0.9, card)));
}
