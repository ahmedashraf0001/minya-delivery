import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAP_ROOT = path.resolve(__dirname, '../map');

const MIME_BY_EXT: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.pbf': 'application/x-protobuf',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const ALLOWED_MAP_TOP = new Set(['style.json', 'data', 'glyphs', 'sprites']);

function isSafeMapAsset(relPath: string): boolean {
  const normalized = relPath.replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\\')) return false;
  const top = normalized.split('/')[0] ?? '';
  return ALLOWED_MAP_TOP.has(top);
}

function copyDirRecursive(srcDir: string, dstDir: string): void {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(src, dst);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dst);
    }
  }
}

function serveAndBundleMapPlugin(): Plugin {
  return {
    name: 'minya-map-assets',
    configureServer(server) {
      server.middlewares.use('/map', (req, res, next) => {
        const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
        const rel = urlPath.replace(/^\/+/, '');
        if (!isSafeMapAsset(rel)) {
          next();
          return;
        }
        const filePath = path.join(MAP_ROOT, rel);
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          res.statusCode = 404;
          res.end();
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.setHeader('Content-Type', MIME_BY_EXT[ext] ?? 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-cache');
        fs.createReadStream(filePath).pipe(res);
      });
    },
    closeBundle() {
      const distMap = path.join(__dirname, 'dist', 'map');
      fs.mkdirSync(distMap, { recursive: true });
      fs.copyFileSync(path.join(MAP_ROOT, 'style.json'), path.join(distMap, 'style.json'));
      fs.mkdirSync(path.join(distMap, 'data'), { recursive: true });
      for (const name of ['town.geojson', 'street-graph.json', 'trees.json']) {
        fs.copyFileSync(path.join(MAP_ROOT, 'data', name), path.join(distMap, 'data', name));
      }
      copyDirRecursive(path.join(MAP_ROOT, 'glyphs'), path.join(distMap, 'glyphs'));
      copyDirRecursive(path.join(MAP_ROOT, 'sprites'), path.join(distMap, 'sprites'));
    },
  };
}

export default defineConfig({
  plugins: [react(), serveAndBundleMapPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, 'index.html'),
    },
  },
});
