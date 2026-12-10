import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

export function flightPwa() {
  const publicDir = new URL('../public/', import.meta.url);
  return {
    name: 'flight-pwa',
    apply: 'build',
    enforce: 'post',
    buildStart() {
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest',
        source: readFileSync(new URL('manifest.webmanifest', publicDir)) });
    },
    generateBundle: {
      order: 'post',
      handler(options, bundle) {
        const hash = createHash('sha256');
        // Online transport stays demand-loaded. The offline simulator uses local rooms.
        const urls = Object.values(bundle).filter(file => file.name !== 'network').map(file => file.fileName);
        for (const file of Object.values(bundle)) hash.update(file.code ?? file.source);
        for (const dir of ['assets/icons/', 'assets/textures/']) {
          for (const name of readdirSync(new URL(dir, publicDir)).sort()) {
            hash.update(readFileSync(new URL(dir + name, publicDir)));
            urls.push(dir + name);
          }
        }
        const worker = readFileSync(new URL('./offlineWorker.js', import.meta.url), 'utf8');
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: worker
          .replace('BUILD_FILES', JSON.stringify(urls))
          .replace('BUILD_VERSION', JSON.stringify(hash.digest('hex').slice(0, 16))) });
      },
    },
  };
}
