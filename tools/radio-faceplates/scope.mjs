import postcss from '/root/cwt/node_modules/postcss/lib/postcss.js';
import fs from 'node:fs';
const d=JSON.parse(fs.readFileSync('dump.json','utf8'));
const STATE=new Set(['phone','tx','an','night','flat','noknob','hero','front3','dark','w3']);
function scopeSel(sel, root){
  sel=sel.trim(); if(!sel) return null;
  if(/^(html|body)$/.test(sel)) return null;
  if(sel==='*') return `${root}, ${root} *`;
  let m=sel.match(/^body((?:\.[\w-]+)*)(.*)$/s);
  if(m && (m[1]||/^\s/.test(m[2])||m[2]==='')){ return root+m[1]+(m[2]||''); }
  // leading compound
  m=sel.match(/^((?:\.[\w-]+)+)(.*)$/s);
  if(m){const cls=m[1].split('.').filter(Boolean);
    if(cls.every(c=>STATE.has(c)) && (m[2]===''||/^\s/.test(m[2]))) return root+m[1]+m[2];
  }
  return `${root} ${sel}`;
}
function scope(css, root){
  const ast=postcss.parse(css);
  ast.walkRules(r=>{ if(r.parent?.type==='atrule' && /keyframes/.test(r.parent.name)) return;
    const parts=r.selector.split(/,(?![^(]*\))/).filter(s=>!/\.t-[ab]\b/.test(s)).map(s=>scopeSel(s,root)).filter(Boolean);
    if(!parts.length) r.remove(); else r.selector=parts.join(',\n');});
  ast.walkAtRules('import',a=>a.remove());
  return ast.toString();
}
let out='/* Generated from the approved r23 faceplate mockups by gen/scope.mjs. Do not edit by hand. */\n';
out+=scope(d.desk.css,'.rf-desk')+'\n'+scope(d.field.css,'.rf-field')+'\n'+scope(d.walkie.css,'.rf-walkie');
fs.writeFileSync('faceplates.css',out); console.log(out.length);
