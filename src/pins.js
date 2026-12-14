import {coordinateKey} from './map-view.js';

const byKey=items=>new Map(items.map(item=>[coordinateKey(item),item]));
const equal=(a,b)=>['label','folder','note','color','x','y','z'].every(k=>a?.[k]===b?.[k]);

// A deletion is an edit too. Only concurrent edits of the same sector conflict.
export function mergePins(base,local,remote,choice='local'){
  const before=byKey(base),here=byKey(local),there=byKey(remote);
  const items=[],conflicts=[];
  for(const key of new Set([...here.keys(),...there.keys()])){
    const a=here.get(key),b=there.get(key),prior=before.get(key);
    let pin=a;
    if(equal(prior,a))pin=b;
    else if(!equal(prior,b)&&!equal(a,b)){
      conflicts.push({local:a,remote:b});
      if(choice==='remote')pin=b;
    }
    if(pin)items.push(pin);
  }
  return {items,conflicts};
}
