// Detached views belong to one marker and one source revision. Shared
// blueprint buffers must not share transforms or light uniforms.
export class ViewCache {
  entries=new Map();
  bytes=0;
  constructor(limit=192*1024**2){this.limit=limit;}
  remove(view,dispose){
    const entry=this.entries.get(view);
    this.entries.delete(view);
    this.bytes-=entry.bytes;
    if(dispose)view.dispose();
    return entry;
  }
  forget(owner){
    for(const [view,item] of this.entries)if(item.owner===owner)this.remove(view,true);
  }
  park(owner){
    const {modelView:view,modelLevel:level,loaded:key,modelCenter:center,modelSpan:span}=owner;
    if(!view)return;
    owner.modelView=null;owner.loaded=null;
    if(owner.entity.terrain){view.dispose();return;}
    view.root.removeFromParent();
    view.suspend?.();
    const buffers=new Set();
    view.root.traverse(node=>{
      if(!node.geometry)return;
      for(const attr of Object.values(node.geometry.attributes))buffers.add(attr.array.buffer);
      if(node.geometry.index)buffers.add(node.geometry.index.array.buffer);
    });
    let bytes=level===0?1024**2:0;
    for(const buffer of buffers)bytes+=buffer.byteLength;
    this.entries.set(view,{owner,level,key,center,span,bytes,view});
    this.bytes+=bytes;
    while(this.entries.size>96||this.bytes>this.limit)this.remove(this.entries.keys().next().value,true);
  }
  restore(marker,prefix,wanted){
    const data=marker.userData;
    let best;
    for(const [view,item] of this.entries){
      if(item.owner!==data)continue;
      if(item.key!==prefix+item.level){this.remove(view,true);continue;}
      if(item.level===wanted){best=item;break;}
      if(!data.modelView&&item.level>wanted&&(!best||item.level<best.level))best=item;
    }
    if(!best)return;
    this.remove(best.view,false);
    this.park(data);
    marker.add(best.view.root);
    Object.assign(data,{modelView:best.view,loaded:best.key,modelCenter:best.center,modelSpan:best.span,modelLevel:best.level});
    return best.level;
  }
}
