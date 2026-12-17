import { build } from 'esbuild';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(import.meta.url);
const three = path.dirname(path.dirname(require.resolve('three')));
await build({
  entryPoints: {'app.bundle':'client/scene.js','blocks-worker':'client/blocks-worker.js'}, outdir: 'public', bundle: true,
  format: 'esm', platform: 'browser', target: 'es2022',
  alias: { 'three/addons': path.join(three, 'examples/jsm'), 'three/examples/jsm': path.join(three, 'examples/jsm'), three: path.join(three, 'build/three.module.js') },
  loader: { '.xml': 'text' }, minify: true
});
