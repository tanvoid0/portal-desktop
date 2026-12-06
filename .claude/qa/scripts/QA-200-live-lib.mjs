// QA-200 live helpers: connect to instance 2 (CDP 9223) and measure real contrast of what is on screen.
process.env.CDP_PORT = '9223';
process.env.CDP_TIMEOUT = '30000';
const { open } = await import('./app.mjs');
export const SHOTS = new URL('../shots/', import.meta.url);

export async function connect() {
  const browserApp = await attach();
  return browserApp;
}
async function attach() {
  // app.mjs open() navigates; route '' keeps it on home. Later navigation is client-side via go().
  return open('', {});
}

export async function setTheme(page, dark) {
  await page.evaluate((d) => {
    const h = document.documentElement;
    h.classList.remove('light', 'dark');
    h.classList.add(d ? 'dark' : 'light');
  }, dark);
  await page.waitForTimeout(450); // colour transitions
}

export async function go(page, route) {
  await page.goto(new URL(route, page.url()).href);
  await page.waitForLoadState('load');
  await page.waitForTimeout(1500);
  const notNow = page.getByRole('button', { name: 'Not now' });
  if (await notNow.isVisible().catch(() => false)) await notNow.click();
}

// Runs in the page: effective colours of one element, compositing every ancestor background on a canvas.
function measureEl(el) {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const px = () => [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3);
  const paint = (c) => { cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); };
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const chain = [];
  let opacity = 1, image = false;
  for (let n = el; n; n = n.parentElement) {
    const s = getComputedStyle(n);
    chain.unshift(s.backgroundColor);
    opacity *= Number(s.opacity);
    if (s.backgroundImage !== 'none') image = true;
  }
  paint('#fff');
  chain.forEach(paint);
  const bg = px();
  const style = getComputedStyle(el);
  const svg = el instanceof SVGElement;
  paint(style.color);
  const fg = px();
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  const r = el.getBoundingClientRect();
  return {
    ratio: +((a + 0.05) / (b + 0.05)).toFixed(2), fg: fg.join(','), bg: bg.join(','),
    opacity: +opacity.toFixed(2), image, svg,
    text: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 60),
    size: style.fontSize, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
  };
}

export const measure = (locator) => locator.evaluate(measureEl);

// Every visible element that directly holds text and is red text, or sits on a red (solid or tinted) surface.
export async function scan(page) {
  return page.evaluate((src) => {
    const measureEl = (0, eval)('(' + src + ')');
    const probe = (v) => { const e = document.createElement('i'); e.style.color = `hsl(var(${v}))`; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; };
    const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
    const reds = ['--destructive', '--status-error'].map((v) => rgba(probe(v)));
    const isRed = (c) => { const p = rgba(c); return p[3] > 8 && reds.some((q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) < (p[3] < 255 ? 40 : 9)); };
    const out = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (!r.width || !r.height || s.visibility === 'hidden' || r.bottom < 0 || r.top > innerHeight) continue;
      const redText = isRed(s.color);
      let redBg = false;
      for (let n = el; n; n = n.parentElement) {
        const c = getComputedStyle(n).backgroundColor;
        const a = rgba(c)[3];
        if (isRed(c)) redBg = true;
        if (a > 250) break;
      }
      if (!redText && !redBg) continue;
      out.push({ kind: redBg ? (redText ? 'redText-on-redBg' : 'label-on-redBg') : 'redText', ...measureEl(el) });
    }
    return out;
  }, measureEl.toString());
}

export function report(tag, rows) {
  for (const r of rows) console.log(`${tag} ${r.ratio >= 4.5 ? 'ok  ' : 'FAIL'} ${r.ratio} ${r.kind ?? ''} fg(${r.fg}) bg(${r.bg})${r.opacity < 1 ? ' opacity=' + r.opacity : ''}${r.image ? ' bg-image' : ''} ${r.size} "${r.text}"`);
}

export async function shot(page, name, locator) {
  const { fileURLToPath } = await import('node:url');
  const { existsSync } = await import('node:fs');
  let path = fileURLToPath(new URL(`${name}.png`, SHOTS));
  for (let i = 2; existsSync(path); i++) path = fileURLToPath(new URL(`${name}-${i}.png`, SHOTS));
  await (locator ?? page).screenshot({ path });
  console.log('shot', path);
  return path;
}
