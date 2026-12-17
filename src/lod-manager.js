import {unpackMesh} from './mesh-wire.js';
import {trimLods} from './maintenance.js';
import { npcPlan } from './map-view.js';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, watch } from 'node:fs';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { blueprintModelCatalog, entityModelCatalog } from './entity-model.js';

const compress=promisify(gzip);
async function stamp(filename){
  const {dev,ino,size,mtimeNs,ctimeNs}=await lstat(filename,{bigint:true});
  return [dev,ino,size,mtimeNs,ctimeNs].join(':');
}

const VERSION = 'dynmap-entity-native/8-decoder2.5.4-3d1.6.0';
const LEVELS = [0, 1, 2, 4];
const hash = value => createHash('sha256').update(value).digest('hex');

async function describe(files, extended) {
  const sources = [];
  for (const file of files.sort()) {
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > (extended ? 16 : 8) * 1024 * 1024) return null;
    sources.push({ path: file, hash: hash(await readFile(file)), ...(extended && info.size>8388608 ? {large:true} : {}) });
  }
  return sources;
}

// A worker owns one catalogue and one bounded segment cache for its lifetime.
function runGenerator(manager,entry,requested,output) {
  const recipe=entry.name.startsWith('terrain:') ? JSON.parse(entry.name.slice(8)) : null;
  const {definitions,runtime,adaptive}=manager;
  return new Promise((resolve,reject)=>{
    let worker=[...manager.generators].find(w=>!w.task);
    if(!worker){
      worker=new Worker(new URL('./lod-generator-worker.js',import.meta.url),{
        workerData:{definitions,runtime,adaptive,lowMemory:manager.lowMemory},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:manager.lowMemory?256:2560}
      });
      manager.generators.add(worker);
      worker.on('message',value=>{
        const task=worker.task;
        worker.task=null;
        if(manager.lowMemory)worker.idle=setTimeout(()=>{
          manager.generators.delete(worker);
          void worker.terminate();
        },manager.idleMs).unref();
        if(value.error)task.reject(new Error(value.error));
        else task.resolve(value);
      });
      worker.on('error',error=>{worker.failure=error;});
      worker.on('exit',code=>{
        clearTimeout(worker.idle);
        manager.generators.delete(worker);
        if(!worker.task)return;
        if(manager.closed)worker.task.resolve(null);
        else worker.task.reject(worker.failure ?? new Error('LOD generator exited '+code));
      });
    }
    clearTimeout(worker.idle);
    worker.task={resolve,reject};
    worker.postMessage({sources:entry.sources,recipe,requested,output});
  });
}

/** Watches source regions, generates immutable LOD snapshots, and serves only current revisions. */
export class EntityLodManager {
  constructor({ adaptive=false, lowMemory=false, worldDir, cacheDir, responseBudget=64*1024**2, budget=4*1024**3, intervalMs = 10000, resolve, runtime, definitions = [], onError = error => console.error('LOD generator:', error) }) {
    this.adaptive=adaptive;
    this.lowMemory=lowMemory;
    this.idleMs=10000;
    this.busy=new Set();
    this.worldDir = worldDir; this.resolve=resolve; this.runtime=runtime;
    this.definitions = definitions;
    this.responses=new Map();
    this.transfers=new Map();
    this.encoding=0;
    this.waiting=[];
    this.responseBytes=0;
    this.responseBudget=lowMemory?Math.min(responseBudget,16*1024**2):responseBudget;
    this.cacheDir = cacheDir;
    this.budget=budget;this.nextTrim=0;
    this.intervalMs = intervalMs;
    this.onError = onError;
    this.entries = new Map();
    this.watchers = new Map();
    this.queue = [];
    this.queued = new Set();
    this.running = false;
    this.active=new Set();
    this.closed = false;
    this.generators=new Set();
    this.scanPromise = null;
    this.debounce = null;
    this.timer = null;
    this.pumpPromise = null;
  }

  async start() {
    await mkdir(this.cacheDir, { recursive: true });
    await this.scan();
    this.timer = setInterval(() => this.scan().catch(this.onError), this.intervalMs);
  }

  async close() {
    this.closed = true;
    await Promise.all([...this.generators].map(worker=>worker.terminate()));
    clearInterval(this.timer);
    await Promise.allSettled([this.scanPromise]);
    clearTimeout(this.debounce);
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
    await Promise.allSettled([this.pumpPromise]);
  }

  scan() {
    if (this.closed) return Promise.resolve();
    if (!this.scanPromise) this.scanPromise = this.performScan().finally(() => { this.scanPromise = null; });
    return this.scanPromise;
  }

  async performScan() {
    const [actual, blueprints] = await Promise.all([entityModelCatalog(this.worldDir), blueprintModelCatalog(this.worldDir)]);
    const plans = await this.resolve?.(actual);
    const next = new Map();
    const links={...plans?.links};
    if (plans) {
      for (const [key,files] of plans.files) blueprints.set(key,files);
    }
    const aliases = new Map(), revisions=new Map();
    const paletteHash=hash(JSON.stringify([this.definitions, this.runtime?.sideNormals]));
    for (const [kind, catalog] of [['entity', actual], ['blueprint', blueprints]]) {
      for (const [name, files] of catalog) {
        const sources = await describe(files,name.startsWith('ref-'));
        if (!sources) continue;
        const key = `${kind}:${name}`;
        if (kind==='blueprint' && files.length) {
          const signature=JSON.stringify(sources);
          if(aliases.has(signature)){
            for(const uid of Object.keys(links)) if(links[uid]===name) links[uid]=aliases.get(signature);
            continue;
          }
          aliases.set(signature,name);
        }
        const revision = hash(JSON.stringify([VERSION,this.adaptive,paletteHash,
          files.length ? sources.map(source=>source.hash) : [key,"compact-terrain-v1"]]));
        const previous = this.entries.get(key);
        const entry = previous?.revision === revision && previous.sources.every((v,i)=>v.path===sources[i].path) ? previous : { key, kind, name, sources, revision, hashes:{}, target:4, priority:0, status: 'pending', error: null };
        entry.shared=false;
        if(revisions.has(revision)){
          revisions.get(revision).shared=true;
          entry.shared=true;
        }
        revisions.set(revision,entry);
        next.set(key, entry);
      }
    }
    this.links=plans && links;
    this.entries = next;
    this.reconcileWatchers(next);
    if(Date.now()>=this.nextTrim){
      this.nextTrim=Date.now()+3600000;
      const keep=new Set([...next.values()].map(entry=>this.cachePath(entry)));
      await trimLods(this.cacheDir,keep,this.budget).catch(this.onError);
    }
    for (const entry of next.values()) {
      if (entry.status === 'pending' && !this.active.has(entry) && !this.queued.has(entry.key)) {
        if (await this.validManifest(entry)) entry.status = 'ready';
        else this.enqueue(entry.key);
      }
      if (entry.status === 'error' && Date.now() >= entry.retryAt) {
        entry.status = 'pending'; this.enqueue(entry.key);
      }
    }
  }

  reconcileWatchers(entries) {
    const directories = new Set([path.join(this.worldDir, 'DATA'), path.join(this.worldDir, 'npcFactions')]);
    for (const entry of entries.values()) for (const source of entry.sources) directories.add(path.dirname(source.path));
    for (const [directory, watcher] of this.watchers) {
      if (!directories.has(directory)) { watcher.close(); this.watchers.delete(directory); }
    }
    for (const directory of directories) {
      if (this.watchers.has(directory)) continue;
      try {
        const watcher = watch(directory, () => {
          clearTimeout(this.debounce);
          this.debounce = setTimeout(() => this.scan().catch(this.onError), 150);
        });
        watcher.on('error', this.onError);
        this.watchers.set(directory, watcher);
      } catch { /* The periodic scan remains authoritative if a directory cannot be watched. */ }
    }
  }

  cachePath(entry) { return path.join(this.cacheDir, hash(VERSION), entry.revision); }

  async validManifest(entry) {
    try {
      const manifest = JSON.parse(await readFile(path.join(this.cachePath(entry), 'manifest.json'), 'utf8'));
      if(manifest.version!==VERSION || manifest.revision!==entry.revision)return false;
      const valid=level=>/^[a-f0-9]{64}$/.test(manifest.hashes[level]);
      if(!(this.adaptive?[4]:LEVELS).every(valid))return false;
      entry.hashes=manifest.hashes;
      return true;
    } catch { return false; }
  }

  enqueue(key) {
    if (this.closed || this.active.has(this.entries.get(key))) return;
    if(this.queued.has(key)){this.wake?.();return;}
    this.queued.add(key); this.queue.push(key);
    if (!this.running) this.pumpPromise = this.pump();
    else this.wake?.();
  }

  async pump() {
    if (this.running || this.closed) return;
    this.running=true;
    const jobs=new Set();
    while((this.queue.length || jobs.size) && !this.closed){
      // A single background job leaves a slot for a visible model.
      this.queue.sort((a,b)=>this.entries.get(b)?.priority-this.entries.get(a)?.priority);
      const key=this.queue.find(k=>{
        const e=this.entries.get(k);
        return !e || (!this.busy.has(e.revision) && (!jobs.size || (this.adaptive && !this.lowMemory && e.priority && jobs.size<2)));
      });
      if(key===undefined){
        await new Promise(resolve=>{this.wake=resolve;});
        this.wake=null;
        continue;
      }
      this.queue.splice(this.queue.indexOf(key),1);
      this.queued.delete(key);
      const entry=this.entries.get(key);
      if(!entry || entry.status!=='pending')continue;
      this.busy.add(entry.revision);
      this.active.add(entry);
      const job=this.processEntry(entry).finally(()=>{
        jobs.delete(job);
        this.busy.delete(entry.revision);
        this.active.delete(entry);
        this.wake?.();
      });
      jobs.add(job);
    }
    this.running=false;
    await Promise.all(jobs);
  }

  async processEntry(entry){
    const {key}=entry;
    try{
      if(entry.shared && !entry.wantBlocks && !entry.refresh && await this.validManifest(entry) && entry.hashes[entry.target]){
        entry.status='ready';
        return;
      }
      if(this.closed)return;
      entry.refresh=false;
      await this.generate(entry);
      if(this.closed || this.entries.get(key)!==entry)return;
      if(entry.hashes.blocks)entry.wantBlocks=false;
      if(this.adaptive && (entry.wantBlocks || !entry.hashes[entry.target])){
        this.active.delete(entry);
        this.enqueue(key);
      }else{
        entry.status='ready';
        entry.priority=0;
      }
    }catch(error){
      if(this.entries.get(key)===entry){
        entry.status='error';
        entry.error=error.message;
        entry.retryAt=Date.now()+30000;
      }
      this.onError(error);
    }
  }

  async generate(entry) {
    const requested=entry.wantBlocks && entry.hashes[4] ? ['blocks'] : this.adaptive ? [[4,2,1,0].find(level=>!entry.hashes[level]) ?? entry.target] : LEVELS;
    const output=Object.fromEntries(requested.map(level=>[level,path.join(this.cacheDir,`${level}.${randomUUID()}.tmp`)]));
    let directory;
    const hashes = {...entry.hashes};
    // Keep ownership of publication here. The worker writes the individual
    // buffers directly, without allocating a second copy of the complete hull.
    try{
      const result=await runGenerator(this,entry,requested,output);
      if (this.closed || this.entries.get(entry.key) !== entry) return;
      entry.reused=result.reused;
      directory=this.cachePath(entry);
      await mkdir(directory,{recursive:true});
      for (const level of requested) {
        hashes[level]=result.levels[level].digest;
        await rename(output[level],this.meshPath(directory,level));
      }
    }finally{
      await Promise.all(Object.values(output).map(file=>rm(file,{force:true})));
    }
    if (this.closed || this.entries.get(entry.key) !== entry) return;
    const current = await describe(entry.sources.map(source => source.path),entry.name.startsWith('ref-'));
    if (!current || current.some((source, index) => source.hash !== entry.sources[index].hash)) throw new Error('LOD source changed before cache publication');
    const temporary = path.join(directory, `manifest.${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify({ version: VERSION, revision: entry.revision, hashes }), { flag: 'wx' });
    await rename(temporary, path.join(directory, 'manifest.json'));
    entry.hashes=hashes;
  }

  catalog(readyOnly = false) {
    const uids = [], blueprints = [], revisions = {};
    let ready = 0, pending = 0, failed = 0;
    for (const entry of this.entries.values()) {
      if (readyOnly && entry.status !== 'ready' && !entry.hashes?.[4]) continue;
      (entry.kind === 'entity' ? uids : blueprints).push(entry.name);
      revisions[entry.key] = entry.revision;
      if (entry.status === 'ready') ready++;
      else if (entry.status === 'error') failed++;
      else pending++;
    }
    return { uids, blueprints, revisions, ready, pending, failed, links:this.links };
  }

  // Only HTTP transfers are cached. Callers of model() still receive an independent mesh.
  meshPath(directory,level){
    return path.join(directory,level+(this.adaptive?'.bin':'.json'));
  }

  async transfer(entry,level,encoded,directory,binary){
    const file=this.meshPath(directory,level);
    const manifestFile=path.join(directory,'manifest.json');
    const stamps=await Promise.all([stamp(file),stamp(manifestFile)]);
    const key=[entry.kind,entry.revision,level,encoded,binary,...stamps].join('/');
    const cached=this.responses.get(key);
    if(cached){
      this.responses.delete(key);
      this.responses.set(key,cached);
      return cached;
    }
    if(this.transfers.has(key))return this.transfers.get(key);
    const pending=this.encodeQueued(entry,level,encoded,file,manifestFile,binary);
    this.transfers.set(key,pending);
    try{
      const value=await pending;
      const size=value.bytes.length;
      if(size<=this.responseBudget){
        while(this.responseBytes+size>this.responseBudget){
          const oldest=this.responses.keys().next().value;
          this.responseBytes-=this.responses.get(oldest).bytes.length;
          this.responses.delete(oldest);
        }
        this.responses.set(key,value);
        this.responseBytes+=size;
      }
      return value;
    }finally{this.transfers.delete(key);}
  }

  // The pending promise is shared before the first read. Do not retain
  // a raw mesh and gzip scratch buffers for every simultaneous cache miss.
  async encodeQueued(...args){
    if(this.encoding<2)this.encoding++;
    else await new Promise(resolve=>this.waiting.push(resolve));
    try{return await this.encode(...args);}
    finally{
      const next=this.waiting.shift();
      if(next)next();
      else this.encoding--;
    }
  }

  async encode(entry,level,encoded,file,manifestFile,binary){
    const manifest=JSON.parse(await readFile(manifestFile,'utf8'));
    if(binary && encoded){
      const fingerprint=createHash('sha256'),chunks=[];
      const input=createReadStream(file,{highWaterMark:256*1024});
      input.on('data',chunk=>fingerprint.update(chunk));
      await pipeline(input,createGzip({level:1,chunkSize:65536}),async stream=>{
        for await(const chunk of stream)chunks.push(chunk);
      });
      const digest=fingerprint.digest('hex');
      if(manifest.revision!==entry.revision || digest!==manifest.hashes[level])throw Error('Invalid model snapshot');
      return {bytes:Buffer.concat(chunks),compressed:true,digest,revision:entry.revision};
    }
    const mesh=await readFile(file);
    if(manifest.revision!==entry.revision || hash(mesh)!==manifest.hashes[level])throw Error('Invalid model snapshot');
    if(binary){
      return {bytes:mesh,compressed:false,digest:manifest.hashes[level],revision:entry.revision};
    }
    const json=this.adaptive ? Buffer.from(JSON.stringify(unpackMesh(mesh.buffer.slice(mesh.byteOffset,mesh.byteOffset+mesh.length)),
      (_,v)=>ArrayBuffer.isView(v)?Array.from(v):v)) : mesh;
    const source=entry.name.startsWith('terrain:')?'procedural':entry.kind;
    const prefix=JSON.stringify({source,level,revision:entry.revision}).slice(0,-1)+',"mesh":';
    const bytes=Buffer.concat([Buffer.from(prefix),json,Buffer.from('}')]);
    if(encoded && bytes.length>1024)return {bytes:await compress(bytes,{level:1}),compressed:true};
    return {bytes,compressed:false};
  }

  async model(identity, level, encoded, binary=false, priority=1) {
    if (level!=='blocks' && !LEVELS.includes(level)) throw new RangeError('Invalid LOD level');
    const actual = this.entries.get(`entity:${identity.uid}`);
    const blueprint = this.links ? this.links[identity.uid] : npcPlan(identity);
    const entry = actual ?? (blueprint && this.entries.get(`blueprint:${blueprint}`));
    if (!entry) return { status: 404, body: { error: 'Entity model unavailable' } };
    if (entry.status === 'error' && !entry.hashes[level]) return { status: 503, body: { error: 'LOD generation failed' } };
    if(this.adaptive && !entry.hashes[level]){
      if(level==='blocks')entry.wantBlocks=true;
      else entry.target=Math.min(entry.target,level);
      entry.priority=Math.max(entry.priority,priority);
      entry.status='pending';
      this.enqueue(entry.key);
      return {status:202,body:{status:'generating',revision:entry.revision}};
    }
    if (!this.adaptive && entry.status !== 'ready') return { status: 202, body: { status: 'generating', revision: entry.revision } };
    try {
      const directory = this.cachePath(entry);
      if(encoded!==undefined)return {status:200,...await this.transfer(entry,level,encoded,directory,binary && this.adaptive)};
      const value=await this.encode(entry,level,false,this.meshPath(directory,level),path.join(directory,'manifest.json'));
      return {status:200,body:JSON.parse(value.bytes.toString())};
    } catch (error) {
      entry.refresh=true;
      if(level==='blocks')entry.wantBlocks=true;
      delete entry.hashes?.[level];
      entry.status = 'pending'; this.enqueue(entry.key);
      return { status: 202, body: { status: 'generating', revision: entry.revision } };
    }
  }
}
