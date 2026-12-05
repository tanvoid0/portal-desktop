import { open } from './app.mjs';
const app = await open('');
console.log(JSON.stringify(await app.page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, url: location.pathname }))));
await app.done();
