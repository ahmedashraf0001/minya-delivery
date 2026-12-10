// Optimizes exported WebP atlases in design/v3/kit/export/ to stay cleanly under the 2.5 MB/palette budget
// by zeroing RGB in fully-transparent pixels (lossless visually) and tuning WebP quality, updating rider-atlas.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { PALETTE_ORDER } from './palettes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXPORT_DIR = path.resolve(__dirname, '../export');

function safeWriteFile(filePath, buf) {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, filePath);
}

async function recompressShadow(filePath) {
  const srcBuf = fs.readFileSync(filePath);
  if (srcBuf.length < 60 * 1024) return srcBuf.length;
  // Soft blurred contact shadow needs no >96px frequency detail -> 96px/frame (1152x1728)
  const { data, info } = await sharp(srcBuf)
    .resize(12 * 96, 18 * 96, { kernel: 'lanczos3' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] < 4 ? 0 : data[i + 3];
    out[i] = 0;
    out[i + 1] = 0;
    out[i + 2] = 0;
    out[i + 3] = a;
  }
  const webpBuf = await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } })
    .webp({ quality: 28, alphaQuality: 36, effort: 6 })
    .toBuffer();
  safeWriteFile(filePath, webpBuf);
  return webpBuf.length;
}

async function recompressRider(filePath, quality, alphaQuality, maxAlreadyOkBytes) {
  const srcBuf = fs.readFileSync(filePath);
  if (srcBuf.length <= maxAlreadyOkBytes) return srcBuf.length;
  const { data, info } = await sharp(srcBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // Zero RGB in fully transparent pixels so WebP compressor doesn't waste bits on invisible pixels
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 3) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 0;
    }
  }
  const webpBuf = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .webp({ quality, alphaQuality, smartSubsample: true, effort: 6 })
    .toBuffer();
  safeWriteFile(filePath, webpBuf);
  return webpBuf.length;
}

async function main() {
  const indexPath = path.join(EXPORT_DIR, 'rider-atlas.json');
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));

  let shadowTotal = 0;
  index.shadowFrameSize = 96;
  for (const pitch of index.pitches) {
    const entry = index.shadows[`p${pitch}`];
    const fp = path.join(EXPORT_DIR, entry.file);
    entry.bytes = await recompressShadow(fp);
    shadowTotal += entry.bytes;
    console.log(`Optimized ${entry.file}: ${(entry.bytes / 1024).toFixed(1)} KB`);
  }

  for (const pal of PALETTE_ORDER) {
    let palBytes = shadowTotal;
    for (const mode of index.modes) {
      for (const pitch of index.pitches) {
        const entry = index.sheets[pal][mode][`p${pitch}`];
        const fp = path.join(EXPORT_DIR, entry.file);
        const targetMax = pitch === 0 ? 550 * 1024 : 620 * 1024;
        entry.bytes = await recompressRider(fp, 28, 32, targetMax);
        palBytes += entry.bytes;
        console.log(`Optimized ${entry.file}: ${(entry.bytes / 1024).toFixed(1)} KB`);
      }
    }
    index.bytesByPalette[pal] = palBytes;
    console.log(`OPTIMIZED TOTAL '${pal}' (incl. shadows): ${(palBytes / (1024 * 1024)).toFixed(3)} MB (${palBytes} bytes)`);
  }

  fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
