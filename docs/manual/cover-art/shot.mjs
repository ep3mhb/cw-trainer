import { chromium } from '/root/cwt/docs/manual/node_modules/playwright/index.mjs';
const b = await chromium.launch({ executablePath: process.env.PW_EXECUTABLE });
const p = await b.newPage({ deviceScaleFactor: 2, viewport: { width: 1320, height: 1200 } });
await p.goto('file:///root/coverart/radio.html'); await p.evaluate(() => document.fonts.ready);
await (await p.$('#p')).screenshot({ path: '/root/coverart/radio.png' }); await b.close();
