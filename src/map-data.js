import {readNetwork} from './network.js';
import {readLiveWorld} from '../node_modules/starmade-db/dist/sdk/LiveWorld.js';
import {playerContacts,playerFiles} from './players.js';
import {forecasts,stellarPositions} from './forecasts.js';
import {coordinateKey,systemOf,withinMapWindow} from './map-view.js';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseFactions, parsePlayerState, readFrom, parseSegmentControllerEntity, parseSegmentController, registerAllFactories } from 'starmade-decoder';

registerAllFactories();

const dockedToId = raw => raw == null || String(raw) === '-1' ? null : String(raw);

const MAX_RADIUS = 48;
const MAX_ROWS = 5000;

/** JDBC ARRAY values can be native arrays or the string ARRAY[...]. */
export function numericArray(raw, size) {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw.trim().replace(/^ARRAY\s*/i, '')) : raw;
    return Array.isArray(value) && value.length === size && value.every(item => typeof item === 'number' && Number.isFinite(item)) ? value : null;
  } catch { return null; }
}

/** Validate one map request before its coordinates reach a query. */
export function parseViewport(input) {
  const value = (key, fallback) => {
    const raw = input.get(key);
    if (raw === null) return fallback;
    if (!/^-?\d+$/.test(raw)) throw new RangeError(`Invalid ${key}`);
    const number = Number(raw);
    if (!Number.isSafeInteger(number) || Math.abs(number) > 1000000) throw new RangeError(`Invalid ${key}`);
    return number;
  };
  const x = value('x', 0), y = value('y', 0), z = value('z', 0), radius = value('radius', 24);
  if (radius < 1 || radius > MAX_RADIUS) throw new RangeError('Invalid radius');
  return { x, y, z, radius };
}

/** Convert JDBC column arrays into explicit map records. */
export function mapRows(sectors, entities) {
  return {
    sectors: sectors.map(([id, x, y, z, type, name, protection]) => ({ id: String(id), x, y, z, type, name: String(name ?? '').trim(), protection })),
    entities: entities.map(([id, uid, x, y, z, type, name, faction, local, dimensions, dockedTo]) => ({ id: String(id), uid: String(uid), x, y, z, type, name: String(name ?? '').trim(), faction,
      local: numericArray(local, 3), dimensions: numericArray(dimensions, 6), dockedTo: dockedToId(dockedTo) }))
  };
}

/** StarMade-DB supplies current positions; file data is added only on detail requests. */
export class MapData {
  constructor(starmadeDir, worldName = 'world0', readOnly = true) {
    this.starmadeDir = starmadeDir;
    this.worldName = worldName;
    this.readOnly = readOnly;
    this.manager = null;
    this.query = null;
  }

  async open() {
    const { HSQLManager, QueryExecutor } = await import('starmade-db/core');
    this.manager = new HSQLManager({
      starmadeDir: this.starmadeDir, worldName: this.worldName,
      connection: { readOnly: this.readOnly, maxConcurrentConnections: 2 },
      modules: { enableConnectionFactory: true, enableQueryValidation: true, enableParameterizedQueries: true,
        enableRelationshipAnalysis: false, enableAdvancedCaching: false, enableMetricsCollection: false, enableAutoReconnection: false },
      logging: { enableConsole: false, enableFile: false }
    });
    await this.manager.initialize();
    this.query = new QueryExecutor();
    await this.query.initialize(this.manager);
    this.manager.registerModule(this.query);
  }

  async close() {
    if (this.manager) await this.manager.destroy();
    this.manager = null;
    this.query = null;
  }

  async records(sectors, rows,restricted) {
    const data = mapRows(sectors, rows);
    for(const entity of data.entities) if(entity.type===4) entity.type=13;
    const ambiguous = data.entities.filter(item => item.type === 1 || item.type === 2);
    if (ambiguous.length) {
      const files = new Set(await readdir(path.join(this.starmadeDir,'server-database',this.worldName)).catch(() => []));
      for (const item of ambiguous) {
        if (files.has(`ENTITY_SPACESTATION_${item.uid}.ent`)) item.type = 1;
        else if (files.has(`ENTITY_SHOP_${item.uid}.ent`)) item.type = 12;
      }
    }
    if(this.tracking)data.entities=data.entities.map(item=>restricted?this.tracking.contact(item):this.tracking.apply(item)).filter(Boolean);
    return data;
  }

  async viewport(view,restricted=false) {
    if(view.catalog){
      // Read the same immutable snapshot in ID order, preserving BIGINT keys.
      const all=[];
      let cursor='-1';
      for(;;){
        const {rows}=await this.query.executeParameterizedQuery(
          `SELECT ID,UID,X,Y,Z,TYPE,NAME,FACTION,LOCAL_POS,DIM,DOCKED_TO FROM ENTITIES WHERE ID > ? ORDER BY ID FETCH FIRST ${MAX_ROWS} ROWS ONLY`,[cursor]);
        all.push(...rows);
        if(rows.length<MAX_ROWS)break;
        cursor=String(rows.at(-1)[0]);
      }
      return this.records([],all,restricted);
    }
    const {x,y,z,radius}=view;
    const bounds = [x - radius, x + radius, y - radius, y + radius, z - radius, z + radius];
    const where = 'X BETWEEN ? AND ? AND Y BETWEEN ? AND ? AND Z BETWEEN ? AND ?';
    const moving=this.tracking?.ids(view,restricted)??[];
    const extra=moving.length ? ' OR ID IN ('+moving.map(()=>'?').join(',')+')' : '';
    const [sectors, entities] = await Promise.all([
      this.query.executeParameterizedQuery(`SELECT ID,X,Y,Z,TYPE,NAME,PROTECTION FROM SECTORS WHERE ${where} FETCH FIRST ${MAX_ROWS} ROWS ONLY`, bounds),
      this.query.executeParameterizedQuery(`SELECT ID,UID,X,Y,Z,TYPE,NAME,FACTION,LOCAL_POS,DIM,DOCKED_TO FROM ENTITIES WHERE (${where})${extra} ORDER BY ID FETCH FIRST ${MAX_ROWS} ROWS ONLY`, [...bounds,...moving])
    ]);
    const data=await this.records(sectors.rows,entities.rows,restricted);
    if(this.tracking)data.entities=data.entities.filter(item=>withinMapWindow(item,view,radius));
    const truncated=sectors.rows.length===MAX_ROWS || entities.rows.length===MAX_ROWS;
    if(view.forecasts && !truncated){
      const systems=await this.query.executeParameterizedQuery(
        `SELECT X,Y,Z,RAWTOHEX(INFOS) FROM SYSTEMS WHERE ${where}`,bounds.map(n=>Math.floor(n/16)));
      data.forecasts=forecasts(systems.rows,view,data.sectors,data.entities);
    }
    return {...data,center:{x,y,z},radius,truncated,updatedAt:new Date().toISOString()};
  }

  async players(){
    this.roster??=(await this.query.executeParameterizedQuery('SELECT ID,NAME,FACTION FROM PLAYERS ORDER BY ID',[])).rows;
    const now=Date.now();
    if(!this.characters||now-this.characters.at>5000)this.characters={at:now,positions:new Map()};
    if(!this.playerCache||this.playerCache.revision!==this.tracking.revision||now-this.playerCache.at>5000){
      const dir=path.join(this.starmadeDir,'server-database',this.worldName);
      this.playerCache={revision:this.tracking.revision,at:now,items:playerContacts(dir,this.roster,this.tracking,this.characters.positions)};
    }
    return this.playerCache.items;
  }

  async visibility(username) {
    const {rows}=await this.query.executeParameterizedQuery(
      'SELECT ID,FACTION FROM PLAYERS WHERE STARMADE_NAME = ?', [username]);
    if(rows.length!==1) return null;
    const [id,faction]=rows[0];
    const visible=await this.query.executeParameterizedQuery(
      'SELECT X,Y,Z FROM VISIBILITY WHERE ID = ?', [Number(faction)||id]);
    const systems=new Set(visible.rows.map(([x,y,z])=>coordinateKey({x,y,z})));
    const entities=await this.query.executeParameterizedQuery(
      'SELECT UID,X,Y,Z FROM ENTITIES WHERE EXISTS (SELECT 1 FROM VISIBILITY V WHERE V.ID = ? AND V.X=FLOOR(ENTITIES.X/16.0) AND V.Y=FLOOR(ENTITIES.Y/16.0) AND V.Z=FLOOR(ENTITIES.Z/16.0))',[Number(faction)||id]);
    const uids=entities.rows.filter(([,x,y,z])=>systems.has(coordinateKey(systemOf({x,y,z})))).map(([uid])=>uid);
    return {systems,uids,playerId:String(id),faction:Number(faction)};
  }

  async carrier(id,visible){
    const seen=new Set();
    while(!seen.has(id)){
      seen.add(id);
      const {rows}=await this.query.executeParameterizedQuery(
        'SELECT UID,DOCKED_TO,TYPE FROM ENTITIES WHERE ID = ?', [id]);
      if(!rows.length || !visible.includes(String(rows[0][0])) || this.tracking?.hidden(id,String(rows[0][0])))return null;
      const parent=dockedToId(rows[0][1]);
      if(!parent)return [0,5,17].includes(rows[0][2])?id:null;
      id=parent;
    }
    return null;
  }

  async flight(playerId,visible){
    try{
      const {rows,at}=await readLiveWorld({
        starmadeDir:this.feedDir??this.starmadeDir,worldName:this.worldName,
        kinds:['player'],ids:[playerId],staleMs:5000
      });
      const ship=rows[0]?.carrier;
      if(!ship||await this.carrier(ship.id,visible)!==ship.id)return null;
      const age=Date.now()-at;
      if(age<0||age>5000)return null;
      return {id:ship.id,sectors:ship.sectors,at};
    }catch{return null;}
  }

  // The saved last entry is not proof of control. Never search outside the
  // authenticated player's existing visibility or return the raw player tag.
  async savedShip(username,visible){
    const players=await this.query.executeParameterizedQuery(
      'SELECT NAME FROM PLAYERS WHERE STARMADE_NAME = ?', [username]);
    if(players.rows.length!==1)return null;
    const name=players.rows[0][0];
    if(!/^[\w .#-]{1,128}$/.test(name))return null;
    const files=await playerFiles(path.join(this.starmadeDir,'server-database',this.worldName));
    const filename=files.get('entity_playerstate_'+name.toLowerCase()+'.ent');
    if(!filename)return null;
    try{
      const meta=await stat(filename);
      if(meta.size>16*1024*1024)return null;
      const player=parsePlayerState(readFrom(await readFile(filename),{maxInputBytes:16*1024*1024}));
      const match=/^ENTITY_SHIP_(.+)$/.exec(player.lastEnteredEntity);
      if(!match || !visible.includes(match[1]))return null;
      const ships=await this.query.executeParameterizedQuery(
        'SELECT ID FROM ENTITIES WHERE UID = ? AND TYPE IN (0,5,17)',[match[1]]);
      if(ships.rows.length!==1)return null;
      const id=await this.carrier(String(ships.rows[0][0]),visible);
      return id?{id,savedAt:meta.mtime.toISOString()}:null;
    }catch{return null;}
  }

  async terrainRows() {
    return (await this.query.executeParameterizedQuery(
      'SELECT UID,TYPE,CAST(SEED AS VARCHAR(32)),GEN_ID,DIM FROM ENTITIES WHERE TYPE IN (1,3,4,6,8) AND TOUCHED = FALSE', [])).rows.map(([uid,type,seed,gen,dim])=>[uid,type,seed,gen,numericArray(dim,6)]);
  }

  async home(admin=false) {
    const result = await this.query.executeParameterizedQuery('SELECT X,Y,Z,ID,UID FROM ENTITIES ORDER BY ID LIMIT 1', []);
    const [a=0,b=0,c=0,id,uid]=result.rows[0]??[];
    const origin={x:a,y:b,z:c,id:String(id),uid};
    const {x,y,z}=this.tracking?((admin?this.tracking.apply(origin):this.tracking.contact(origin))??{x:0,y:0,z:0}):origin;
    return { x, y, z };
  }

  network(){
    return readNetwork(this.query,this.starmadeDir,this.worldName);
  }

  async systems() {
    const names=new Map();
    try{
      const file=path.join(this.starmadeDir,'server-database',this.worldName,'FACTIONS.fac');
      const factions=parseFactions(readFrom(await readFile(file),{maxInputBytes:16*1024*1024}));
      for(const faction of factions.factions)names.set(faction.id,faction.name);
    }catch{ /* Map ownership survives missing or unreadable display names. */ }
    const result = await this.query.executeParameterizedQuery(`SELECT ID,X,Y,Z,TYPE,NAME,OWNER_FACTION,RAWTOHEX(INFOS) FROM SYSTEMS ORDER BY ID FETCH FIRST ${MAX_ROWS} ROWS ONLY`, []);
    return { systems: result.rows.map(([id, x, y, z, type, name, faction, hex]) => ({ id: String(id), x, y, z, type, name: String(name ?? '').trim(), faction, ownerName:names.get(faction), stars:stellarPositions(x,y,z,type,hex) })),
      truncated: result.rows.length === MAX_ROWS };
  }

  async search(text, includeUid = true, visible = []) {
    if (typeof text !== 'string' || text.trim().length < 2 || text.length > 80) throw new RangeError('Search must contain 2 to 80 characters');
    const needle = `%${text.trim().toLowerCase().replace(/[!%_]/g, '!$&')}%`;
    if (!includeUid && !visible.length) return { entities: [], truncated: false };
    const condition = includeUid ? " OR LOWER(UID) LIKE ? ESCAPE '!'" : ` AND LOWER(TRIM(NAME)) <> LOWER(UID) AND UID IN (${visible.map(()=>'?').join(',')})`;
    const result = await this.query.executeParameterizedQuery(`SELECT ID,UID,X,Y,Z,TYPE,NAME,FACTION,LOCAL_POS,DIM,DOCKED_TO FROM ENTITIES WHERE LOWER(NAME) LIKE ? ESCAPE '!'${condition} ORDER BY NAME FETCH FIRST 100 ROWS ONLY`, includeUid ? [needle, needle] : [needle,...visible]);
    return { entities: (await this.records([], result.rows,!includeUid)).entities, truncated: result.rows.length === 100 };
  }

  async entity(id,restricted=false) {
    if (!/^\d{1,19}$/.test(id)) throw new RangeError('Invalid id');
    const result = await this.query.executeParameterizedQuery(
      'SELECT ID,UID,X,Y,Z,TYPE,NAME,FACTION,LOCAL_POS,DIM,DOCKED_TO FROM ENTITIES WHERE ID = ?', [id]);
    if (!result.rows.length) return null;
    const entity = (await this.records([], result.rows,restricted)).entities[0];
    if(!entity)return null;
    return { ...entity, file: await this.fileDetails(entity.uid) };
  }

  async modelIdentity(id) {
    if (!/^\d{1,19}$/.test(id)) throw new RangeError('Invalid id');
    const result = await this.query.executeParameterizedQuery('SELECT UID,NAME,DOCKED_TO FROM ENTITIES WHERE ID = ?', [id]);
    const [uid, name, dockedTo] = result.rows[0] ?? [];
    return uid ? { uid: String(uid), name: String(name ?? '').trim(), dockedTo: dockedToId(dockedTo) } : null;
  }

  async fileDetails(uid) {
    if (!/^[\w .\[\]#-]{1,128}$/.test(uid)) return null;
    const worldDir = path.join(this.starmadeDir, 'server-database', this.worldName);
    const files = await readdir(worldDir);
    const filename = files.find(name => name === `${uid}.ent` || name === `ENTITY_${uid}.ent` || name.endsWith(`_${uid}.ent`));
    if (!filename) return null;
    const filePath = path.join(worldDir, filename);
    const metadata = await stat(filePath);
    if (metadata.size > 16 * 1024 * 1024) return null;
    try {
      const root=readFrom(await readFile(filePath), {maxInputBytes:16*1024*1024});
      const decoded=parseSegmentController(root);
      let mass=null;
      try{mass=parseSegmentControllerEntity(root,filename).mass;}catch{ /* Older saves may contain only controller metadata. */ }
      return { mass, owner:decoded.currentOwner || decoded.owner, name: decoded.realName, creator: decoded.spawner, lastModifier: decoded.lastModifier,
        minPos: decoded.minPos ?? null, maxPos: decoded.maxPos ?? null, nonEmptySegments: decoded.nonEmptySegments,
        savedAt: metadata.mtime.toISOString() };
    } catch {
      return null;
    }
  }
}
