import fs from 'node:fs';
const d='E:/minya-delivery/design/';
const v9=fs.readFileSync(d+'courier-v9/index.html','utf8');
const v7=fs.readFileSync(d+'v7/index.html','utf8');
const font=v9.split('\n').filter(l=>l.startsWith('@font-face')).join('\n');
const css=v9.slice(v9.indexOf('*,*::before'),v9.indexOf('</style>'));
const riders=v9.match(/window\.RIDERS=(\{.*?\});<\/script>/s)[1];
const ill=v7.slice(v7.indexOf('const ILLUSTRATIONS = {'),v7.indexOf('// v5 screens.'));
const js=v9.slice(v9.indexOf('const $e='),v9.indexOf('function mapHTML('));
let t=fs.readFileSync(d+'customer-v8/template.html','utf8');
const app=fs.readFileSync(d+'customer-v8/app.js','utf8');
const rep=(k,v)=>{t=t.split('{{'+k+'}}').join(v)};
// order matters: function replacer avoided by split/join
rep('FONT',font);rep('BASECSS',css);rep('RIDERS',riders);rep('ILL',ill);rep('MAPJS',js);rep('APPJS',app);
fs.writeFileSync(d+'customer-v8/index.html',t);
console.log(t.length);
