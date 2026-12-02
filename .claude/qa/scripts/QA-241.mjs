// QA-241 (verify round): value editors (Mongo document, Redis string, New key, Query SQL) keep a bounded height
// and Save / Delete stay reachable. PASS/FAIL per measurement.
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-241.mjs [mongo|redis|query|dark]   (no arg = everything)
// Needs: dev instance 2, local mongod (fixture lives in portal_qa_scratch only), QA Redis container (db0 qa:string:*).
import { open } from './app.mjs';
import { ensureFixture, rpc, SRC, DB } from './mongo-fixture.mjs';
import { pass, qaRedisSource } from './dbx-verify.mjs';

const which = process.argv[2] ?? 'all';
const run = (n) => which === 'all' || which.split(',').includes(n);
const MIN = 190, MAX = 645; // clamp(12rem, 100vh-24rem, 40rem) = 192..640 px

async function seedDoc(collection, doc) {
  const p = await rpc('db_mongo_find', { sourceId: SRC, database: DB, collection, filter: '', limit: 1, skip: 0 });
  if (p.total === 0) await rpc('db_mongo_insert', { sourceId: SRC, database: DB, collection, doc: JSON.stringify(doc) });
}

const app = await open('database');
const { page } = app;
const aside = page.locator('aside');
const results = [];
const tag = (v) => `${v.width}x${v.height}`;

/** textarea + Save + Delete geometry in the current viewport. */
async function geometry(scope, saveName = 'Save') {
  return page.evaluate(([sel, saveName]) => {
    const root = document.querySelector(sel);
    const ta = root.querySelector('textarea');
    const btn = (n) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === n);
    const r = (el) => el && el.getBoundingClientRect();
    const t = r(ta), s = r(btn(saveName)), d = r(btn('Delete'));
    return {
      vh: innerHeight, vw: innerWidth,
      taH: Math.round(t.height), taTop: Math.round(t.top), taW: Math.round(t.width),
      saveTop: s && Math.round(s.top), saveBottom: s && Math.round(s.bottom),
      delTop: d && Math.round(d.top),
      inner: ta.scrollHeight > ta.clientHeight + 2, // scrolls inside itself
      pageOverflowX: document.documentElement.scrollWidth > innerWidth + 1,
    };
  }, [scope, saveName]);
}

async function check(label, g, { needSave = true } = {}) {
  const okH = g.taH >= MIN && g.taH <= MAX;
  // reachable: Save is either on screen, or at most one screen below (one wheel scroll away) - never "thousands of px"
  const dist = g.saveTop == null ? Infinity : Math.max(0, g.saveBottom - g.vh);
  const okS = !needSave || (g.saveTop != null && dist <= g.vh);
  results.push(pass(okH && okS, label, `textarea ${g.taH}px (w ${g.taW}), Save top=${g.saveTop} (${dist}px below the fold of ${g.vh}), scrolls inside=${g.inner}`));
}

if (run('mongo')) {
  await ensureFixture();
  await seedDoc('qa_lines', { _id: 'lines', ...Object.fromEntries(Array.from({ length: 148 }, (_, i) => [`field${i}`, i])) });
  await seedDoc('qa_457k', { _id: 'huge', text: 'y'.repeat(300000), list: Array.from({ length: 3000 }, (_, i) => ({ i, s: `item ${i}` })) });
  await page.reload(); await page.waitForSelector('aside'); await page.waitForTimeout(2500);
  await aside.getByRole('button', { name: DB, exact: true }).first().click();
  await page.waitForTimeout(500);
  const data = page.getByRole('tabpanel', { name: 'Data' });
  const viewports = [{ width: 1280, height: 800 }, { width: 800, height: 700 }, { width: 1024, height: 600 }, { width: 1100, height: 500 }, { width: 3000, height: 1200 }];
  for (const coll of ['qa_lines', 'qa_big', 'qa_457k']) {
    await aside.getByRole('button', { name: coll, exact: true }).first().click();
    await page.waitForTimeout(500);
    await data.locator('button.font-mono').first().click();
    await page.waitForTimeout(700);
    for (const v of viewports) {
      await page.setViewportSize(v); await page.waitForTimeout(350);
      const g = await geometry('[role=tabpanel][data-state=active]');
      await check(`Mongo ${coll} @ ${tag(v)}`, g);
      if (g.pageOverflowX) results.push(pass(false, `Mongo ${coll} @ ${tag(v)} horizontal page overflow`));
      if (coll === 'qa_457k' && (v.width === 1280 || v.width === 1024)) console.log('   shot', await app.shot(`QA-241-after-mongo-457kb-document-${tag(v)}`));
      if (coll === 'qa_lines' && v.width === 800) console.log('   shot', await app.shot(`QA-241-after-mongo-151-line-document-${tag(v)}`));
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    // keyboard: Tab from the textarea reaches Save without 100s of presses
    await data.locator('textarea').focus();
    let n = 0;
    for (; n < 8; n++) { await page.keyboard.press('Tab'); if (await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Save')) break; }
    results.push(pass(n < 4, `Mongo ${coll}: Tab from the editor reaches Save in ${n + 1} press(es)`));
  }
}

if (run('dark')) {
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page.setViewportSize({ width: 1024, height: 600 }); await page.waitForTimeout(400);
  const g = await geometry('[role=tabpanel][data-state=active]');
  await check('Mongo (dark) current document @ 1024x600', g);
  console.log('   shot', await app.shot('QA-241-after-mongo-457kb-document-dark-1024x600'));
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  await page.setViewportSize({ width: 1280, height: 800 });
}

if (run('redis')) {
  const rsrc = await qaRedisSource();
  await rpc('db_set_editable', { sourceId: rsrc, editable: true });
  await page.reload(); await page.waitForSelector('aside'); await page.waitForTimeout(2500);
  const node = page.locator('aside > div').filter({ hasText: 'portal-qa-redis' }).first();
  const dbBtn = node.getByRole('button', { name: /^db0\b/ });
  await dbBtn.scrollIntoViewIfNeeded(); await dbBtn.click(); await page.waitForTimeout(1200);
  const pat = page.getByPlaceholder(/^Pattern/);
  await pat.fill('qa:string:*'); await pat.press('Enter'); await page.waitForTimeout(1000);
  const pick = async (k) => { await page.locator('section button.font-mono', { has: page.locator('span', { hasText: new RegExp(`^${k}$`) }) }).first().click(); await page.waitForTimeout(1200); };
  for (const v of [{ width: 1280, height: 800 }, { width: 800, height: 700 }, { width: 1024, height: 600 }, { width: 1100, height: 500 }, { width: 3000, height: 1200 }]) {
    await page.setViewportSize(v); await page.waitForTimeout(300);
    await pick('qa:string:big');
    await check(`Redis qa:string:big (300 KB) @ ${tag(v)}`, await geometry('section'));
    if (v.width === 1280 || v.width === 1024) console.log('   shot', await app.shot(`QA-241-after-redis-300kb-string-${tag(v)}`));
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  // huge: editor refused, Delete offered
  await pick('qa:string:huge');
  const huge = await page.evaluate(() => {
    const root = document.querySelector('section');
    const ta = root.querySelector('textarea');
    const names = [...root.querySelectorAll('button')].map((b) => b.textContent.trim());
    return { taH: Math.round(ta.getBoundingClientRect().height), readonly: ta.readOnly, save: names.includes('Save'), del: names.includes('Delete'), text: root.innerText.replace(/\n+/g, ' | ').slice(0, 220) };
  });
  results.push(pass(huge.taH >= MIN && huge.taH <= MAX && huge.readonly && !huge.save && huge.del, 'Redis qa:string:huge (1.2 MB): bounded, read-only, no Save, Delete offered', JSON.stringify(huge)));
  console.log('   shot', await app.shot('QA-241-after-redis-1mb-string-refused-delete-offered'));
  // New key with a very long paste
  await page.getByRole('button', { name: 'New key' }).click();
  await page.getByPlaceholder('Value').fill('z'.repeat(400000));
  await page.waitForTimeout(500);
  const nk = await page.evaluate(() => { const ta = document.querySelector('section textarea[placeholder=Value]'); const c = [...document.querySelectorAll('section button')].find((b) => b.textContent.trim() === 'Create'); return { taH: Math.round(ta.getBoundingClientRect().height), createTop: Math.round(c.getBoundingClientRect().top), vh: innerHeight }; });
  results.push(pass(nk.taH >= MIN && nk.taH <= MAX && nk.createTop < nk.vh, 'Redis New key textarea with a 400 KB paste', JSON.stringify(nk)));
  console.log('   shot', await app.shot('QA-241-after-redis-new-key-400kb-paste'));
}

if (run('query')) {
  await page.getByRole('tab', { name: 'Query' }).first().click();
  const sql = page.getByPlaceholder('SELECT * FROM ...');
  // paste via the DOM (Playwright's fill() of ~47 KB into a field-sizing textarea can take > 30 s on its own)
  const t0 = Date.now();
  await sql.evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.getBoundingClientRect(); }, 'SELECT ' + Array.from({ length: 4000 }, (_, i) => `'col${i}'`).join(',\n ') + ';');
  console.log(`   (47 KB paste + layout took ${Date.now() - t0} ms)`);
  await page.waitForTimeout(500);
  const q = await page.evaluate(() => { const ta = document.querySelector('textarea[placeholder="SELECT * FROM ..."]'); const run = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Run'); return { taH: Math.round(ta.getBoundingClientRect().height), vh: innerHeight, runTop: Math.round(run.getBoundingClientRect().top), inner: ta.scrollHeight > ta.clientHeight + 2 }; });
  results.push(pass(q.taH <= q.vh * 0.5 + 5 && q.runTop < q.vh, 'Query tab SQL textarea with a 4,000-line paste stays <= 50vh, Run on screen', JSON.stringify(q)));
  console.log('   shot', await app.shot('QA-241-after-query-tab-sql-4000-line-paste'));
  await sql.evaluate((el) => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.getByRole('tab', { name: 'Data' }).click();
}

console.log(results.every(Boolean) ? 'ALL PASS' : `FAILURES: ${results.filter((x) => !x).length}`);
await app.done();
