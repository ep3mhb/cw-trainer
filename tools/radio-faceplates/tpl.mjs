import fs from 'node:fs';
const d=JSON.parse(fs.readFileSync('dump.json','utf8'));
const clean=h=>h.replace(/\sid="([^"]+)"/g,' data-r="$1"').replace(/<svg[\s\S]*?<\/svg>/g,'<svg data-r="am"></svg>')
 .replace(/<img([^>]*?)src="logo.svg"/g,'<img$1data-r="logo" alt="RESONIK"').replace(/\sstyle="[^"]*"/g, m=>m.includes('--v')||m.includes('left:')||m.includes('right:')||m.includes('top:')?m:'').replace(/\n\s*/g,'');
let desk=d.desk.html.match(/<div class="face front">[\s\S]*<\/div>\s*<\/div>\s*$/)[0];
desk=clean(desk).replace(/<canvas[^>]*><\/canvas>/,'<div data-r="slot" class="rf-slot"></div>')
 .replace(/(<div class="dec" data-r="dec">)[\s\S]*?(<\/div><div class="scope")/,'$1$2');
// keep only face front: strip the trailing wrapper closes of .box
desk='<div class="box">'+desk.replace(/<\/div><\/div>$/,'</div>')+'</div>';
let field=clean(d.field.html).replace(/<canvas data-r="sp"[^>]*><\/canvas><canvas data-r="wf"[^>]*><\/canvas>/,'<div data-r="slot" class="rf-slot"></div>')
 .replace(/(<div class="dec">)[\s\S]*?(<\/div><div class="scope")/,'$1$2').replace('class="dec"','class="dec" data-r="dec"');
let walkie=clean(d.walkie.html).replace(/(<div class="lcd" data-r="lcd">)[\s\S]*?(<\/div><\/div><div class="model")/,'$1$2');
fs.writeFileSync('/root/cwt/src/ui/radio/templates.ts',`// Generated from the approved r23 faceplate mockups (gen/tpl.mjs). Markup only; faceplate.ts fills and wires it.\nexport const DESK = ${JSON.stringify(desk)};\nexport const FIELD = ${JSON.stringify(field)};\nexport const WALKIE = ${JSON.stringify(walkie)};\n`);
console.log(desk.length, field.length, walkie.length);
