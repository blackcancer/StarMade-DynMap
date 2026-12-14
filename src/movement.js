const ttl=30*60*1000;
const key=row=>row.kind==='player'?'player:'+row.id:row.id;
export class Movement{
  tracks=new Map();
  start({type,at,epoch}){
    if(at<this.at)this.tracks.clear();
    if(type!=='delta'||epoch!==this.epoch){
      for(const track of this.tracks.values())track.cut=true;
    }
    this.epoch=epoch;
    this.at=at;
    if(!Number.isFinite(at))return;
    // Entries are ordered by last movement.
    for(const [id,track] of this.tracks){
      if(track.points.at(-1).at>at-ttl)break;
      this.tracks.delete(id);
    }
  }
  leave(row){
    const track=this.tracks.get(key(row));
    if(track)track.cut=true;
  }
  add(row){
    const player=row.kind==='player';
    if(!Number.isFinite(this.at)||(!player&&!row.uid.startsWith('ENTITY_SHIP_')))return;
    const id=key(row);
    let track=this.tracks.get(id);
    if(!track||track.uid!==row.uid)track={uid:row.uid,points:[],cut:true};
    const {points,cut}=track;
    const signature=JSON.stringify([row.sector,player?null:row.position]);
    if(!cut&&track.signature===signature)return;
    const point={at:this.at,sector:row.sector,start:cut};
    if(!player)point.local=row.position;
    points.push(point);
    if(points.length>256)points.shift();
    track.signature=signature;track.cut=false;
    this.tracks.delete(id);
    this.tracks.set(id,track);
    if(this.tracks.size>2048)this.tracks.delete(this.tracks.keys().next().value);
  }
  read(id,now=Date.now()){
    const points=this.tracks.get(id)?.points??[];
    return points.filter(p=>p.at>now-ttl).map((p,i)=>i?p:{...p,start:true});
  }
}
