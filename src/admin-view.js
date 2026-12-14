import {validSector} from './navigation.js';

const sector=p=>Array.isArray(p)&&p.length===3&&validSector({x:p[0],y:p[1],z:p[2]});
const list=(items,limit,validate)=>Array.isArray(items)&&items.length<=limit&&items.every(validate);

// Only visual data can cross the same-origin Admin bridge. No command handler.
export function adminView(view,world){
  return view?.world===world&&sector(view.pos)&&[1,16,256].includes(view.size)&&
    list(view.route,77,sector)&&list(view.zones,256,pair=>Array.isArray(pair)&&pair.length===2&&pair.every(sector))&&
    list(view.dots,10000,sector)&&list(view.weights,view.dots.length,n=>Number.isSafeInteger(n)&&n>0)&&
    view.weights.length===view.dots.length&&list(view.protectedSectors,10000,sector);
}
