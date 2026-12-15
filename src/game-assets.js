import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import {parseStarMadeLodModelDefinitions} from 'starmade-3d';

const types = { '.scene':'application/xml; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.xml': 'application/xml; charset=utf-8', '.material': 'text/plain; charset=utf-8' };

/** Explicit configuration allowlist; game files and symlinks outside this root cannot be served. */
export class GameAssets {
  constructor(config) { this.config = config; }
  async modelIndex(){
    const game=this.config.starmadeDir;
    const directory=path.join(game,'data/models/lod');
    const list=parseStarMadeLodModelDefinitions(await readFile(path.join(game,'data/config/mainConfig.xml'),'utf8'));
    const files=new Map();
    for(const {relpath,filename} of list){
      const base=relpath+'/'+filename;
      for(const suffix of ['.scene','.material','.mesh.xml'])files.set(base+suffix,path.join(directory,base+suffix));
    }
    return {directory,files,list};
  }
  async model(name){
    const {directory,files,list}=await (this.index??=this.modelIndex());
    if(name==='index.json')return {bytes:Buffer.from(JSON.stringify(list)),type:'text/plain; charset=utf-8'};
    const folder=path.posix.dirname(name);
    const file=files.get(name)??(name.endsWith('.png') && list.some(d=>d.relpath===folder) && path.join(directory,name));
    if(!file)return null;
    try{return await this.checked(file,directory);}
    catch(error){if(error.code==='ENOENT')return null;throw error;}
  }
  async read(name) {
    const file = this.config.assets[name];
    if (!file) return null;
    return this.checked(file,this.config.starmadeDir);
  }
  async checked(file,directory){
    const root = await realpath(directory);
    const target = await realpath(file);
    if (!target.startsWith(`${root}${path.sep}`)) throw new RangeError('Asset is outside the game directory');
    const info = await stat(target);
    if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new RangeError('Invalid game asset');
    return { bytes: await readFile(target), type: types[path.extname(target)] };
  }
}
