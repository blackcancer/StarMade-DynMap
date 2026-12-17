import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {planetRecipe,encodeRecipe} from '../client/worldgen.js';
import { readIcoSideNormals } from 'starmade-decoder';
import {terrainCache} from '../src/forecasts.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {worldPlans} from '../src/world-plans.js';
import { LiveMapData } from '../src/live-map-data.js';
import { EntityLodManager } from '../src/lod-manager.js';
import { GameAssets } from '../src/game-assets.js';
import path from 'node:path';
import { readFile } from 'node:fs/promises';

export async function createRuntime(config){
  process.env.HSQLDB_JAR ??= path.join(config.starmadeDir, 'lib/hsqldb.jar');
  const lod = new EntityLodManager({
    adaptive:true,lowMemory:true,
    runtime:{game:config.starmadeDir,
      sideNormals:readIcoSideNormals(await readFile(path.join(config.starmadeDir,'data/IcoVectors.bin'))),
      classes:fileURLToPath(new URL('./terrain',import.meta.url))},
    worldDir: path.join(config.starmadeDir, 'server-database', config.world),
    cacheDir: config.cacheDir, budget:config.cacheBudget, intervalMs: config.scanMs,
    definitions: JSON.parse(await readFile(path.join(config.publicDir, 'render-assets/blocks.json'), 'utf8'))
  });

  // The face seeds reveal PRNG state. Only the admin route negotiates WG2.
  async function recipeFor({x,y,z,subtype}){
    const seed=(await readFile(path.join(lod.worldDir,'.seed'))).readBigInt64BE();
    const settings=await readFile(path.join(config.starmadeDir,'server.cfg'),'utf8');
    const setting=(key,fallback)=>Number(settings.match(new RegExp('^\\s*'+key+'\\s*=\\s*([^/\\s]+)','m'))?.[1]??fallback);
    return Buffer.from(encodeRecipe(planetRecipe(seed,x,y,z,subtype,
      setting('PLANET_SIZE_MEAN_VALUE',100),setting('PLANET_SIZE_DEVIATION_VALUE',35),setting('PLANET_SPECIAL_REGION_PROBABILITY',240))));
  }
  const surface=terrainCache(async ({x,y,z,kind,subtype})=>{
    if(kind===2){
      const worker=new Worker(new URL('./planet-worker.js',import.meta.url),
        {workerData:await recipeFor({x,y,z,subtype})});
      const [bytes]=await once(worker,'message');
      return Buffer.from(bytes.buffer);
    }
    const game=config.starmadeDir;
    const cp=[lod.runtime.classes,path.join(game,'StarMade.jar'),path.join(game,'lib','*')].join(path.delimiter);
    const {stdout}=await promisify(execFile)('java',['-XX:-UsePerfData','-Xmx768m','--enable-native-access=ALL-UNNAMED',
      '-cp',cp,'SectorTerrain',game,path.join(lod.worldDir,'.seed'),...[x,y,z,kind,subtype].map(String)],
      {cwd:game,encoding:'buffer',timeout:120000,maxBuffer:24000000});
    return stdout;
  });
  const generateTerrain=item=>item.recipe ? recipeFor(item) : surface(item);
  const assets = new GameAssets(config);
  class Data extends LiveMapData {
    constructor(directory, world) {
      super(directory, world, { cacheDir: config.databaseCacheDir, feedDir:config.feedDir, refreshMs: config.databaseRefreshMs });
      lod.resolve=async actual=>worldPlans(lod.worldDir,actual,await this.read('terrainRows'));
    }
  }
  return {Data,lod,assets,generateTerrain,config};
}
