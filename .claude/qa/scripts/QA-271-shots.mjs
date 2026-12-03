import { open } from './app.mjs';
const [route, name, text] = process.argv.slice(2);
const app = await open(route); const p = app.page;
await p.waitForTimeout(3500);
if (text) { await p.getByText(new RegExp(text)).first().scrollIntoViewIfNeeded(); await p.waitForTimeout(500); }
console.log(await app.shot(name));
await app.done();
