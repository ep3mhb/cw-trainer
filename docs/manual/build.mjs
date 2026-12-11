// Builds the CW Trainer user manual (English and Persian) as PDF.
//
//   node build.mjs en fa
//
// Content lives in content-<lang>.mjs; screenshots in shots/. The page is
// rendered by Chromium, then read back once to learn which page each heading
// landed on, then rendered again with those numbers in the contents list.

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
// Fonts come from npm (@fontsource/inter, @fontsource/vazirmatn,
// @fontsource/jetbrains-mono), installed in this folder — see README.md.
const FONTS = path.join(HERE, 'node_modules/@fontsource');
const OUT = path.join(HERE, 'out');
fs.mkdirSync(OUT, { recursive: true });

const b64 = (p) => fs.readFileSync(p).toString('base64');
const font = (family, file, weight) =>
  `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;src:url(data:font/woff2;base64,${b64(file)}) format('woff2');}`;
const BRAND_LOGO = 'data:image/svg+xml;base64,' + fs.readFileSync(new URL('../../public/brand/resonik-logo-reversed.svg', import.meta.url)).toString('base64');
const IMG = (name) => {
  const p = path.join(HERE, 'shots-jpg', name.replace(/\.png$/, '.jpg'));
  return `data:image/jpeg;base64,${b64(p)}`;
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Inline markup: **bold**, `code`, _italic_ ; everything else escaped. */
const inline = (s) => esc(s)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/`(.+?)`/g, '<code>$1</code>')
  .replace(/(^|[\s(])_(.+?)_(?=[\s.,;:)]|$)/g, '$1<i>$2</i>')
  .replace(/&lt;kbd&gt;(.+?)&lt;\/kbd&gt;/g, '<kbd>$1</kbd>');

function css(doc) {
  const rtl = doc.dir === 'rtl';
  const body = rtl ? "'Vazirmatn','Inter',sans-serif" : "'Inter','Vazirmatn',sans-serif";
  return `
${font('Inter', `${FONTS}/inter/files/inter-latin-400-normal.woff2`, 400)}
${font('Inter', `${FONTS}/inter/files/inter-latin-600-normal.woff2`, 600)}
${font('Inter', `${FONTS}/inter/files/inter-latin-700-normal.woff2`, 700)}
${font('Vazirmatn', `${FONTS}/vazirmatn/files/vazirmatn-arabic-400-normal.woff2`, 400)}
${font('Vazirmatn', `${FONTS}/vazirmatn/files/vazirmatn-arabic-500-normal.woff2`, 500)}
${font('Vazirmatn', `${FONTS}/vazirmatn/files/vazirmatn-arabic-700-normal.woff2`, 700)}
${font('Vazirmatn', `${FONTS}/vazirmatn/files/vazirmatn-latin-400-normal.woff2`, 400)}
${font('Vazirmatn', `${FONTS}/vazirmatn/files/vazirmatn-latin-700-normal.woff2`, 700)}
${font('JetBrains Mono', `${FONTS}/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2`, 400)}
:root{--amber:#c77d16;--amber-ink:#8a5200;--ink:#1c2027;--muted:#5a6270;--rule:#d7dbe2;--panel:#12161d;--paper:#fff;--tint:#f5f2ea;--warn:#b0342a;--good:#1f7a43;}
@page{size:A4;margin:22mm 18mm 22mm 18mm;}
@page cover{margin:0;}
*{box-sizing:border-box;}
html{font-size:10.6pt;}
body{margin:0;color:var(--ink);font-family:${body};line-height:1.55;direction:${doc.dir};text-align:start;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
code,.mono,pre{font-family:'JetBrains Mono','Vazirmatn',monospace;font-size:0.92em;}
code{background:#eef0f4;padding:0 .3em;border-radius:3px;direction:ltr;unicode-bidi:isolate;}
.ltr{direction:ltr;unicode-bidi:isolate;}
/* cover */
.cover{page:cover;height:297mm;width:210mm;background:var(--panel);color:#e8e6df;padding:28mm 22mm;display:flex;flex-direction:column;justify-content:space-between;break-after:page;position:relative;overflow:hidden;}
.cover .plate{padding:4mm 0 0;background:none;border:0;box-shadow:none;}
.cover h1{font-size:34pt;letter-spacing:.14em;margin:0 0 4mm;color:#fff;font-weight:700;text-transform:uppercase;}
.cover .sub{font-size:15pt;color:#c9c5ba;margin:0 0 10mm;}
.cover .vfd{display:inline-block;background:#050608;border-radius:6px;padding:6px 16px;color:#ffb545;font-family:'JetBrains Mono',monospace;font-size:20pt;box-shadow:inset 0 0 12px #000;letter-spacing:.06em;direction:ltr;}
.cover .meta{color:#9aa3b0;font-size:10.5pt;line-height:1.7;}
.cover .meta b{color:#e8e6df;font-weight:600;}
.cover .leds{display:flex;gap:10px;margin-top:8mm;flex-wrap:wrap;}
.cover .led{border:1px solid #2a313c;border-radius:999px;padding:3px 12px 3px 10px;font-size:9pt;color:#c9c5ba;letter-spacing:.08em;text-transform:uppercase;}
/* The halo is a radial gradient, not a box-shadow. A blurred box-shadow is
   a soft mask in PDF, and Preview and several mobile readers flatten it to
   an opaque rectangle — which put a yellow square over the first letter of
   every cover label. Gradients are shading patterns and render everywhere. */
.cover .led::before{content:'';display:inline-block;width:15px;height:15px;border-radius:50%;background:radial-gradient(circle,#ffb545 0,#ffb545 2.6px,rgba(255,181,69,.45) 3.4px,rgba(255,181,69,0) 7.5px);margin-inline-end:5px;margin-inline-start:-4px;vertical-align:middle;}
.cover .plate img.brand{width:62mm;border:0;border-radius:0;margin:0 0 7mm;}
.cover img{width:100%;border-radius:6px;border:1px solid #2a313c;display:block;}
/* headings */
h1.ch{font-size:22pt;margin:0 0 6mm;padding-bottom:3mm;border-bottom:2px solid var(--amber);break-after:avoid;line-height:1.25;}
h1.ch .num{display:block;color:var(--amber);font-size:11pt;letter-spacing:.2em;text-transform:uppercase;font-weight:600;margin-bottom:2mm;}
h2{font-size:14pt;margin:8mm 0 2.5mm;break-after:avoid;color:var(--ink);}
h2 .n{display:inline-block;unicode-bidi:isolate;color:var(--amber-ink);font-weight:600;margin-inline-end:.5em;font-variant-numeric:tabular-nums;}
h3{font-size:11.5pt;margin:5mm 0 1.5mm;break-after:avoid;}
h4{font-size:10.6pt;margin:4mm 0 1mm;break-after:avoid;color:var(--amber-ink);}
p{margin:0 0 2.6mm;orphans:3;widows:3;}
.chapter{break-before:page;}
.chapter:first-of-type{break-before:auto;}
/* set tighter when a chapter would end with a few lines alone on its last page */
.chapter.tight1{line-height:1.5;} .chapter.tight1 p{margin-bottom:2.1mm;} .chapter.tight1 h2{margin-top:6.5mm;} .chapter.tight1 figure img{max-height:170mm;}
.chapter.tight2{line-height:1.44;} .chapter.tight2 p{margin-bottom:1.8mm;} .chapter.tight2 h2{margin-top:5.5mm;} .chapter.tight2 figure{margin:2.5mm 0 3mm;} .chapter.tight2 figure img{max-height:155mm;} .chapter.tight2 .note{margin:2.2mm 0;}
.chapter.tight3{line-height:1.42;} .chapter.tight3 p{margin-bottom:1.6mm;} .chapter.tight3 h2{margin-top:5mm;} .chapter.tight3 figure{margin:2mm 0 2.5mm;} .chapter.tight3 figure img{max-height:135mm;} .chapter.tight3 .figrow figure img{max-height:100mm;} .chapter.tight3 .note{margin:2mm 0;}
.chapter.tight2 .note,.chapter.tight3 .note,.chapter.tight3 pre,.chapter.tight3 table{break-inside:auto;} .chapter.tight2 p,.chapter.tight3 p{orphans:2;widows:2;}
/* notes */
.note{border-inline-start:3px solid var(--amber);background:var(--tint);padding:2.2mm 3.5mm;margin:3mm 0;border-radius:0 4px 4px 0;break-inside:avoid;}
.note.warn{border-color:var(--warn);background:#faf0ee;}
.note.good{border-color:var(--good);background:#eef6f0;}
.note .k{display:block;font-size:8.5pt;letter-spacing:.14em;text-transform:uppercase;font-weight:700;color:var(--amber-ink);margin-bottom:.8mm;}
.note.warn .k{color:var(--warn);} .note.good .k{color:var(--good);}
.note p:last-child{margin-bottom:0;}
/* lists */
ol.steps,ul.bul{margin:0 0 3mm;padding-inline-start:6mm;}
ol.steps li,ul.bul li{margin-bottom:1.6mm;}
ol.steps li::marker{color:var(--amber-ink);font-weight:700;}
ul.bul li::marker{color:var(--amber);}
/* figures */
figure{margin:3.5mm 0 4.5mm;break-inside:avoid;text-align:center;}
figure img{max-width:100%;max-height:185mm;width:auto;border-radius:5px;border:1px solid #2a313c;background:var(--panel);display:inline-block;}
figure.phone img{max-height:150mm;}
figure.narrow img{max-width:60%;}
figure.tiny img{max-width:32%;}
figcaption{font-size:9pt;color:var(--muted);margin-top:1.6mm;line-height:1.45;}
figcaption b{color:var(--ink);font-weight:600;}
.figrow{display:flex;gap:4mm;align-items:flex-start;justify-content:center;break-inside:avoid;margin:3mm 0 4mm;}
.figrow figure{margin:0;flex:1;min-width:0;} .figrow figure img{max-height:120mm;}
/* tables */
table{border-collapse:collapse;width:100%;margin:2mm 0 4mm;font-size:9.6pt;break-inside:auto;}
thead{display:table-header-group;}
tr{break-inside:avoid;}
th,td{border-bottom:1px solid var(--rule);padding:1.4mm 2.2mm;vertical-align:top;text-align:start;}
th{background:var(--tint);font-weight:700;font-size:8.8pt;letter-spacing:.06em;text-transform:uppercase;color:var(--amber-ink);}
td.mono,td.code{font-family:'JetBrains Mono',monospace;white-space:nowrap;direction:ltr;text-align:start;}
td b{font-weight:700;}
/* morse grid */
.morse{display:grid;grid-template-columns:repeat(8,1fr);gap:1.5mm;margin:2mm 0 4mm;direction:ltr;}
.morse div{border:1px solid var(--rule);border-radius:4px;padding:1.2mm 0 1mm;text-align:center;background:#fafafa;}
.morse .c{font-weight:700;font-size:11pt;display:block;}
.morse .m{font-family:'JetBrains Mono',monospace;font-size:9pt;color:var(--amber-ink);letter-spacing:.06em;}
pre{background:var(--panel);color:#e8e6df;padding:3mm 4mm;border-radius:5px;font-size:8.8pt;line-height:1.5;white-space:pre-wrap;direction:ltr;text-align:left;margin:2mm 0 4mm;break-inside:avoid;}
pre .cm{color:#9aa3b0;}
${rtl ? 'pre .cm{display:block;direction:rtl;text-align:right;font-family:Vazirmatn,sans-serif;}' : ''}
dl{margin:0 0 3mm;} dt{font-weight:700;margin-top:2mm;} dd{margin:0;}
/* key-value */
.kv{display:grid;grid-template-columns:auto 1fr;gap:1mm 5mm;margin:2mm 0 3mm;font-size:9.8pt;}
.kv b{max-width:55mm;}
/* toc */
.toc{break-after:page;}
.toc h1.ch{margin-bottom:5mm;}
.toc ol{list-style:none;padding:0;margin:0;}
.toc li{margin:1.2mm 0;}
.toc li a{display:flex;align-items:baseline;gap:2mm;color:inherit;text-decoration:none;}
.toc li.l1{font-weight:700;margin-top:3.5mm;font-size:11pt;}
.toc li.l2{padding-inline-start:8mm;font-size:10pt;}
.toc .t{flex:none;} .toc .dots{flex:1;border-bottom:1px dotted #9aa3b0;transform:translateY(-3px);} .toc .pg{flex:none;font-variant-numeric:tabular-nums;color:var(--muted);}
.toc li.l1 .pg{color:var(--ink);}
.marker{position:absolute;color:#fff;font-size:1px;line-height:1px;font-family:monospace;direction:ltr;}
.small{font-size:9pt;color:var(--muted);}
kbd{font-family:'JetBrains Mono',monospace;border:1px solid #c7ccd4;border-bottom-width:2px;border-radius:3px;padding:0 .35em;font-size:.88em;background:#fafafa;direction:ltr;unicode-bidi:isolate;}
.badge{display:inline-block;border:1px solid var(--rule);border-radius:999px;padding:0 .6em;font-size:.85em;letter-spacing:.06em;text-transform:uppercase;color:var(--amber-ink);font-weight:600;}
`;
}

function renderBlock(b, ctx) {
  if (typeof b === 'string') return `<p>${inline(b)}</p>`;
  switch (b.t) {
    case 'p': return `<p>${inline(b.text)}</p>`;
    case 'h3': return `<h3>${inline(b.text)}</h3>`;
    case 'h4': return `<h4>${inline(b.text)}</h4>`;
    case 'note': return `<div class="note ${b.kind ?? ''}">${b.label ? `<span class="k">${esc(b.label)}</span>` : ''}${(Array.isArray(b.text) ? b.text : [b.text]).map((t) => `<p>${inline(t)}</p>`).join('')}</div>`;
    case 'steps': return `<ol class="steps">${b.items.map((i) => `<li>${inline(i)}</li>`).join('')}</ol>`;
    case 'ul': return `<ul class="bul">${b.items.map((i) => `<li>${inline(i)}</li>`).join('')}</ul>`;
    case 'fig': return `<figure class="${b.cls ?? ''}"><img src="${IMG(b.src)}" alt=""${b.maxH ? ` style="max-height:${b.maxH}mm"` : ''}><figcaption>${b.n ? `<b>${esc(ctx.figLabel)} ${b.n}.</b> ` : ''}${inline(b.caption ?? '')}</figcaption></figure>`;
    case 'figrow': return `<div class="figrow">${b.figs.map((f) => renderBlock({ t: 'fig', ...f, maxH: b.maxH }, ctx)).join('')}</div>`;
    case 'table': return `<table>${b.head ? `<thead><tr>${b.head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead>` : ''}<tbody>${b.rows.map((r) => `<tr>${r.map((c, i) => `<td class="${(b.mono ?? []).includes(i) ? 'mono' : ''}">${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    case 'pre': return `<pre>${b.lines.map((l) => (l.startsWith('#') ? `<span class="cm">${esc(ctx.rtl ? l.slice(1).trim() : l.slice(1))}</span>` : esc(l))).join('\n')}</pre>`;
    case 'dl': return `<dl>${b.items.map(([k, v]) => `<dt>${inline(k)}</dt><dd>${inline(v)}</dd>`).join('')}</dl>`;
    case 'kv': return `<div class="kv">${b.items.map(([k, v]) => `<b>${inline(k)}</b><span>${inline(v)}</span>`).join('')}</div>`;
    case 'morse': return `<div class="morse">${Object.entries(b.map).map(([c, m]) => `<div><span class="c">${esc(b.label ? b.label(c) : c)}</span><span class="m">${esc(m.replace(/\./g, '·').replace(/-/g, '−'))}</span></div>`).join('')}</div>`;
    case 'html': return b.html;
    default: throw new Error(`unknown block ${JSON.stringify(b)}`);
  }
}


// ---- layout pass (10 Dec 2026) ----
// Mohammad asked for the pages to be set as an editor would: no page left
// mostly empty because a figure did not fit under the text before it. The
// build renders, finds each page that ends early while its chapter goes on,
// and looks at what was pushed to the next page. A figure there is either
// moved below the text that follows it (that text fills the gap, as a
// newspaper floats a picture) or, when it would lose little, scaled to fit
// the gap. Then it renders again, until nothing changes.
const TEXTY = new Set(['p', 'kv', 'ul', 'steps', 'note', 'dl']);
const isText = (b) => typeof b === 'string' || TEXTY.has(b?.t);
const isFig = (b) => b?.t === 'fig' || b?.t === 'figrow';
function arrange(list, key, layout) {
  const out = list.map((b, i) => ({ b, i }));
  for (let i = 0; i < list.length; i += 1) {
    const n = layout[`${key}.${i}`]?.after ?? 0;
    if (!n) continue;
    const at = out.findIndex((x) => x.i === i);
    const [it] = out.splice(at, 1);
    out.splice(Math.min(out.length, at + n), 0, it);
  }
  return out;
}
function jpegSize(file) {
  const buf = fs.readFileSync(file);
  let o = 2;
  while (o < buf.length) {
    const m = buf[o + 1]; const len = buf.readUInt16BE(o + 2);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: buf.readUInt16BE(o + 5), w: buf.readUInt16BE(o + 7) };
    o += 2 + len;
  }
  throw new Error(`no size in ${file}`);
}
const CONTENT_W = 174; // mm, A4 less 18 mm each side
function naturalMm(b) {
  const figs = b.t === 'figrow' ? b.figs : [b];
  const cap = b.t === 'figrow' ? 120 : b.cls === 'phone' ? 150 : 185;
  const w = b.t === 'figrow' ? (CONTENT_W - 4 * (figs.length - 1)) / figs.length : CONTENT_W;
  return Math.max(...figs.map((f) => { const d = jpegSize(path.join(HERE, 'shots-jpg', f.src.replace(/\.png$/, '.jpg'))); return Math.min(cap, (w * d.h) / d.w); }));
}
function readBoxes(pdf) {
  const xml = execFileSync('pdftotext', ['-bbox', pdf, '-'], { encoding: 'utf8', maxBuffer: 128 << 20 });
  const pages = [];
  for (const pg of xml.split('<page ').slice(1)) {
    const H = Number(pg.match(/height="([\d.]+)"/)[1]);
    const words = [...pg.matchAll(/<word xMin="[\d.]+" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">([^<]*)<\/word>/g)]
      .map((m) => ({ y0: Number(m[1]), y1: Number(m[2]), t: m[3].replace(/[‎‏‪-‮⁦-⁩]/g, '') }));
    pages.push({ H, words });
  }
  return pages;
}
function planLayout(doc, pdf, layout) {
  const pages = readBoxes(pdf);
  const PT = 72 / 25.4;
  const blocksByKey = {};
  doc.chapters.forEach((ch, ci) => {
    blocksByKey[`${ci + 1}.0`] = ch.intro ?? [];
    ch.sections.forEach((s, si) => { blocksByKey[`${ci + 1}.${si + 1}`] = s.blocks; });
  });
  const changes = [];
  // A chapter that ends with a few lines alone on a page is set tighter.
  let chapter = 0;
  for (let p = 2; p < pages.length; p += 1) {
    for (const w of pages[p].words) { const m = w.t.match(/mrk(\d+)end/); if (m) chapter = Number(m[1]); }
    const endsHere = p === pages.length - 1 || pages[p + 1].words.some((w) => /mrk\d+end/.test(w.t));
    if (!endsHere || !chapter) continue;
    const { H, words } = pages[p];
    const top = 22 * PT; const limit = H - 22 * PT;
    const body = words.filter((w) => !w.t.includes('mrk') && w.y1 < limit + 2);
    const fill = (Math.max(...body.map((w) => w.y1), top) - top) / (limit - top);
    const started = pages[p].words.some((w) => w.t.includes(`mrk${chapter}end`));
    layout.tight ??= {}; layout.tightFill ??= {}; layout.tightDone ??= {};
    if (started || layout.tightDone[chapter]) continue;
    const level = layout.tight[chapter] ?? 0;
    // Tighter until the lines left over join the page before. If a level only
    // leaves a line or two behind, go back to the level before it (a short
    // last page reads better than a widow) and stop.
    if (level > 0 && fill < 0.05 && (layout.tightFill[chapter] ?? 0) >= 0.05) {
      layout.tight[chapter] = level - 1; layout.tightDone[chapter] = true;
      changes.push(`chapter ${chapter} back to tightness ${level - 1}: level ${level} left a widow`);
    } else if (fill < 0.12 && level < 3) {
      layout.tightFill[chapter] = fill; layout.tight[chapter] = level + 1;
      changes.push(`chapter ${chapter} set tighter (${level + 1}): last page ${p + 1} only ${(fill * 100).toFixed(0)}% full`);
    }
  }
  for (let p = 2; p < pages.length - 1; p += 1) {
    const { H, words } = pages[p];
    const limit = H - 22 * PT;
    const body = words.filter((w) => !w.t.includes('mrk') && w.y1 < limit + 2);
    const last = Math.max(...body.map((w) => w.y1), 0);
    const gapMm = (limit - last) / PT;
    if (gapMm < 55) continue;
    const next = pages[p + 1].words;
    if (next.some((w) => /mrk\d+end/.test(w.t))) continue; // a new chapter starts there
    const firsts = next.filter((w) => /mrkb[\dd]+end/.test(w.t)).sort((a, b) => a.y0 - b.y0);
    if (!firsts.length) continue;
    const key = firsts[0].t.match(/mrkb([\dd]+)end/)[1].replace(/d/g, '.');
    const parts = key.split('.');
    const listKey = parts.slice(0, 2).join('.');
    const list = blocksByKey[listKey];
    const order = arrange(list, listKey, layout);
    let at = order.findIndex((x) => x.i === Number(parts[2]));
    if (list[order[at].i]?.t === 'h3' || list[order[at].i]?.t === 'h4') at += 1;
    const target = order[at];
    if (!target || !isFig(target.b)) continue;
    const tKey = `${listKey}.${target.i}`;
    const st = (layout[tKey] ??= {});
    const nat = naturalMm(target.b);
    const caps = target.b.t === 'figrow' ? 18 : 12;
    const avail = Math.floor(gapMm - caps - 9);
    const nextIsText = order[at + 1] && isText(order[at + 1].b);
    if (!st.maxH && avail >= 0.85 * nat) { st.maxH = avail; changes.push(`${tKey} scaled to ${avail} mm (p${p + 1} gap ${gapMm.toFixed(0)} mm)`); }
    else if (nextIsText && (st.after ?? 0) < 3) { st.after = (st.after ?? 0) + 1; changes.push(`${tKey} moved below the next text (p${p + 1} gap ${gapMm.toFixed(0)} mm)`); }
    else if (!st.maxH && avail >= 0.58 * nat) { st.maxH = avail; changes.push(`${tKey} scaled to ${avail} mm (p${p + 1} gap ${gapMm.toFixed(0)} mm)`); }
  }
  return changes;
}

// `withMarkers` is pass 1 only. The markers are 1px white absolutely-positioned
// spans used to learn which page each heading lands on; they take no layout
// space, so leaving them out of pass 2 cannot move anything — and it keeps
// "mrk4d1end" out of the text a search engine extracts from the finished PDF.
// Verified: page counts and section placements identical with and without.
function renderDoc(doc, pages, withMarkers = false, layout = {}) {
  // A block's marker goes just inside its first tag, so it lands on the page
  // where the block itself starts (a marker before it would stay behind on the
  // previous page when the block is pushed over).
  const blockMark = (key, html) => (withMarkers ? html.replace(/>/, `><span class="marker">mrkb${key.replace(/\./g, 'd')}end</span>`) : html);
  const blocksOf = (list, key) => arrange(list, key, layout).map(({ b, i }) => blockMark(`${key}.${i}`, renderBlock(layout[`${key}.${i}`]?.maxH ? { ...b, maxH: layout[`${key}.${i}`].maxH } : b, ctx)));
  const ctx = { figLabel: doc.ui.figure, rtl: doc.dir === 'rtl' };
  let id = 0;
  const marker = (k) => (withMarkers ? `<span class="marker">mrk${k.replace('.', 'd')}end</span>` : '');
  const chapters = doc.chapters.map((ch, ci) => {
    const cn = ci + 1;
    const secs = ch.sections.map((s, si) => {
      const key = `${cn}.${si + 1}`;
      return `<section>${marker(key)}<h2 id="s${key}"><span class="n">${key}</span>${inline(s.title)}</h2>${blocksOf(s.blocks, key).join('\n')}</section>`;
    }).join('\n');
    return `<div class="chapter${layout.tight?.[cn] ? ` tight${layout.tight[cn]}` : ''}">${marker(String(cn))}<h1 class="ch" id="c${cn}"><span class="num">${esc(doc.ui.chapter)} ${cn}</span>${inline(ch.title)}</h1>${blocksOf(ch.intro ?? [], `${cn}.0`).join('')}${secs}</div>`;
  }).join('\n');

  const toc = `<div class="toc"><h1 class="ch">${esc(doc.ui.contents)}</h1><ol>${doc.chapters.map((ch, ci) => {
    const cn = ci + 1;
    // Every entry is a link to its heading: Chromium keeps same-document links in the PDF.
    const li = (cls, key, title) => `<li class="${cls}"><a href="#${cls === 'l1' ? 'c' : 's'}${key}"><span class="t">${key} ${inline(title)}</span><span class="dots"></span><span class="pg">${pages[key] ?? ''}</span></a></li>`;
    return li('l1', String(cn), ch.title) + ch.sections.map((s, si) => li('l2', `${cn}.${si + 1}`, s.title)).join('');
  }).join('')}</ol></div>`;

  // 0.14.0: the cover carries the RESONIK logo (master artwork, reversed version for the dark panel),
  // never retyped; the title beneath it is the product name.
  const cover = `<div class="cover"><div class="plate"><img class="brand" src="${BRAND_LOGO}" alt="RESONIK"><h1>${esc(doc.cover.title)}</h1><p class="sub">${esc(doc.cover.subtitle)}</p><span class="vfd">7 018.90 kHz</span><div class="leds">${doc.cover.leds.map((l) => `<span class="led">${esc(l)}</span>`).join('')}</div></div><img src="${IMG('cover-radio.png')}" alt=""><div class="meta">${doc.cover.meta.map((m) => `<div>${inline(m)}</div>`).join('')}</div></div>`;

  return `<!doctype html><html lang="${doc.lang}" dir="${doc.dir}"><head><meta charset="utf-8"><title>${esc(doc.docTitle ?? `${doc.cover.title} — ${doc.cover.subtitle}`)}</title><style>${css(doc)}</style></head><body>${cover}${toc}${chapters}</body></html>`;
}

async function build(lang) {
  const { default: doc } = await import(`./content-${lang}.mjs`);
  const browser = await chromium.launch({ executablePath: process.env.PW_EXECUTABLE });
  const page = await browser.newPage();
  const footFont = font('Vazirmatn', `${FONTS}/vazirmatn/files/vazirmatn-arabic-400-normal.woff2`, 400) + font('Vazirmatn', `${FONTS}/vazirmatn/files/vazirmatn-latin-400-normal.woff2`, 400);
  const footer = (d) => `<style>${footFont}</style><div style="width:100%;font-family:Vazirmatn,Arial,sans-serif;font-size:8pt;color:#6b7280;padding:0 18mm;display:flex;justify-content:space-between;direction:${d.dir};"><span>RESONIK ${esc(d.cover.title)} — ${esc(d.cover.subtitle)} · ${esc(d.ui.version)}</span><span><span style="color:#8a5200;font-weight:600;">${esc(d.ui.contents)}</span> · ${esc(d.ui.page)} <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`;
  const pdfOpts = { format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: footer(doc), margin: { top: '22mm', bottom: '22mm', left: '18mm', right: '18mm' } };

  // pass 1: lay the pages out (see planLayout), then find page numbers from the markers
  const layout = {};
  let html;
  const tmpHtml = path.join(OUT, `${lang}.html`);
  const pass1 = path.join(OUT, `${lang}-pass1.pdf`);
  for (let round = 1; ; round += 1) {
    html = renderDoc(doc, {}, true, layout);
    fs.writeFileSync(tmpHtml, html);
    await page.goto(`file://${tmpHtml}`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.pdf({ ...pdfOpts, path: pass1 });
    if (round > 8) break;
    const changes = planLayout(doc, pass1, layout);
    if (!changes.length) break;
    for (const c of changes) console.log(`  layout ${lang} r${round}: ${c}`);
  }
  const text = execFileSync('pdftotext', ['-layout', pass1, '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const pages = {};
  text.split('\f').forEach((pg, i) => {
    const clean = pg.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
    for (const m of clean.matchAll(/mrk(\d+)(?:d(\d+))?end/g)) { const key = m[2] ? `${m[1]}.${m[2]}` : m[1]; if (pages[key] === undefined) pages[key] = i + 1; }
  });
  // pass 2
  html = renderDoc(doc, pages, false, layout);
  fs.writeFileSync(tmpHtml, html);
  await page.goto(`file://${tmpHtml}`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const out = path.join(OUT, doc.file);
  await page.pdf({ ...pdfOpts, path: out });
  await browser.close();
  fs.unlinkSync(pass1);
  // The footer word "Contents" cannot be a link (Chromium draws footers outside
  // the page's document), so a link annotation over it is added afterwards on
  // every page from page 3 on (the rest of the contents included), pointing
  // back to the first contents page (page 2; page 1 is the cover).
  execFileSync('python3', [path.join(HERE, 'contents-links.py'), out, '3', doc.dir], { stdio: 'inherit' });
  const n = execFileSync('pdfinfo', [out], { encoding: 'utf8' }).match(/Pages:\s+(\d+)/)?.[1];
  console.log(`${out}: ${n} pages; sections placed: ${Object.keys(pages).length}`);
}

for (const lang of process.argv.slice(2)) await build(lang);
