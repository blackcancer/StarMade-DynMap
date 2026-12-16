import { mkdir, cp, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadStarMadeGeometryResources } from 'starmade-3d/node/geometry';
import { blockDefinitionFromElementInfo } from 'starmade-3d';
import { loadConfig } from '../src/config.js';
const config = await loadConfig(process.argv[2] ?? 'config/production.json');
const output = path.resolve('public/render-assets');
await mkdir(output, {recursive:true});
const { catalogue } = loadStarMadeGeometryResources(config.starmadeDir);

const sources={};
async function visit(directory) {
 for(const entry of await readdir(directory,{withFileTypes:true})) {
  const file=path.join(directory,entry.name);
  if(entry.isDirectory()) await visit(file);
  else if(entry.isFile()) sources['data/shader/'+path.relative(path.join(config.starmadeDir,'data/shader'),file).replaceAll('\\','/')]=await readFile(file,'utf8');
 }
}
await visit(path.join(config.starmadeDir,'data/shader'));
await writeFile(path.join(output,'shaders.json'),JSON.stringify(sources));
for(const name of ['t000','t001','t002','t003','overlays','custom']) {
 const root=name==='custom'?`data/textures/customTemplates/${config.textureTileSize}`:`data/textures/block/${config.texturePack}/${config.textureTileSize}`;
 for(const suffix of name==='overlays'?['']:['','_NRM']) {
  const filename=name+suffix+'.png', original=path.join(config.starmadeDir,root,filename);
  try {await cp(original,path.join(output,filename));}
  catch(error) {
   if(error.code!=='ENOENT') throw error;
   const tga=execFileSync('unzip',['-p',original.replace(/\.png$/,'.tga.zip')],{maxBuffer:32*1024*1024});
   execFileSync('magick',['tga:-',path.join(output,filename)],{input:tga});
  }
 }
}


const atlas = new Map();
for (const [layer,name] of [[0,'t000'],[1,'t001'],[2,'t002'],[3,'t003'],[7,'custom']]) {
  atlas.set(layer,execFileSync('magick',[path.join(output,name+'.png'),'-colorspace','RGB','-filter','box','-resize','16x16!','-depth','8','rgb:-'],{maxBuffer:1024*1024}));
}
const definitions=Array.from(catalogue, ({id}) => blockDefinitionFromElementInfo(catalogue.getElementInfoById(id))).map(block=>{
 const tiles=Object.values(block.textures).map(id=>{
  const samples=atlas.get(Math.floor(id/256));if(!samples)throw Error('Missing native texture layer for block '+block.id);
  const offset=(id%256)*3;return [...samples.subarray(offset,offset+3)].map(channel=>channel/255);
 });
 return {...block,lodColor:[0,1,2].map(axis=>tiles.reduce((sum,color)=>sum+color[axis],0)/tiles.length)};
});
await writeFile(path.join(output,'blocks.json'),JSON.stringify(definitions));
await writeFile(path.join(output,'pack.json'),JSON.stringify({name:config.texturePack,tileSize:config.textureTileSize}));
console.log(`Prepared ${config.texturePack}/${config.textureTileSize} native textures and LOD palette`);
