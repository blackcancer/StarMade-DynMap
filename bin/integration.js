import {createRuntime} from './runtime.js';
import {loadConfig} from '../src/config.js';
import {mountDynMap} from '../src/integration.js';
import {fileURLToPath} from 'node:url';
export {mountDynMap};

/** Self-contained host entry point, no port or second login. Use dedicated cache directories. */
export async function openDynMap(filename=fileURLToPath(new URL('./runtime.json',import.meta.url))){
  const config=await loadConfig(filename);
  config.cacheDir+='.embedded';
  config.databaseCacheDir+='.embedded';
  const runtime=await createRuntime(config);
  const data=new runtime.Data(config.starmadeDir,config.world);
  const close=async()=>{try{await runtime.lod.close();}finally{await data.close();}};
  try{
    await data.open();
    await runtime.lod.start();
    return {handle:mountDynMap({...runtime,data}),close};
  }catch(error){await close();throw error;}
}
