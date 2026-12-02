// UI helpers for the Redis QA scripts: open the Database page on the CDP instance and drive the sidebar / Redis pane.
//   import { openDb, selectDb, shotOf } from './redis-ui.mjs';
// Needs the dev instance on CDP_PORT (default 9222; instance 2 = 9223) and the QA Redis container (see redis-fixture.mjs).
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open } from './app.mjs';

const SHOTS = fileURLToPath(new URL('../shots/', import.meta.url));

export async function openDb(opts) {
  const app = await open('database', opts);
  await app.page.waitForSelector('aside', { timeout: 15000 });
  await app.page.waitForTimeout(1500);
  return app;
}

/** Screenshot an element (or the page) into shots/ without ever overwriting: name, name-2, name-3 ... */
export async function shotOf(target, name) {
  mkdirSync(SHOTS, { recursive: true });
  let path = `${SHOTS}${name}.png`;
  for (let i = 2; existsSync(path); i++) path = `${SHOTS}${name}-${i}.png`;
  await target.screenshot({ path });
  return path;
}

/** The sidebar block (a `.space-y-1` div inside aside) of the source whose label contains `label`. */
export function sourceNode(page, label) {
  return page.locator('aside > div').filter({ hasText: label }).first();
}

/** Click `dbN` under the Redis source whose label contains `label`; returns once the pane has started loading. */
export async function selectDb(page, label, db) {
  const node = sourceNode(page, label);
  const btn = node.getByRole('button', { name: new RegExp(`^db${db}\\b`) });
  await btn.scrollIntoViewIfNeeded();
  await btn.click();
  await page.waitForTimeout(800);
}

/** Toggle the per-source edit switch for the source whose label contains `label`. */
export async function setEditing(page, label, on) {
  const sw = sourceNode(page, label).getByRole('switch');
  if (((await sw.getAttribute('aria-checked')) === 'true') !== on) await sw.click();
  await page.waitForTimeout(500);
}

/** The key buttons currently listed in the Redis pane. */
export function keyButtons(page) {
  return page.locator('section .max-h-\\[calc\\(100vh-18rem\\)\\] button');
}
