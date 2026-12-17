// A small JSON descriptor followed by aligned GPU buffers. Both endpoints run
// on little-endian hosts. Offsets are relative to the end of the descriptor.
export function meshParts(mesh) {
  const buffers=[];
  let size=0;
  function field(values,Type){
    const array=values instanceof Type ? values : new Type(values);
    const offset=size;
    size+=array.byteLength;
    buffers.push(new Uint8Array(array.buffer,array.byteOffset,array.byteLength));
    return [offset,array.length];
  }
  const header={...mesh};
  if(mesh.batches){
    header.batches=mesh.batches.map(batch=>({
      pass:batch.pass,indices:field(batch.indices,Uint32Array),
      attributes:Object.fromEntries(Object.entries(batch.attributes).map(([name,a])=>
        [name,{...a,values:field(a.values,a.integer?Int32Array:Float32Array)}]))
    }));
  }else{
    for(const key of ['positions','normals','colors','emissiveColors'])header[key]=field(mesh[key],Float32Array);
    header.indices=field(mesh.indices,Uint32Array);
  }
  const json=new TextEncoder().encode(JSON.stringify(header));
  const bytes=new Uint8Array(4+Math.ceil(json.length/4)*4);
  new DataView(bytes.buffer).setUint32(0,json.length,true);
  bytes.set(json,4);
  return [bytes,...buffers];
}

export function packMesh(mesh) {
  const parts=meshParts(mesh);
  const bytes=new Uint8Array(parts.reduce((sum,p)=>sum+p.length,0));
  let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  return bytes;
}

export function unpackMesh(buffer){
  const length=new DataView(buffer).getUint32(0,true);
  const start=4+Math.ceil(length/4)*4;
  const mesh=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,length)));
  const field=([offset,n],Type)=>new Type(buffer,start+offset,n);
  if(mesh.batches){
    for(const batch of mesh.batches){
      batch.indices=field(batch.indices,Uint32Array);
      for(const a of Object.values(batch.attributes))a.values=field(a.values,a.integer?Int32Array:Float32Array);
    }
  }else{
    for(const key of ['positions','normals','colors','emissiveColors'])mesh[key]=field(mesh[key],Float32Array);
    mesh.indices=field(mesh.indices,Uint32Array);
  }
  return mesh;
}
