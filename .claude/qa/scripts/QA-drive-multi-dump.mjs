// Dump every QA drive row on the fixed build: text lines and buttons (with tooltips). Read only.
import { multiBridge } from './QA-drive-multi-bridge.mjs';
import { NAMES } from './QA-drive-multi.mjs';
const b = await multiBridge();
await b.load();
for (const name of NAMES.filter((n) => !n.includes('/'))) {
  const r = await b.rowInfo(name);
  console.log('\n## ' + name);
  r.text.forEach((l) => console.log('   ', l));
  r.buttons.forEach((x) => console.log('    [btn]', x.text, x.disabled ? '(disabled)' : '', '\n        title:', x.title));
}
console.log('\nheader/summary:', (await b.page.locator('main').innerText()).split('\n').filter((l) => /selected|can be copied|Checking/.test(l)).join(' | '));
console.log(await b.app.shot('QA-drive-dump-scratch'));
await b.finish();
