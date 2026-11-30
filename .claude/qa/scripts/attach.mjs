// QA helper: attach to the app WITHOUT navigating. import { attach } from './attach.mjs'.
import Module from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const o = Module.prototype._compile;
Module.prototype._compile = function (c, f) {
  if (f.endsWith('coreBundle.js'))
    c = c.replace('assert(targetInfo.browserContextId, "targetInfo: " + JSON.stringify(targetInfo, null, 2));', '');
  return o.call(this, c, f);
};
const { chromium } = await import('@playwright/test');

export async function attach() {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.CDP_PORT ?? '9222'}`, { timeout: 3000 });
  const page = browser.contexts()[0].pages()[0];
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  const shots = fileURLToPath(new URL('../shots/', import.meta.url));
  return {
    page,
    errors,
    text: async () => (await page.locator('body').innerText()).split(String.fromCharCode(10)).filter(Boolean).join(' | '),
    async shot(name) {
      let path = `${shots}${name}.png`;
      for (let i = 2; existsSync(path); i++) path = `${shots}${name}-${i}.png`;
      await page.screenshot({ path });
      return path;
    },
    async done() {
      console.log(errors.length ? `console errors:\n- ${errors.join('\n- ')}` : 'console errors: none');
      await browser.close();
    },
  };
}
