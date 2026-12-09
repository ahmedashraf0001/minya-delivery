import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.join(__dirname, 'data', 'fonts.json');

const CSS_URL = 'https://fonts.googleapis.com/css2?family=Alexandria:wght@400;500;600;700&display=swap';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function main() {
  console.log('Fetching Alexandria Google Fonts CSS...');
  const res = await fetch(CSS_URL, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`Google Fonts CSS HTTP ${res.status}`);
  const css = await res.text();

  // Deduplicate variable woff2 URLs by (subset, url) and collapse weights into a range
  const byUrl = new Map();
  const regex = /\/\*\s*([a-z-]+)\s*\*\/\s*@font-face\s*\{([^}]+)\}/g;
  let m;
  while ((m = regex.exec(css)) !== null) {
    const subset = m[1].trim();
    if (subset !== 'arabic' && subset !== 'latin') continue;
    const body = m[2];
    const weight = Number(body.match(/font-weight:\s*(\d+)/)?.[1]);
    const url = body.match(/url\(([^)]+\.woff2)\)/)?.[1];
    const range = body.match(/unicode-range:\s*([^;]+)/)?.[1]?.trim();
    if (!weight || !url || !range) continue;
    const key = `${subset}|${url}`;
    if (!byUrl.has(key)) {
      byUrl.set(key, { subset, url, range, weights: [weight] });
    } else {
      byUrl.get(key).weights.push(weight);
    }
  }

  if (byUrl.size === 0) throw new Error('No woff2 font faces parsed from Google Fonts CSS');

  const faces = [];
  let totalBytes = 0;
  for (const item of byUrl.values()) {
    const fRes = await fetch(item.url, { headers: { 'User-Agent': UA } });
    if (!fRes.ok) throw new Error(`Font fetch HTTP ${fRes.status} for ${item.url}`);
    const buf = Buffer.from(await fRes.arrayBuffer());
    totalBytes += buf.length;
    const minW = Math.min(...item.weights);
    const maxW = Math.max(...item.weights);
    const weight = minW === maxW ? String(minW) : `${minW} ${maxW}`;
    faces.push({
      subset: item.subset,
      weight,
      range: item.range,
      woff2Base64: buf.toString('base64'),
    });
    console.log(`  Alexandria ${weight} (${item.subset}): ${(buf.length / 1024).toFixed(1)} KB`);
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify({ family: 'Alexandria', faces }));
  console.log(`Saved ${OUT_FILE} (${faces.length} unique faces, ${(totalBytes / 1024).toFixed(1)} KB raw woff2)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
