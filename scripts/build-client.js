import { build } from 'esbuild';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(import.meta.url);
const three = path.dirname(path.dirname(require.resolve('three')));
await build({
  entryPoints: ['client/scene.js'], outfile: 'public/app.bundle.js', bundle: true,
  format: 'esm', platform: 'browser', target: 'es2022',
  alias: { 'three/addons': path.join(three, 'examples/jsm'), 'three/examples/jsm': path.join(three, 'examples/jsm'), three: path.join(three, 'build/three.module.js') },
  loader: { '.xml': 'text' }, minify: true
});
