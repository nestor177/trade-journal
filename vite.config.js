import {defineConfig} from 'vite';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

// GitHub Pages serves the site from /<repo>/; override with BASE_PATH=/ for a root domain
const base = process.env.BASE_PATH ?? '/trade-journal/';

/* Writes dist/sw.js after the build with the exact file list of this version.
   The shell (HTML, app JS and CSS, icons) is precached; fonts and the 3D files are cached
   the first time they are used. Journal data never passes through the worker: it lives in
   localStorage and IndexedDB, and the worker only ever touches same-origin GET requests. */
function serviceWorker() {
  let outDir = 'dist';
  return {
    name: 'tj-service-worker',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    writeBundle(_, bundle) {
      const files = Object.keys(bundle);
      const shell = ['./', ...files.filter(f => /\.(js|css)$/.test(f) && !/scene-/.test(f)).map(f => './' + f),
        './manifest.webmanifest', './favicon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];
      const hash = createHash('sha256').update(files.sort().join('|') + readFileSync(join(outDir, 'index.html'))).digest('hex').slice(0, 10);
      const src = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8')
        .replace('__VERSION__', hash).replace('__SHELL__', JSON.stringify(shell));
      writeFileSync(join(outDir, 'sw.js'), src);
    }
  };
}

export default defineConfig({
  base,
  build: {target: 'es2022'},
  define: {__APP_BUILD__: JSON.stringify(new Date().toISOString().slice(0, 10))},
  plugins: [serviceWorker()]
});
