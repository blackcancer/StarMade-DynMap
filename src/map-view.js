/** Shared display rules. Coordinates remain in sectors; local offsets use the configured game scale. */
export function category(entity) {
  if(entity.type==='player')return 'player';
  if ([0, 5, 17].includes(entity.type)) return 'ship';
  if ([1, 12, 18].includes(entity.type)) return 'station';
  if ([2, 8, 13, 14].includes(entity.type)) return 'planet';
  if ([3, 4, 6].includes(entity.type)) return 'asteroid';
  return 'other';
}
const names = { player:'Joueur', 0: 'Vaisseau', 1: 'Station', 2: 'Planète', 3: 'Astéroïde', 4: 'Roche', 5: 'Vaisseau', 6: 'Astéroïde', 7: 'Créature',
  8: 'Planète', 10: 'Astronaute', 11: 'PNJ', 12: 'Commerce', 13: 'Segment planétaire', 14: 'Noyau planétaire', 15: 'Trou noir', 16: 'Étoile', 17: 'Véhicule', 18: 'Station' };
export const typeName = entity => names[entity.type] ?? 'Entité';
export const systemOf = entity => ({ x: Math.floor(entity.x / 16), y: Math.floor(entity.y / 16), z: Math.floor(entity.z / 16) });
export const coordinateKey = item => `${item.x}:${item.y}:${item.z}`;
export const sameSystem = (entity, system) => coordinateKey(systemOf(entity)) === coordinateKey(system);
export const factionName = faction => ({ 0: 'Sans faction', '-10000000': 'Guilde marchande', '-9999999': 'Exilés', '-9999998': 'Récupérateurs' })[faction] ?? `Faction ${faction}`;
export function entityPosition(entity, sectorSize) {
  return ['x', 'y', 'z'].map((axis, index) => entity[axis] + (entity.local ? entity.local[index] / sectorSize : 0));
}
export function summarizeSystem(system, entities, sectors) {
  const members = entities.filter(entity => sameSystem(entity, system));
  const counts = { player:0, ship: 0, station: 0, planet: 0, asteroid: 0, other: 0 };
  for (const entity of members) counts[category(entity)]++;
  return { count: members.length, counts, sectors: sectors.filter(sector => sameSystem(sector, system)).length,
    factions: [...new Set(members.map(entity => entity.faction))] };
}
export function npcPlan(entity) {
  if (entity.dockedTo != null) return null;
  if (entity.name === 'Shop') return 'Trade Post';
  return /\b[BCT]\d{2,3}-\d{1,2}\b/.exec(entity.name)?.[0];
}
export function modelIdentity(entity, catalog) {
  if(entity.type==='player')return null;
  const actual = `entity:${entity.uid}`;
  if (catalog.revisions[actual]) return { key: actual, revision: catalog.revisions[actual] };
  const name = catalog.links ? catalog.links[entity.uid] : npcPlan(entity);
  if (!name) return null;
  const blueprint = `blueprint:${name}`;
  return catalog.revisions[blueprint] ? { key: blueprint, revision: catalog.revisions[blueprint] } : null;
}
/** Physical distance to the entity surface, with hysteresis in metres. */
export function modelLevel(distanceMetres, previous) {
  if (previous === 0 && distanceMetres < 300) return 0;
  if (previous === 1 && distanceMetres > 200 && distanceMetres < 1200) return 1;
  if (previous === 2 && distanceMetres > 800 && distanceMetres < 4800) return 2;
  if (previous === 4 && distanceMetres > 3200) return 4;
  return distanceMetres <= 250 ? 0 : distanceMetres <= 1000 ? 1 : distanceMetres <= 4000 ? 2 : 4;
}
export function physicalSpan(entity) {
  return entity.dimensions ? Math.max(...[0, 1, 2].map(axis => Math.abs(entity.dimensions[axis + 3] - entity.dimensions[axis]) * 32)) : 1;
}
/** All distances and model vertices use the same world conversion; no screen-size inflation. */
export const metresToSectors = (metres, sectorSize) => metres / sectorSize;

/** A map marker is a screen aid; it never changes the physical mesh scale. */
export function entityIconVisible(modelShown, projectedPixels, wasVisible) {
  if (!modelShown) return true;
  return projectedPixels < (wasVisible ? 32 : 24);
}
export const projectedSpan = (span, depth, height, fov) => span * height / (2 * Math.max(depth, Number.EPSILON) * Math.tan(fov * Math.PI / 360));
export const withinMapWindow = (item, center, radius) => ['x', 'y', 'z'].every(axis => Math.abs(item[axis] - center[axis]) <= radius);
/** Stream ahead of the camera with overlap, rather than fetching at every sector boundary. */
export const needsMapWindow = (center, loadedCenter) => !loadedCenter || !withinMapWindow(center, loadedCenter, 16);
export function mergeMapWindow(previous, incoming, center, key, complete) {
  const retained = previous.filter(item => withinMapWindow(item, center, 96) && (!complete || !withinMapWindow(item, center, 48)));
  return [...new Map([...retained, ...incoming].map(item => [key(item), item])).values()];
}

/** Quantize the orbit radius so rounding noise during rotation cannot regroup contacts. */
export const groupingRadius = distance => 2 ** (Math.round(Math.log2(distance / 24) * 2) / 2);

/** Null means icon only. Tiny nearby objects stay on the fine LOD until detail is readable. */
export function displayLevel(distance, pixels, previous, iconVisible) {
  if (entityIconVisible(true, pixels, iconVisible)) return null;
  const level = modelLevel(distance, previous);
  if (level === 0 && pixels < (previous === 0 ? 80 : 112)) return 1;
  return level;
}

/** A cell spans two radii. Only the half-cell nearest each boundary can overlap it. */
function buckets() {
  const cells=new Map();
  function add(key,item){
    const bin=cells.get(key);
    if(bin)bin.push(item);
    else cells.set(key,[item]);
  }
  return {cells,add};
}

// Hash collisions only add candidates. Distances below always use the original coordinates.
const cellKey=(x,y,z)=>Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791);
function membership(points,spacing,selected){
  const {cells,add}=buckets();
  const groups=[];
  const width=spacing>0?spacing*2:1;
  let focus;
  for(let i=0;i<points.length;i++){
    const p=points[i];
    if(p.id===selected){focus=[i];continue;}
    const z=p.z??0;
    const x0=Math.floor(p.x/width-.5),y0=Math.floor(p.y/width-.5),z0=Math.floor(z/width-.5);
    let first=i,match;
    for(let n=0;n<8;n++){
      const bin=cells.get(cellKey(x0+(n&1),y0+((n>>1)&1),z0+(n>>2)));
      if(!bin)continue;
      for(const group of bin){
        if(group[0]>=first)break;
        const a=points[group[0]];
        if(Math.hypot(a.x-p.x,a.y-p.y,(a.z??0)-z)<spacing){
          first=group[0];match=group;break;
        }
      }
    }
    if(match)match.push(i);
    else{
      const group=[i];
      groups.push(group);
      add(cellKey(Math.floor(p.x/width),Math.floor(p.y/width),Math.floor(z/width)),group);
    }
  }
  if(focus)groups.unshift(focus);
  return groups;
}

/** Keep only world membership between frames. Screen positions and in-view anchors change every frame. */
export function markerGroups(){
  let previous=[],radius,focus,groups;
  return (points,spacing,selected=null)=>{
    if(radius!==spacing || focus!==selected || previous.length!==points.length ||
       points.some((p,i)=>p.id!==previous[i].id || p.x!==previous[i].x || p.y!==previous[i].y || p.z!==previous[i].z)){
      groups=membership(points,spacing,selected);
      previous=points.map(({id,x,y,z})=>({id,x,y,z}));
      radius=spacing;focus=selected;
    }
    return groups.map(group=>group.map(i=>points[i]));
  };
}

export function groupMarkers(points,spacing,selected=null){
  return membership(points,spacing,selected).map(group=>group.map(i=>points[i]));
}

/** Index already placed buttons. The largest collision radius is 46 CSS pixels. */
export function screenGrid(){
  const {cells,add}=buckets();
  return {
    add(x,y){add(cellKey(Math.floor(x/92),Math.floor(y/92),0),{x,y});},
    near(x,y,radius){
      const left=Math.floor(x/92-.5),top=Math.floor(y/92-.5);
      for(let n=0;n<4;n++){
        const bin=cells.get(cellKey(left+(n&1),top+(n>>1),0));
        if(bin && bin.some(p=>Math.hypot(x-p.x,y-p.y)<radius))return true;
      }
      return false;
    }
  };
}
