import {buildTerrain} from './build-terrain.js';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile, symlink, chmod, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';

const output = path.resolve(process.argv[2] ?? `var/releases/release-${new Date().toISOString().replace(/[:.]/g, '-')}`);
const filename = path.resolve(process.argv[3] ?? 'config/production.json');
const config = await loadConfig(filename);
const pack = JSON.parse(await readFile('public/render-assets/pack.json','utf8'));
if(pack.name!==config.texturePack || pack.tileSize!==config.textureTileSize) throw new Error('Render asset pack differs from configuration; run build:assets first');
await mkdir(path.dirname(output), { recursive: true });
await mkdir(output); // A published release is never overwritten.
await buildTerrain(config.starmadeDir,path.join(output,'terrain'));
// A UI rebuild can retain the SDK used by the running release.
const pinned=process.argv.includes('--current-sdk');
const installed=fileURLToPath(new URL('../../',import.meta.resolve('starmade-db/core')));
const sdkRoot=pinned?path.resolve('var/current/vendor/starmade-db'):installed;
const dependencies=path.join(installed,'node_modules');
const vendor = path.join(output, 'vendor');
const db = path.join(vendor, 'starmade-db');
const decoder = path.join(vendor, 'starmade-decoder');
const decoderSource=path.join(dependencies,'starmade-decoder');
for (const [source, destination] of [[sdkRoot, db], [decoderSource, decoder]]) {
  await mkdir(destination, { recursive: true });
  await cp(path.join(source,'dist'), path.join(destination, 'dist'), { recursive: true });
  await cp(path.join(source,'package.json'), path.join(destination, 'package.json'));
}
await mkdir(path.join(db,'node_modules'));
await symlink(decoder,path.join(db,'node_modules/starmade-decoder'));
// DB bundles JDBC and Decoder with their own locked dependency trees.
await cp(path.join(decoderSource,'node_modules'),path.join(decoder,'node_modules'),{recursive:true,filter:file=>path.basename(file)!=='.bin'});
for(const name of await readdir(dependencies)){
  if(['.bin','java','starmade-decoder'].includes(name))continue;
  await cp(path.join(dependencies,name),path.join(db,'node_modules',name),{recursive:true,filter:file=>path.basename(file)!=='.bin'});
}
const java=path.join(db,'node_modules/java');
for(const part of ['LICENSE','package.json','index.js','src-java','src-node','build/Release/nodejavabridge_bindings.node','build/jvm_dll_path.json']){
  await cp(path.join(dependencies,'java',part),path.join(java,part),{recursive:true});
}
execFileSync(process.execPath, ['-e', 'require(process.argv[1]);process.exit(0)', java]);
await mkdir(path.join(output, 'runtime'));
await cp(process.execPath, path.join(output, 'runtime/node')); await chmod(path.join(output, 'runtime/node'), 0o755);
await build({ entryPoints: { main: 'bin/start.js', integration:'bin/integration.js', 'planet-worker':'bin/planet-worker.js', 'tracking-worker':'src/tracking-worker.js', 'lod-generator-worker': 'src/lod-generator-worker.js' },
  outdir: output, bundle: true, platform: 'node', format: 'esm', target: 'node24', packages: 'bundle',
  plugins: [{ name: 'native-jdbc', setup(builder) {
    builder.onResolve({filter:/starmade-db\/dist\/sdk\//},args=>({path:path.join(db,'dist/sdk',path.basename(args.path))}));
    builder.onResolve({ filter: /^starmade-db\/core$/ }, () => ({ path: path.join(db, 'dist/core/index.js'), external: true }));
  } }],
  banner: { js: "import { createRequire as __dynmapRequire } from 'node:module'; const require = __dynmapRequire(import.meta.url);" }
});
await cp('public', path.join(output, 'public'), { recursive: true });
const runtime = JSON.parse(await readFile(filename, 'utf8'));
runtime.game.directory = config.starmadeDir;
runtime.game.feedDirectory = config.feedDir;
runtime.server.publicDirectory = path.join(output, 'public');
runtime.lod.cacheDirectory = config.cacheDir;
runtime.database.cacheDirectory = config.databaseCacheDir;
await writeFile(path.join(output, 'runtime.json'), JSON.stringify(runtime, null, 2) + '\n');
const digest = await import('node:crypto');
const files = ['terrain/WorldBlocks.class','terrain/WorldBlocks$Sink.class','terrain/SectorTerrain.class','terrain/SectorTerrain$Columns.class','terrain/data/IcoVectors.bin','main.js','integration.js','planet-worker.js','tracking-worker.js','lod-generator-worker.js','runtime.json','runtime/node','public/app.bundle.js','public/blocks-worker.js','public/app.js','public/app.css','public/index.html','vendor/starmade-db/node_modules/java/build/Release/nodejavabridge_bindings.node'];
for (const name of await readdir(path.join(output,'public/render-assets'))) files.push(`public/render-assets/${name}`);
for (const name of await readdir('public/icons')) files.push('public/icons/' + name);
const manifest = {};
for (const name of files) manifest[name] = digest.createHash('sha256').update(await readFile(path.join(output, name))).digest('hex');
await writeFile(path.join(output, 'release.json'), JSON.stringify({ version: '1.4.0', builtAt: new Date().toISOString(), files: manifest }, null, 2) + '\n');
console.log(output);
