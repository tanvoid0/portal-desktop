// QA-200 cross-check: contrast from the pixels of a kept screenshot (background = most common colour, text = most common colour far from it).
//   node .claude/qa/scripts/QA-200-live-pixels.mjs shots/a.png [x,y,w,h] ...
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage();
for (const arg of process.argv.slice(2)) {
  const [file, rect] = arg.split('@');
  const out = await page.evaluate(async ({ b64, rect }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const [x, y, w, h] = rect ? rect.split(',').map(Number) : [0, 0, img.width, img.height];
    const c = new OffscreenCanvas(w, h).getContext('2d'); c.drawImage(img, x, y, w, h, 0, 0, w, h);
    const d = c.getImageData(0, 0, w, h).data; const hist = new Map();
    for (let i = 0; i < d.length; i += 4) { const k = `${d[i]},${d[i + 1]},${d[i + 2]}`; hist.set(k, (hist.get(k) ?? 0) + 1); }
    const top = [...hist].sort((a, b) => b[1] - a[1]).map(([k]) => k.split(',').map(Number));
    const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a, b) => { const [p, q] = [lum(a), lum(b)].sort((m, n) => n - m); return +((p + 0.05) / (q + 0.05)).toFixed(2); };
    const bg = top[0];
    const fg = top.slice(1).find((c) => Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]) > 120);
    return { bg: bg.join(','), fg: fg?.join(','), ratio: fg ? ratio(fg, bg) : null };
  }, { b64: readFileSync(file).toString('base64'), rect });
  console.log(file.split(/[\/]/).pop(), rect ?? '', JSON.stringify(out));
}
await browser.close();
