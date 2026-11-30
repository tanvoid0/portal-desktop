// QA-200: contrast of text-destructive / text-status-error against the page background, light and dark.
import { open } from './app.mjs';
const app = await open('system');
const { page } = app;
await page.locator('main').first().waitFor();
await page.waitForTimeout(3000);
const was = await page.evaluate(() => document.documentElement.classList.contains('dark'));
for (const dark of [false, true]) {
  console.log(dark ? 'dark' : 'light', JSON.stringify(await page.evaluate((d) => {
    document.documentElement.classList.toggle('dark', d);
    const probe = (cls) => {
      const el = document.createElement('p');
      el.className = cls; el.textContent = 'x';
      document.querySelector('main').appendChild(el);
      const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgb = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const fg = rgb(getComputedStyle(el).color);
      const bg = rgb(getComputedStyle(document.body).backgroundColor);
      el.remove();
      const L = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const [a, b] = [L(fg), L(bg)].sort((x, y) => y - x);
      return { fg, bg, ratio: +((a + 0.05) / (b + 0.05)).toFixed(2) };
    };
    return { destructive: probe('text-xs text-destructive'), statusError: probe('text-xs text-status-error'), muted: probe('text-xs text-muted-foreground') };
  }, dark)));
}
await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), was);
await app.done();
