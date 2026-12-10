// QA-339 live: Settings > Learning > Learned / Activity reach every stored row, counts match, one fixture item is forgotten.
//   CDP_PORT=9223 node <this file>
// Forgets only a pattern whose text holds "qa337-typed-after" (made by the QA-337 script). Never forgets anything else.
import { open, rpc } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/term-helpers.mjs';

const patterns = await rpc('get_all_patterns', {});
const events = await rpc('get_recent_events', { limit: null });
console.log('rpc: patterns', patterns.length, 'events', Array.isArray(events) ? events.length : typeof events);

const app = await open('settings/learning');
const { page } = app;
await page.waitForTimeout(4000);
const body = async () => (await page.locator('main').innerText()).replace(/\n+/g, ' | ');
const tabLabel = async (name) => (await page.getByRole('tab', { name: new RegExp('^' + name) }).first().innerText().catch(() => '(missing)')).replace(/\s+/g, ' ');
console.log('tab labels:', await tabLabel('Learned'), '/', await tabLabel('Activity'));
const stored = (await body()).match(/[^|]*(Stored|stored)[^|]*\|[^|]*\|[^|]*\|[^|]*/)?.[0];
console.log('stored data text:', stored?.slice(0, 300));
console.log('shot', await app.shot('QA-339-after-learned-list-all-rows'));

const cardCount = () => page.locator('[role=tabpanel][data-state=active] button[aria-label^="Forget this"]').count();
const showing = async () => (await page.locator('[role=tabpanel][data-state=active]').innerText()).match(/Showing \d+ of \d+/)?.[0] ?? '(no Showing line)';
console.log('Learned: rows drawn', await cardCount(), '|', await showing());
// Show more until everything is drawn
for (let i = 0; i < 40; i++) {
  const more = page.locator('[role=tabpanel][data-state=active]').getByRole('button', { name: /^Show \d+ more$/ });
  if (!(await more.count())) break;
  await more.click();
  await page.waitForTimeout(250);
}
console.log('Learned after Show more until gone: rows drawn', await cardCount(), '|', await showing(), '| expected', patterns.length);
console.log('shot', await app.shot('QA-339-after-learned-list-fully-expanded'));

// search finds items past the first page: the oldest item by id
const oldest = [...patterns].sort((a, b) => a.id - b.id)[0];
const oldestData = typeof oldest.pattern_data === 'string' ? oldest.pattern_data : JSON.stringify(oldest.pattern_data);
console.log('oldest stored item id', oldest.id, 'data', oldestData.slice(0, 120));
const search = page.getByLabel('Search learned patterns');
for (const term of ['exit', 'qa336', 'qa337']) {
  await search.fill(term);
  await page.waitForTimeout(600);
  const expected = patterns.filter((p) => JSON.stringify(p).toLowerCase().includes(term)).length;
  console.log(`search "${term}": rows drawn (page 1)`, await cardCount(), '|', await showing(), '| rpc rows holding it (raw match, may differ from what the search covers):', expected);
}
// forget one fixture
await search.fill('qa337-typed-after');
await page.waitForTimeout(600);
const forgetButtons = page.locator('[role=tabpanel][data-state=active] button[aria-label^="Forget this"]');
const n = await forgetButtons.count();
console.log('rows for qa337-typed-after:', n);
if (n === 1) {
  console.log('forget aria-label:', await forgetButtons.first().getAttribute('aria-label'));
  await forgetButtons.first().click();
  await page.waitForTimeout(1500);
  const toastText = await page.locator('[role=status], [data-sonner-toast], [class*=toast]').allInnerTexts().catch(() => []);
  console.log('toast text:', JSON.stringify(toastText.map((t) => t.replace(/\s+/g, ' ')).filter(Boolean).slice(0, 3)));
  console.log('rows for it after forgetting:', await forgetButtons.count());
  console.log('shot', await app.shot('QA-339-after-forget-one-fixture'));
}
await search.fill('');
await page.waitForTimeout(800);
const after = await rpc('get_all_patterns', {});
console.log('rpc patterns after forgetting one:', after.length, '(was', patterns.length + ') ; still holds qa337-typed-after:', after.some((p) => JSON.stringify(p).includes('qa337-typed-after')));
console.log('tab labels now:', await tabLabel('Learned'), '/', await tabLabel('Activity'));

// Activity tab
await page.getByRole('tab', { name: /^Activity/ }).click();
await page.waitForTimeout(800);
const evNow = await rpc('get_recent_events', { limit: null });
for (let i = 0; i < 80; i++) {
  const more = page.locator('[role=tabpanel][data-state=active]').getByRole('button', { name: /^Show \d+ more$/ });
  if (!(await more.count())) break;
  await more.click();
  await page.waitForTimeout(150);
}
console.log('Activity', await showing(), '| rpc events', Array.isArray(evNow) ? evNow.length : typeof evNow);
console.log('shot', await app.shot('QA-339-after-activity-list-all-rows'));
await app.done();
