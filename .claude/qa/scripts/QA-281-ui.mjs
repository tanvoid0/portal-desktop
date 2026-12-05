// QA-281/268: open the QA pg ssl-on source in the Database explorer and screenshot the TLS error text.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-281-ui.mjs
import { open } from './app.mjs';
const app = await open('database');
const { page } = app;
await page.waitForTimeout(2500);
const src = page.getByText('QA pg ssl on', { exact: false }).first();
console.log('source visible:', await src.isVisible().catch(() => false));
await src.click().catch((e) => console.log('click failed', e.message.split('\n')[0]));
await page.waitForTimeout(4000);
const body = await page.locator('body').innerText();
const m = body.match(/Could not connect[^\n]*/);
console.log('message:', m ? JSON.stringify(m[0]) : 'not found');
console.log('double space in message:', m ? /  /.test(m[0]) : 'n/a');
console.log('shot', await app.shot('QA-281-after-tls-error-single-spaces'));
await app.done();
