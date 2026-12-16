// A segment contains exactly 32³ cells at the finest preview level. Keep
// occupancy in row-major order, including a one-cell halo from adjacent grids.
export function previewGrid(segment,cellSize,palette){
  const n=32/cellSize, pitch=n+2;
  const cells=new Uint16Array(pitch**3);
  const counts=new Uint16Array(8192);
  const types=new Uint16Array(cellSize**3);
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  let cellCount=0,sourceBlockCount=0;
  const origin=[segment.x-16,segment.y-16,segment.z-16];
  for(let z=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    let distinct=0;
    for(let dz=0;dz<cellSize;dz++)for(let dy=0;dy<cellSize;dy++){
      const start=(x+y*32+z*1024)*cellSize+dy*32+dz*1024;
      for(let dx=0;dx<cellSize;dx++){
        const type=segment.words ? segment.words[start+dx]&8191 : segment.blocks[start+dx]?.type;
        if(!type)continue;
        if(!counts[type]++)types[distinct++]=type;
        sourceBlockCount++;
      }
    }
    if(!distinct)continue;
    let best=types[0];
    for(let i=1;i<distinct;i++){
      const id=types[i];
      // The SDK breaks a tie by the lexicographic material key (type string).
      if(counts[id]>counts[best] || (counts[id]===counts[best] && (id+'"')<(best+'"')))best=id;
    }
    for(let i=0;i<distinct;i++)counts[types[i]]=0;
    cells[x+1+(y+1)*pitch+(z+1)*pitch*pitch]=best;
    cellCount++;
    const xyz=[x,y,z];
    for(let i=0;i<3;i++){
      min[i]=Math.min(min[i],origin[i]+xyz[i]*cellSize-.5);
      max[i]=Math.max(max[i],origin[i]+(xyz[i]+1)*cellSize-.5);
    }
  }
  return {cells,origin,palette,n,pitch,cellSize,cellCount,sourceBlockCount,bounds:cellCount?{min,max}:null};
}

export function previewMesh(grid,adjacent){
  const {cells,origin,palette,n,pitch,cellSize,cellCount,sourceBlockCount,bounds}=grid;
  const positions=[],normals=[],colors=[],emissiveColors=[],indices=[];
  const stride=[1,pitch,pitch*pitch],mask=new Uint16Array(n*n);
  const base=1+pitch+pitch*pitch;
  const gray=[.5,.5,.5];
  for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
    const a=(axis+1)%3,b=(axis+2)%3;
    const neighbor=adjacent[axis*2+Number(sign<0)];
    const end=sign===1?n-1:0;
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const index=base+i*stride[a]+j*stride[b];
      cells[index+(end+sign)*stride[axis]]=neighbor?.cells[index+(n-1-end)*stride[axis]]??0;
    }
    for(let plane=0;plane<n;plane++){
      let any=false;
      for(let v=0;v<n;v++)for(let u=0;u<n;u++){
        const index=base+plane*stride[axis]+u*stride[a]+v*stride[b];
        const id=cells[index];
        if(id && !cells[index+sign*stride[axis]]){
          mask[u+n*v]=id;
          any=true;
        }
      }
      if(!any)continue;
      for(let v=0;v<n;v++)for(let u=0;u<n;u++){
        const start=u+n*v,id=mask[start];
        if(!id)continue;
        let width=1,height=1;
        while(u+width<n && mask[start+width]===id)width++;
        extend:while(v+height<n){
          for(let i=0;i<width;i++)if(mask[start+height*n+i]!==id)break extend;
          height++;
        }
        for(let j=0;j<height;j++)mask.fill(0,start+j*n,start+j*n+width);
        const first=positions.length/3,normal=[0,0,0],point=[0,0,0];
        normal[axis]=sign;
        point[axis]=origin[axis]+(plane+Number(sign>0))*cellSize-.5;
        const color=palette(id)?.color??gray;
        for(let k=0;k<4;k++){
          point[a]=origin[a]+(u+((k===1||k===2)?width:0))*cellSize-.5;
          point[b]=origin[b]+(v+(k>=2?height:0))*cellSize-.5;
          positions.push(...point);normals.push(...normal);colors.push(...color);emissiveColors.push(0,0,0);
        }
        if(sign===1)indices.push(first,first+1,first+2,first,first+2,first+3);
        else indices.push(first,first+2,first+1,first,first+3,first+2);
      }
    }
  }
  return {cellSize,positions,normals,colors,emissiveColors,indices,bounds,sourceBlockCount,cellCount,
    quadCount:positions.length/12,triangleCount:indices.length/3,maxVoxelDisplacement:Math.sqrt(3)*(cellSize-1)};
}
