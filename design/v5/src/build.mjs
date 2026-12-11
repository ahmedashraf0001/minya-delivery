// Builds design/v5/index.html: fonts and illustrations come from design/explore (direction A).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const explore = path.resolve(here, '../../explore/src');
const read = (p) => fs.readFileSync(p, 'utf8');
const strip = (src) => src.replace(/^export\s+(?=const|function)/gm, '');

const fonts = JSON.parse(read(path.join(explore, 'data/fonts.json')));
const fontsCss = fonts.faces
  .map((f) => `@font-face{font-family:'${fonts.family}';font-weight:${f.weight};font-display:block;src:url(data:font/woff2;base64,${f.woff2Base64}) format('woff2');unicode-range:${f.range};}`)
  .join('\n');
const js = `(function(){'use strict';\n${strip(read(path.join(explore, 'illustrations.js')))}\n${read(path.join(here, 'app.js'))}\n})();`;
new Function(js);
const html = read(path.join(here, 'template.html'))
  .replace('/*__FONTS_CSS__*/', () => fontsCss)
  .replace('/*__STYLES__*/', () => read(path.join(here, 'styles.css')))
  .replace('/*__JS__*/', () => js);
fs.writeFileSync(path.resolve(here, '../index.html'), html);
console.log('built', (html.length / 1024).toFixed(0), 'KB');
