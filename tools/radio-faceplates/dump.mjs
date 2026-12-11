import { chromium } from '/root/cwt/node_modules/playwright/index.mjs';
import fs from 'node:fs';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome' });
const out={};
async function grab(url, sel, vw, vh){const p=await b.newPage({viewport:{width:vw,height:vh}});await p.goto(url);await p.waitForTimeout(700);
 const r=await p.evaluate((sel)=>{const e=document.querySelector(sel);const st=[...document.querySelectorAll('style')].map(s=>s.textContent).join('\n');return {html:e.outerHTML,css:st}},sel);await p.close();return r}
out.desk=await grab('file:///root/fp/radio.html?flat&noknob&v=front3','.box',1400,600);
out.field=await grab('file:///root/fp/mockc.html?d=c&flat&noknob','.radio',1400,700);
out.walkie=await grab('file:///root/fp/walkie.html','.w',400,700);
fs.writeFileSync('dump.json',JSON.stringify(out));
for(const k in out) console.log(k,out[k].html.length,out[k].css.length);
await b.close();
