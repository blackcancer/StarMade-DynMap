import {generatePlanet} from '../client/worldgen.js';
import {webGeometry} from './webgpu.js';
import {readBlocks} from './block-wire.js';
import {SegmentCache} from './segment-cache.js';
import {packMesh} from './mesh-wire.js';

// One private job per worker. Transfer ownership back to the render thread.
export async function buildBlocks(data,load=fetch,gpu=globalThis.navigator?.gpu){
  const segments=readBlocks(data);
  const definitions=await (await load('./render-assets/blocks.json')).json();
  const mesh=await webGeometry(segments,definitions,gpu) ?? (segments.length ? new SegmentCache(0,true).build(segments,0,definitions)
    : {kind:'native',unit:'metre',batches:[],details:[],triangleCount:0});
  return packMesh(mesh).buffer;
}

export function listen(scope){
  scope.onmessage=async({data})=>{
    try{
      const buffer=data.planet ? (await generatePlanet(new Uint8Array(data.planet),null,false,data.start,data.end)).bytes.buffer : await buildBlocks(data);
      scope.postMessage(buffer,[buffer]);
    }catch{scope.postMessage(null);}
  };
}
