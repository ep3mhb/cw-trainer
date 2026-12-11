// 0.16.0 manual figures from the local kit (app :4180, server :8090).
import { chromium } from 'playwright';
const SIG = 'http://127.0.0.1:8090', APP = 'http://127.0.0.1:4180/';
const OUT = '/tmp/man/shots';
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const want = (n) => !ONLY || ONLY.includes(n);
async function register(body) {
  const r = await fetch(`${SIG}/api/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`register ${r.status}: ${await r.text()}`);
  return r.json();
}
const stamp = Date.now().toString(36).slice(-4).toUpperCase();
const L = [...stamp].map((c) => String.fromCharCode(65 + (parseInt(c, 36) % 26))).join('').slice(0, 3);
const a = await register({ name: 'Anna Test', email: `anna-${stamp}@example.com`, password: 'a-good-long-password', callsign: `G4${L}` });
const b = await register({ name: 'Bo Student', email: `bo-${stamp}@example.com`, password: 'a-good-long-password' });
console.log('A', a.member.callsign, 'B', b.member.callsign);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-features=WebRtcHideLocalIpsWithMdns', '--force-webrtc-ip-handling-policy=default'] });
const DESK = { width: 1180, height: 1000 }, PHONE = { width: 390, height: 844 };
async function open(viewport, token, init = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, colorScheme: 'dark' });
  await context.addInitScript(([tok, ls]) => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); if (tok) localStorage.setItem('cw.session', tok); for (const [k, v] of Object.entries(ls)) localStorage.setItem(k, v); } }, [token, init]);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.goto(APP);
  await page.waitForTimeout(1200);
  const start = page.locator('.landing-key'); if (await start.count()) { await start.click(); await page.waitForTimeout(1200); }
  const en = page.locator('button:has-text("Enable sound")'); if (await en.count() && await en.isVisible()) { await en.click(); await page.waitForTimeout(300); }
  return page;
}
const shot = (p, n, o = {}) => p.screenshot({ path: `${OUT}/${n}.png`, ...o });
const part = (p, sel, n) => p.locator(sel).first().screenshot({ path: `${OUT}/${n}.png` });
async function clipUnion(p, sels, n, pad = 6) {
  const boxes = []; for (const s of sels) { const bb = await p.locator(s).first().boundingBox(); if (bb) boxes.push(bb); }
  const x = Math.min(...boxes.map((q) => q.x)) - pad, y = Math.min(...boxes.map((q) => q.y)) - pad;
  const r = Math.max(...boxes.map((q) => q.x + q.width)) + pad, btm = Math.max(...boxes.map((q) => q.y + q.height)) + pad;
  await p.screenshot({ path: `${OUT}/${n}.png`, fullPage: true, clip: { x, y: y + await p.evaluate(() => scrollY), width: r - x, height: btm - y } });
}
const tab = async (p, name) => { await p.locator(`nav.tabs button:text-is("${name}")`).first().click(); await p.waitForTimeout(700); };
async function airOn(p) {
  await tab(p, 'Settings'); await tab(p, 'On air'); await p.waitForTimeout(800);
  const pw = p.locator('.rf .left .hk, .rf .sock .k.pw:not(.lampk)').first(); await pw.click();
  await p.locator('.rf').first().waitFor(); await p.waitForTimeout(2500);
}
const POWER = (p) => p.locator('.rf .left .hk, .rf .sock .k.pw:not(.lampk)').first();
const NEXT = (p) => p.locator('.rf .hk:has-text("Next ▸"), .rf .k:has-text("Next ▸")').first();
const BELOW = (p, t) => p.locator(`.rf button:has-text("${t}")`).first();

// 1. Radio off, then the busy band on the desk radio, the scope, the controls, the field radio.
const A = await open(DESK, a.token, { 'cw.radioSkin': 'desk', 'cw.radioSwitches': '{}', 'cw.bandPreset': 'contest' });
await tab(A, 'On air'); await A.waitForTimeout(1500);
await A.locator('.rf-wrap').scrollIntoViewIfNeeded();
if (want('radio-off')) await part(A, '.rf-wrap', 'radio-off');
await POWER(A).click(); await A.waitForTimeout(9000);
if (want('radio-desk')) await part(A, '.rf-wrap', 'radio-desk');
if (want('lcd')) await part(A, '.rf .bezel', 'lcd');
if (want('controls')) await clipUnion(A, ['.rf .right'], 'controls');
// field radio, on the busy band
await A.evaluate(() => localStorage.setItem('cw.radioSkin', 'field'));
await airOn(A); await A.waitForTimeout(7000);
await A.locator('.rf-wrap').scrollIntoViewIfNeeded();
if (want('radio-field')) await part(A, '.rf-wrap', 'radio-field');
// Settings: Radio interface + weather
await A.evaluate(() => { localStorage.setItem('cw.radioSkin', 'desk'); localStorage.setItem('cw.bandPreset', 'typical'); });
await tab(A, 'Settings'); await A.waitForTimeout(800);
if (want('settings')) await clipUnion(A, ['section:has(h2:text-is("Audio"))', 'section:has(h2:text-is("Radio interface"))', 'section:has(h2:text-is("Weather broadcast"))'], 'settings', 2);
if (want('settings-radio')) await part(A, 'section:has(h2:text-is("Radio interface"))', 'settings-radio');

// 2. A contact: A calls CQ on the desk radio, B (phone, handheld) finds A with Next and answers.
await airOn(A);
const B = await open(PHONE, b.token, { 'cw.radioSkin': 'desk', 'cw.radioSwitches': '{}', 'cw.bandPreset': 'typical' });
await tab(B, 'On air'); await B.waitForTimeout(1000);
await POWER(B).click(); await B.waitForTimeout(2500);
await BELOW(A, 'Find a clear spot').click(); await A.waitForTimeout(600);
await BELOW(A, 'Call CQ here').click(); await A.waitForTimeout(800);
const key = async (p, seq, reps) => { for (let i = 0; i < reps; i++) { for (const k of seq) { await p.keyboard.down(k); await p.waitForTimeout(40); await p.keyboard.up(k); await p.waitForTimeout(150); } await p.waitForTimeout(350); } };
await A.locator('.paddle-pad').focus();
await key(A, [']', '[', ']', '['], 2);
await NEXT(B).click(); await B.waitForTimeout(500);
let found = await B.locator(`.station-row:has-text("${a.member.callsign}")`).count();
if (!found) { await B.locator('.rf .hk:has-text("◂ Next")').first().click(); await B.waitForTimeout(500); }
await B.locator(`.station-row:has-text("${a.member.callsign}")`).waitFor({ timeout: 8000 });
const tune = B.locator('.station-row button:has-text("Tune to")'); if (await tune.count()) { await tune.first().click(); await B.waitForTimeout(800); }
await A.locator('.paddle-pad').focus(); await key(A, [']', '[', ']', '['], 2);
await B.waitForTimeout(1500);
if (want('radio-handheld')) { await B.locator('.rf-wrap').scrollIntoViewIfNeeded(); await part(B, '.rf-wrap', 'radio-handheld'); }
if (want('air-phone-heard')) { await B.evaluate(() => window.scrollTo(0, 0)); await clipUnion(B, ['.rf-wrap', 'section:has(h2:text-is("Heard"))'], 'air-phone-heard', 4); }
await B.locator('.station-row button:has-text("Answer")').click();
await A.waitForTimeout(6000);
await A.locator('.paddle-pad').focus();
await key(A, ['[', ']', '[', '['], 6);
await A.waitForTimeout(80);
await A.locator('.rf-wrap').scrollIntoViewIfNeeded();
if (want('air-contact')) await part(A, '.rf-wrap', 'air-contact');
if (want('heard')) await part(A, 'section:has(h2:text-is("Heard"))', 'heard');
if (want('your-key')) await part(A, 'section:has(h2:text-is("Your key"))', 'your-key');
if (want('touch-pad')) await part(B, '.paddle-pad', 'touch-pad').catch(() => console.log('no touch pad'));
await B.waitForTimeout(2800);
await B.locator('.paddle-pad').focus();
await key(B, ['[', '['], 3);
await A.waitForTimeout(100);
if (want('pad-their-over')) await part(A, '.paddle-pad', 'pad-their-over');
await A.waitForTimeout(3000);
await A.locator('.station-row button:has-text("End contact")').first().click();
await A.waitForTimeout(1500);
if (want('log')) await part(A, 'section:has(h2:text-is("Your log"))', 'log');
await B.context().close();

// 3. RTTY on the desk radio, tuned to A0WX.
await A.locator('.rf .soft b:has-text("RTTY")').first().click(); await A.waitForTimeout(800);
await A.locator('.band-mark[aria-label^="A0WX"]').first().click({ force: true }).catch(() => console.log('no A0WX mark'));
await A.waitForTimeout(20000);
await A.locator('.rf-wrap').scrollIntoViewIfNeeded();
if (want('rtty-on-air')) await part(A, '.rf-wrap', 'rtty-on-air');
if (want('rtty-lcd')) await part(A, '.rf .bezel', 'rtty-lcd');
if (want('rtty-panel')) await part(A, 'section:has(h2:text-is("RTTY"))', 'rtty-panel').catch(() => console.log('no RTTY panel'));
console.log('decode', await A.evaluate(() => document.querySelector('[data-r="dec"]')?.textContent));
await browser.close();
