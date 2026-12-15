// QA-207 verify: an Expo + TypeScript project offers Typecheck / Lint / Build (and CI when a test script exists).
//   node .claude/qa/scripts/QA-207-verify.mjs <projectId> [name-suffix]
// Runs nothing; only reads the Actions catalog.
import { open } from './app.mjs';
const [id, tag = 'expo'] = process.argv.slice(2);
const app = await open(`projects/${id}?tab=actions`);
const { page } = app;
await page.getByText('Install Dependencies').first().waitFor({ timeout: 60000 });
await page.getByText('Typecheck').first().waitFor({ timeout: 30000 }).catch(() => console.log('NO Typecheck action after 30s'));
await page.waitForTimeout(1500);
const txt = await page.locator('main').innerText();
console.log(txt.split('\n').map((s) => s.trim()).filter(Boolean).join(' | ').slice(0, 1800));
await page.setViewportSize({ width: 1280, height: 1100 });
await page.waitForTimeout(500);
console.log(await app.shot(`QA-207-after-${tag}-actions`));
await page.setViewportSize({ width: 1280, height: 800 });
await app.done();
