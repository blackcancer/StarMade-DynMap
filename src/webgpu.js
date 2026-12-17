import {createStarMadeEncodedCubeShapeFaces} from 'starmade-3d';
import {createNativeEntityGeometry} from './native-geometry.js';

const axes=[[0,0,1],[0,0,-1],[0,1,0],[0,-1,0],[1,0,0],[-1,0,0]];
const strides=[1024,-1024,32,-32,1,-1];

// The SDK supplies a canonical single-block template for each visual word.
// These templates retain orientation, UV flags, damage and triangle winding.
function variant(word,byId,templates){
  const type=word&8191,b=byId.get(type);
  if(b?.slab || b?.lodShape || type===689)throw Error('Requires native SDK meshing');
  const block={type,hp:word>>>13&127,active:Boolean(word&1048576),orientation:word>>>21&31};
  const {batches}=createNativeEntityGeometry([{x:0,y:0,z:0,blocks:[block]}],b?[b]:[],null,true);
  const {attributes,indices,pass}=batches[0];
  const style=b?.blockStyle,cube=style===0||style===6;
  let blockers=cube && b.lodShapeStyle===0?63:0,interior=0;
  if([1,2,4,5].includes(style)){
    for(const f of createStarMadeEncodedCubeShapeFaces({block:b,orientation:block.orientation%24})){
      if(!f.surface)continue;
      if(f.fullAxisSide!==null)blockers|=1<<(f.fullAxisSide^1);
      const n=axes[f.sourceSide];
      if(!n || !f.vertices.every(([x,y,z])=>x*n[0]+y*n[1]+z*n[2]===1))interior|=1<<f.sourceSide;
    }
  }
  const skip=style===3?(block.orientation%6&~1):-1;
  const faces=[];
  for(let i=0;i<indices.length/6;i++){
    const side=skip>=0 && i>=skip?i+2:i;
    faces.push({side,offset:templates.length});
    for(let k=0;k<6;k++)templates.push(indices[6*i+k]-4*i);
    for(const a of Object.values(attributes)){
      const data=new Uint32Array(a.values.buffer,a.values.byteOffset,a.values.length);
      templates.push(...data.subarray(4*i*a.itemSize,4*(i+1)*a.itemSize));
    }
  }
  return {faces,cube,blockers,interior,blended:pass==='blended'};
}

export function planFaces(segments,definitions){
  const byId=new Map(definitions.map(b=>[b.id,b])),templates=[],variants=new Map();
  const index=new Map(),batches=[];
  for(const s of segments){
    for(const n of [s.x,s.y,s.z])if(n%32 || n< -4096 || n>4064)throw Error('Invalid segment origin');
    const key=[s.x,s.y,s.z].join();
    if(index.has(key))throw Error('Duplicate segment');
    index.set(key,s.words);
    for(const w of s.words)if((w&8191)&&!variants.has(w)){
      if(variants.size>=2048)throw Error('Too many templates');
      variants.set(w,variant(w,byId,templates));
    }
  }
  for(const {x,y,z,words} of segments){
    const neighbors=axes.map(([a,b,c])=>index.get([x+a*32,y+b*32,z+c*32].join()));
    const chunk=8421504+x/32+y*8+z*2048;
    const groups=[[],[]];
    for(let i=0;i<words.length;i++){
      const own=variants.get(words[i]);
      if(!own)continue;
      const list=groups[Number(own.blended)];
      for(const {side,offset} of own.faces){
        if(!(own.interior & (1<<side))){
          const step=strides[side],j=i+step;
          const boundary=(i&31*Math.abs(step))===(step>0?31*Math.abs(step):0);
          const other=variants.get(boundary?neighbors[side]?.[j-step*32]:words[j]);
          if(other && (own.blended ? other.blended || own.cube && other.cube :
            !other.blended && (other.blockers & (1<<side))))continue;
        }
        list.push(offset,i,chunk);
      }
    }
    for(const [pass,list] of [['opaque',groups[0]],['blended',groups[1]]]){
      if(list.length)batches.push({pass,list,count:list.length/3});
    }
  }
  return {templates:new Uint32Array(templates),batches};
}

// One invocation emits a quad. Write planar arrays in SDK order so the
// existing WebGL renderer can use them directly after a single readback.
const shader=`
@group(0) @binding(0) var<storage,read> shapes: array<u32>;
@group(0) @binding(1) var<storage,read> jobs: array<u32>;
@group(0) @binding(2) var<storage,read_write> mesh: array<u32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>){
  let j=id.x*6u;
  if(j>=arrayLength(&jobs)){return;}
  let t=jobs[j];
  let cell=jobs[j+1u];
  let chunk=jobs[j+2u];
  let base=jobs[j+3u];
  let face=jobs[j+4u];
  let count=jobs[j+5u];
  for(var i=0u;i<6u;i++){
    mesh[base+6u*face+i]=4u*face+shapes[t+i];
  }
  let p=base+6u*count;
  for(var k=0u;k<4u;k++){
    let v=face*4u+k;
    for(var a=0u;a<3u;a++){
      let shift=i32((chunk>>(a*8u))&255u)*32-4096+i32((cell>>(a*5u))&31u);
      let src=t+6u+3u*k+a;
      mesh[p+3u*v+a]=bitcast<u32>(bitcast<f32>(shapes[src])+f32(shift));
      mesh[p+12u*count+3u*v+a]=shapes[src+12u];
    }
    let uv=p+24u*count+2u*v;
    mesh[uv]=shapes[t+30u+k*2u];
    mesh[uv+1u]=shapes[t+31u+k*2u];
    let packed=p+32u*count+4u*v;
    mesh[packed]=cell;
    mesh[packed+1u]=shapes[t+39u+4u*k];
    mesh[packed+2u]=chunk;
    mesh[packed+3u]=shapes[t+41u+4u*k];
  }
}`;

async function dispatch(device,pipeline,shapes,batches,faces){
  const jobs=new Uint32Array(faces*6);
  let cursor=0,base=0;
  for(const {list,count} of batches){
    for(let i=0;i<count;i++){
      jobs[cursor++]=list[3*i];jobs[cursor++]=list[3*i+1];jobs[cursor++]=list[3*i+2];
      jobs[cursor++]=base;jobs[cursor++]=i;jobs[cursor++]=count;
    }
    base+=54*count;
  }
  const bytes=faces*216;
  const input=device.createBuffer({size:jobs.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
  const output=device.createBuffer({size:bytes,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
  const staging=device.createBuffer({size:bytes,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
  device.queue.writeBuffer(input,0,jobs);
  const bind=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:[shapes,input,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
  const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
  pass.setPipeline(pipeline);pass.setBindGroup(0,bind);
  pass.dispatchWorkgroups(Math.ceil(faces/64));pass.end();
  encoder.copyBufferToBuffer(output,0,staging,0,bytes);
  device.queue.submit([encoder.finish()]);
  await staging.mapAsync(GPUMapMode.READ);
  const buffer=staging.getMappedRange().slice(0);
  staging.unmap();
  for(const resource of [input,output,staging])resource.destroy();
  let offset=0;
  return batches.map(({pass,count})=>{
    const indices=new Uint32Array(buffer,offset,count*6);
    offset+=indices.byteLength;
    const attributes={};
    for(const [name,itemSize,integer] of [['position',3,false],['normal',3,false],['uv',2,false],['ivert',4,true]]){
      const values=new (integer?Int32Array:Float32Array)(buffer,offset,count*4*itemSize);
      offset+=values.byteLength;
      attributes[name]={itemSize,integer,values};
    }
    return {pass,indices,attributes};
  });
}

export async function webGeometry(segments,defs,gpu,allowSoftware=false){
  if(!gpu || segments.length<2)return null;
  let device;
  try{
    const adapter=await gpu.requestAdapter();
    if(!adapter || adapter.info?.isFallbackAdapter && !allowSoftware)return null;
    const {templates,batches}=planFaces(segments,defs);
    if(!batches.length)return null;
    device=await adapter.requestDevice();
    let lost=false;
    device.lost.then(()=>{lost=true;});
    device.pushErrorScope('out-of-memory');
    device.pushErrorScope('validation');
    const pipeline=await device.createComputePipelineAsync({layout:'auto',
      compute:{module:device.createShaderModule({code:shader}),entryPoint:'main'}});
    const shapes=device.createBuffer({size:templates.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(shapes,0,templates);
    const result={kind:'native',unit:'metre',batches:[],details:[],triangleCount:0};
    for(let start=0;start<batches.length;){
      let end=start,faces=0;
      // One segment has at most 32³ x 7 faces. Bound each readback to 54 MiB.
      while(end<batches.length && faces+batches[end].count<=262144)faces+=batches[end++].count;
      result.batches.push(...await dispatch(device,pipeline,shapes,batches.slice(start,end),faces));
      result.triangleCount+=faces*2;
      start=end;
    }
    const validation=await device.popErrorScope();
    if(await device.popErrorScope() || validation || lost)return null;
    return result;
  } catch {
    // Retry with the SDK after releasing the device.
  } finally {
    device?.destroy();
  }
  return null;
}
