import {starAuth} from '../src/star-auth.js';
import { startMapServer } from '../src/server.js';
import { createMapServer } from '../src/http.js';
import { loadConfig } from '../src/config.js';
import { readFile } from 'node:fs/promises';
import {createRuntime} from './runtime.js';
try {
  const config = await loadConfig(process.env.DYNMAP_CONFIG ?? new URL('../config/dynmap.json', import.meta.url).pathname);
  const {Data,lod,assets,generateTerrain}=await createRuntime(config);
  const adminKey = await readFile(new URL('../dynmap-admin.key', import.meta.url), 'utf8').then(text => text.trim(), () => '');
  const authenticate=starAuth(await readFile(new URL('../dynmap-auth.json',import.meta.url),'utf8').then(JSON.parse,error=>{
    if(error.code!=='ENOENT') throw error;
  }));
  await startMapServer({
    env: { PORT: config.port, HOST: config.host, STARMADE_DIR: config.starmadeDir, STARMADE_WORLD: config.world },
    Data, lod,
    makeServer: data => createMapServer(data, lod, config, assets, adminKey, authenticate, generateTerrain),
    log: message => console.log(message),
    onSignal: (signal, handler) => process.once(signal, handler),
    exit: code => process.exit(code),
    fail: error => { console.error('Cannot start DynMap:', error); process.exitCode = 1; }
  });
} catch (error) {
  console.error('Cannot configure DynMap:', error.message);
  process.exitCode = 1;
}
