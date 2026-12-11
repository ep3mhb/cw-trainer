/**
 * Settings > Radio interface previews, taken from the real app (r37, Mohammad: "make the thumbnails
 * identical with final radio designs"). Each radio is switched on, tuned to A0WX so the meter and the
 * waterfall show a signal, and photographed without the page behind it (transparent PNG); Settings
 * stands it on the chosen background. Then run inline-images.py, which also records the hash of the
 * radio's code that the previews were taken from (tests/radio-skins.test.ts fails when they differ).
 *
 * Needs the app running with a signed-in member saved as Playwright storage state:
 *   APP_URL=http://127.0.0.1:4180/ STATE=/path/state.json node tools/radio-faceplates/make-previews.mjs
 * Run from app/. Writes public/radio/preview-{desk,field,handheld}.png.
 */
import { chromium } from 'playwright';

const url = process.env.APP_URL ?? 'http://127.0.0.1:4180/';
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--mute-audio'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1500 }, deviceScaleFactor: 1, storageState: process.env.STATE });
const p = await ctx.newPage();
await p.goto(url); await p.waitForTimeout(1200);
const landing = p.locator('.landing-key'); if (await landing.count()) { await landing.click(); await p.waitForTimeout(1200); }
const POWER = { desk: '.rf .left .hk', field: '.rf .sock .k.pw:not(.lampk)', handheld: '.rf .left .hk' };
const NEXT = { desk: '.rf .right .hk:has-text("Next ▸")', field: '.rf .steps .k:has-text("Next ▸")', handheld: '.rf .right .hk:has-text("Next ▸")' };
const WIDTH = { desk: 1120, field: 1120, handheld: 372 };
for (const skin of ['desk', 'field', 'handheld']) {
  await p.evaluate((s) => {
    localStorage.setItem('cw.radioSkin', s);
    localStorage.setItem('cw.radioSwitches', '{}');
    localStorage.setItem('cw.bandPreset', 'quiet');
  }, skin);
  await p.locator('button:text-is("Settings")').first().click(); await p.waitForTimeout(300);
  await p.locator('button:text-is("On air")').first().click(); await p.waitForTimeout(1500);
  await p.locator(POWER[skin]).first().click(); await p.waitForTimeout(1500);
  for (let i = 0; i < 2; i += 1) { await p.locator(NEXT[skin]).first().click(); await p.waitForTimeout(400); }
  await p.waitForTimeout(6000);
  const style = await p.addStyleTag({ content: `html,body,main,.panel,.rf-stage,section,#app,.app,.view{background:transparent!important;box-shadow:none!important;border-color:transparent!important;outline:none!important}.rf-stage{padding:0!important}.rf-wrap{width:${String(WIDTH[skin])}px!important}` });
  await p.waitForTimeout(800);
  const radio = p.locator('.rf-wrap'); await radio.scrollIntoViewIfNeeded(); await p.waitForTimeout(400);
  await radio.screenshot({ path: `public/radio/preview-${skin}.png`, omitBackground: true });
  await style.evaluate((e) => { e.remove(); });
  console.log('preview', skin);
}
await browser.close();
