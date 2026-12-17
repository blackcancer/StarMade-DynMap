import {terrainCompression} from './forecasts.js';
import {networkView} from './network.js';
import {bookmarks,bookmarkScope} from './bookmarks.js';
import {starAuth} from './star-auth.js';
import {withinMapWindow,modelIdentity,coordinateKey,systemOf} from './map-view.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { parseViewport } from './map-data.js';
import { publicConfig } from './config.js';

const compress = promisify(gzip);
const staticFiles = new Map([['/', ['index.html', 'text/html; charset=utf-8']],
  ['/icons/player.svg',['icons/player.svg','image/svg+xml']],
  ['/icons/dynmap.svg', ['icons/dynmap.svg', 'image/svg+xml']],
  ['/blocks-worker.js',['blocks-worker.js','text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/app.bundle.js', ['app.bundle.js', 'text/javascript; charset=utf-8']]]);
for (const name of ['ship', 'station', 'asteroid', 'terranPlanet', 'sun', 'disc', 'shop', 'turret', 'unknown', 'atlas-ship', 'atlas-station', 'atlas-planet', 'atlas-asteroid', 'atlas-other']) {
  staticFiles.set(`/icons/${name}.png`, [`icons/${name}.png`, 'image/png']);
}
for (const name of ['shaders.json', 'blocks.json', 'pack.json', ...['t000', 't001', 't002', 't003', 'custom'].flatMap(name => [name + '.png', name + '_NRM.png']), 'overlays.png']) {
  staticFiles.set(`/render-assets/${name}`, [`render-assets/${name}`, name.endsWith('.json') ? 'text/plain; charset=utf-8' : 'image/png']);
}
const csp = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

/** Read-only map API. Only allowlisted game resources cross the HTTP boundary. */
export function createMapServer(data, lod, config, assets, adminKey = '', authenticate=starAuth(), generateTerrain) {
  const compressTerrain=terrainCompression(compress);
  const publicDir = config.publicDir;
  const server = createServer(async (request, response) => {
    const gzipAccepted=/\bgzip\b/.test(request.headers['accept-encoding'] ?? '');
    const send = async (status, body, type = 'application/json; charset=utf-8', cache = 'no-store', transfer) => {
      let bytes = transfer?.bytes ?? Buffer.from(type.startsWith('application/json') ? JSON.stringify(body) : body);
      const headers = { 'content-type': type, 'cache-control': cache, 'x-content-type-options': 'nosniff',
        "content-security-policy": config.embedded ? csp.replace("frame-ancestors 'none'","frame-ancestors 'self'") : csp, 'referrer-policy': 'no-referrer', vary: 'Accept-Encoding' };
      if(transfer?.digest){
        headers['x-mesh-digest']=transfer.digest;
        headers['x-mesh-revision']=transfer.revision;
        if(transfer.blocks)headers['x-mesh-format']='blocks1';
        if(transfer.persist)headers['x-mesh-public']='1';
      }
      if(transfer?.compressed)headers['content-encoding']='gzip';
      else if (bytes.length > 1024 && gzipAccepted && !type.startsWith('image/')) {
        bytes = await compress(bytes); headers['content-encoding'] = 'gzip';
      }
      headers['content-length'] = bytes.length;
      response.writeHead(status, headers); response.end(bytes);
    };

    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.method !== 'GET' && !(request.method==='POST' && ['/auth/login','/auth/logout','/api/bookmarks'].includes(url.pathname))) return send(405,{error:'Method not allowed'});
      const updates=url.pathname==='/api/updates';
      const since=url.searchParams.get('since');
      if(updates){
        parseViewport(url.searchParams);
        if(data.tracking.listeners.size>=512)return send(503,{error:'Too many subscribers'});
        await data.tracking.wait(since);
      }
      const account=await authenticate(url,request,response);
      if(!account)return;
      const auth = Buffer.from(request.headers.authorization ?? '');
      const expected = Buffer.from('Bearer ' + adminKey);
      const admin = account.admin===true || adminKey.length === 64 && auth.length === expected.length && timingSafeEqual(auth,expected);
      if (url.pathname === '/api/admin') return send(admin ? 200 : 401, {admin});
      const history=url.pathname.match(/^\/api\/history\/((?:player:)?\d{1,19})$/);
      if(history)return admin?send(200,data.tracking.movement.read(history[1])):send(403,{error:'Admin required'});
      const player=!admin && account.username && url.pathname.startsWith('/api/');
      const access=player ? await data.read('visibility',account.username) : null;
      if(url.pathname==='/api/session'||url.pathname==='/api/bookmarks'){
        const role=admin?'admin':access?'player':player?'unlinked':'guest';
        const sync=bookmarkScope(account,config.world,role);
        if(url.pathname==='/api/bookmarks'){
          try{return await bookmarks(request,sync,config.databaseCacheDir,send);}
          catch{return send(503,{error:'Bookmark storage unavailable'});}
        }
        return send(200,{enabled:account.enabled,profile:account.username?createHash('sha256').update(account.username).digest('hex'):undefined,role,sync});
      }
      if(url.pathname==='/api/saved-ship' || url.pathname==='/api/flight'){
        if(!access)return send(403,{error:'Linked player required'});
        if(url.pathname==='/api/flight')return send(200,await data.read('flight',access.playerId,access.uids));
        return send(200,await data.read('savedShip',account.username,access.uids));
      }
      const systems=access?.systems ?? new Set();
      const permitted=item=>!player || systems.has(coordinateKey(systemOf(item)));
      // NPC plans are shared by many units and cannot establish discovery.
      const published = entity => admin || (player ? permitted(entity) : Boolean(lod.catalog(true).revisions['entity:' + entity.uid]));
      const project = ({id,name,uid,x,y,z,type,local,faction,dimensions,live,lastSeen}, catalog) =>
        ({id,name:String(name).toLowerCase() === uid.toLowerCase() ? 'Entité '+id : name,x,y,z,type,local,faction,dimensions,...(lastSeen!=null?{lastSeen}:{live,modelRevision:modelIdentity({uid},catalog)?.revision})});
      const players=async()=>{
        if(!data.players||(!admin&&!access))return [];
        const list=await data.players();
        return admin?list:list.filter(p=>p.id==='player:'+access.playerId);
      };
      const withPlayers=async(result,view)=>{
        const list=await players();
        const matches=view.catalog?list:list.filter(p=>withinMapWindow(p,view,view.radius));
        return {...result,entities:[...result.entities,...matches]};
      };
      const publishList = result => {
        if (admin) return result;
        const catalog = lod.catalog(true);
        const {center,radius,viewport,sectors,truncated,snapshotAt,verifiedAt,updatedAt,databaseDegraded} = result;
        const entities = result.entities.filter(entity => player ? permitted(entity) : catalog.revisions['entity:' + entity.uid]).map(entity=>project(entity,catalog));
        return {center,radius,viewport,truncated,snapshotAt,verifiedAt,updatedAt,databaseDegraded,entities,
          sectors:sectors?.filter(permitted).map(({x,y,z,type})=>({x,y,z,type}))};
      };
      if(url.pathname==='/api/entities')return send(200,await withPlayers(publishList(await data.viewport({catalog:true},!admin)),{catalog:true}));
      if(updates){
        const {revision,live,journal}=data.tracking;
        const status={revision,snapshotAt:data.snapshot?.capturedAt};
        if(admin)Object.assign(status,{live,journal});
        if(since===revision)return send(200,status);
        const view=url.searchParams.get('catalog')==='1'?{catalog:true}:parseViewport(url.searchParams);
        const {entities,truncated}=await withPlayers(publishList(await data.viewport(view,!admin)),view);
        return send(200,{...status,entities,truncated});
      }
      if (url.pathname === '/api/health') {
        const ready = Boolean(data.query && !data.lastError);
        return send(ready ? 200 : 503, { status: ready ? 'ready' : 'unavailable' });
      }
      if (url.pathname === '/api/config') return send(200, publicConfig(config));
      if (url.pathname === '/api/home') return send(200, player ? {x:0,y:0,z:0} : await data.home(admin));
      if(url.pathname==='/api/network'){
        if(!admin&&!access)return send(403,{error:'Discovery required'});
        return send(200,networkView(await data.read('network'),access));
      }
      if (url.pathname === '/api/systems') {
        const result = await data.systems();
        return send(200, admin ? result : {systems:result.systems.filter(item=>!player || systems.has(coordinateKey(item))).map(({x,y,z,name,type,stars,faction,ownerName})=>({x,y,z,name,type,...(player?{stars,faction,ownerName}:{})}))});
      }
      if (url.pathname === '/api/search') {
        const q=url.searchParams.get('q');
        const result=publishList(await data.search(q,admin,player ? [...new Set([...(access?.uids??[]),...(data.tracking?.knownUids(systems)??[])])] : lod.catalog(true).uids));
        const names=(await players()).filter(p=>p.name.toLowerCase().includes(q.trim().toLowerCase()));
        return send(200,{...result,entities:[...names,...result.entities].slice(0,100)});
      }
      if (url.pathname === '/api/models/available') {
        const catalog = lod.catalog(true);
        return send(200, admin ? catalog : {ready:catalog.uids.length});
      }
      const modelAsset=url.pathname.match(/^\/block-models\/((?:[\w-]+\/){0,3}[\w-]+(?:\.mesh)?\.(?:json|scene|xml|material|png))$/);
      if(modelAsset){
        const result=await assets.model(modelAsset[1]);
        return result?send(200,result.bytes,result.type,'public, max-age=3600'):send(404,{error:'Unknown block model'});
      }
      const asset = url.pathname.match(/^\/assets\/([a-z][a-z0-9-]{0,63})$/);
      if (asset) {
        const result = await assets.read(asset[1]);
        return result ? send(200, result.bytes, result.type, 'public, max-age=3600') : send(404, { error: 'Asset not found' });
      }
      const model = url.pathname.match(/^\/api\/entity\/(\d{1,19})\/model$/);
      if (model) {
        const identity = player ? await data.entity(model[1]) : await data.modelIdentity(model[1]);
        if (!identity || !published(identity) || (!admin&&data.tracking?.hidden(model[1],identity.uid))) return send(404, { error: 'Entity not found' });
        const level=Number(url.searchParams.get('level') ?? 4);
        const blocks=url.searchParams.get('format')==='blocks1' ||
          (admin && level===0 && lod.adaptive && url.searchParams.get('client')==='blocks1');
        if(blocks && (!admin || level!==0 || !lod.adaptive))return send(403,{error:'Admin native models only'});
        const binary=blocks || url.searchParams.get('format')==='mesh1';
        const priority=url.searchParams.get('focus')==='1'?2:1;
        const result=await lod.model(identity,blocks?'blocks':level,gzipAccepted,binary,priority);
        if(result.digest){
          const persist=!admin && !player;
          if(persist && url.searchParams.get('cached')===result.digest){
            return send(204,Buffer.alloc(0),'application/octet-stream',undefined,{digest:result.digest,revision:result.revision,persist});
          }
          return send(200,null,'application/octet-stream',undefined,{...result,persist,blocks});
        }
        return send(result.status,result.body,undefined,undefined,result);
      }
      if (url.pathname === '/api/map' || url.pathname === '/api/terrain') {
        const view=parseViewport(url.searchParams);
        const terrain=url.pathname==='/api/terrain';
        if(terrain && (!(admin || access) || !permitted(view)))return send(404,{error:'Unknown sector'});
        if(terrain) view.radius=1;
        if((admin || access) && (terrain || url.searchParams.get('forecasts')==='1'))view.forecasts=true;
        const map=await data.viewport(view,!admin);
        const result=publishList(map);
        if(map.forecasts)result.forecasts=map.forecasts.filter(permitted);
        if(!terrain)return send(200,await withPlayers(result,view));
        const item=result.forecasts?.find(p=>coordinateKey(p)===coordinateKey(view));
        if(!item || ![1,2,7].includes(item.kind))return send(404,{error:'Unknown sector'});
        const recipe=admin && item.kind===2 && url.searchParams.get('client')==='planet2';
        const bytes=await generateTerrain(recipe?{...item,recipe:true}:item);
        if(!bytes)return send(202,{pending:true});
        if(gzipAccepted && bytes.length>1024){
          return send(200,null,'application/octet-stream',undefined,{bytes:await compressTerrain(bytes),compressed:true});
        }
        return send(200,bytes,'application/octet-stream');
      }
      const character=url.pathname.match(/^\/api\/entity\/(player:\d{1,19})$/);
      if(character){
        const p=(await players()).find(item=>item.id===character[1]);
        return p?send(200,p):send(404,{error:'Entity not found'});
      }
      const detail = url.pathname.match(/^\/api\/entity\/(\d{1,19})$/);
      if (detail) {
        const entity = await data.entity(detail[1],!admin);
        if (!entity || !published(entity)) return send(404, { error: 'Entity not found' });
        return send(200, admin ? entity : project(entity,lod.catalog(true)));
      }
      const staticFile = staticFiles.get(url.pathname);
      if (staticFile) return send(200, await readFile(path.join(publicDir, staticFile[0])), staticFile[1], 'no-cache');
      return send(404, { error: 'Not found' });
    } catch (error) {
      if (error instanceof RangeError) return send(400, { error: error.message });
      console.error('Map request failed:', error);
      return send(503, { error: 'Map data unavailable' });
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return server;
}
