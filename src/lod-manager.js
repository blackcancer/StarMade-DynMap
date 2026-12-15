import {trimLods} from './maintenance.js';
import { npcPlan } from './map-view.js';
import { createHash, randomUUID } from 'node:crypto';
import { watch } from 'node:fs';
import { lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { blueprintModelCatalog, entityModelCatalog } from './entity-model.js';

const compress=promisify(gzip);
async function stamp(filename){
  const {dev,ino,size,mtimeNs,ctimeNs}=await lstat(filename,{bigint:true});
  return [dev,ino,size,mtimeNs,ctimeNs].join(':');
}

const VERSION = 'dynmap-entity-native/5-decoder2.5.2-3d1.4.2';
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

function runGenerator(manager,sources, definitions, recipe, runtime) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./lod-generator-worker.js', import.meta.url), { workerData: { sources, definitions, recipe, runtime }, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 2560 } });
    manager.generators.add(worker);
    worker.once('message', value => value.error ? reject(new Error(value.error)) : resolve(value.levels));
    worker.once('error', reject);
    worker.once('exit', code => {
      manager.generators.delete(worker);
      if(manager.closed)resolve(null);
      else reject(new Error(`LOD generator exited ${code} before producing geometry`));
    });
  });
}

/** Watches source regions, generates immutable LOD snapshots, and serves only current revisions. */
export class EntityLodManager {
  constructor({ worldDir, cacheDir, responseBudget=64*1024**2, budget=4*1024**3, intervalMs = 10000, resolve, runtime, definitions = [], onError = error => console.error('LOD generator:', error) }) {
    this.worldDir = worldDir; this.resolve=resolve; this.runtime=runtime;
    this.definitions = definitions;
    this.responses=new Map();
    this.transfers=new Map();
    this.responseBytes=0;
    this.responseBudget=responseBudget;
    this.cacheDir = cacheDir;
    this.budget=budget;this.nextTrim=0;
    this.intervalMs = intervalMs;
    this.onError = onError;
    this.entries = new Map();
    this.watchers = new Map();
    this.queue = [];
    this.queued = new Set();
    this.running = false;
    this.activeEntry = null;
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
    const aliases = new Map();
    const paletteHash=hash(JSON.stringify(this.definitions));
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
        const revision = hash(JSON.stringify([VERSION, paletteHash, key, sources]));
        const previous = this.entries.get(key);
        const entry = previous?.revision === revision ? previous : { key, kind, name, sources, revision, status: 'pending', error: null };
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
      if (entry.status === 'pending' && entry !== this.activeEntry && !this.queued.has(entry.key)) {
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

  cachePath(entry) { return path.join(this.cacheDir, hash(entry.key), entry.revision); }

  async validManifest(entry) {
    try {
      const manifest = JSON.parse(await readFile(path.join(this.cachePath(entry), 'manifest.json'), 'utf8'));
      return manifest.version === VERSION && manifest.revision === entry.revision && LEVELS.every(level => /^[a-f0-9]{64}$/.test(manifest.hashes[level]));
    } catch { return false; }
  }

  enqueue(key) {
    if (this.closed || this.queued.has(key) || this.entries.get(key) === this.activeEntry) return;
    this.queued.add(key); this.queue.push(key);
    if (!this.running) this.pumpPromise = this.pump();
  }

  async pump() {
    if (this.running || this.closed) return;
    this.running = true;
    while (this.queue.length && !this.closed) {
      const key = this.queue.shift();
      this.queued.delete(key);
      const entry = this.entries.get(key);
      if (!entry || entry.status !== 'pending') continue;
      this.activeEntry = entry;
      try {
        await this.generate(entry);
        if (!this.closed && this.entries.get(key) === entry) entry.status = 'ready';
      } catch (error) {
        if (this.entries.get(key) === entry) { entry.status = 'error'; entry.error = error.message; entry.retryAt = Date.now() + 30000; }
        this.onError(error);
      } finally {
        this.activeEntry = null;
      }
    }
    this.running = false;
  }

  async generate(entry) {
    const levels = await runGenerator(this,entry.sources, this.definitions, entry.name.startsWith('terrain:') ? JSON.parse(entry.name.slice(8)) : null,this.runtime);
    if (this.closed || this.entries.get(entry.key) !== entry) return;
    const directory = this.cachePath(entry);
    await mkdir(directory, { recursive: true });
    const hashes = {};
    for (const level of LEVELS) {
      const {body,digest} = levels[level];
      hashes[level] = digest;
      const temporary = path.join(directory, `${level}.${randomUUID()}.tmp`);
      await writeFile(temporary, body, { flag: 'wx' });
      await rename(temporary, path.join(directory, `${level}.json`));
    }
    if (this.closed || this.entries.get(entry.key) !== entry) return;
    const current = await describe(entry.sources.map(source => source.path),entry.name.startsWith('ref-'));
    if (!current || current.some((source, index) => source.hash !== entry.sources[index].hash)) throw new Error('LOD source changed before cache publication');
    const temporary = path.join(directory, `manifest.${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify({ version: VERSION, revision: entry.revision, hashes }), { flag: 'wx' });
    await rename(temporary, path.join(directory, 'manifest.json'));
  }

  catalog(readyOnly = false) {
    const uids = [], blueprints = [], revisions = {};
    let ready = 0, pending = 0, failed = 0;
    for (const entry of this.entries.values()) {
      if (readyOnly && entry.status !== 'ready') continue;
      (entry.kind === 'entity' ? uids : blueprints).push(entry.name);
      revisions[entry.key] = entry.revision;
      if (entry.status === 'ready') ready++;
      else if (entry.status === 'error') failed++;
      else pending++;
    }
    return { uids, blueprints, revisions, ready, pending, failed, links:this.links };
  }

  // Only HTTP transfers are cached. Callers of model() still receive an independent mesh.
  async transfer(entry,level,encoded,directory){
    const file=path.join(directory,level+'.json');
    const manifestFile=path.join(directory,'manifest.json');
    const stamps=await Promise.all([stamp(file),stamp(manifestFile)]);
    const key=[entry.revision,level,encoded,...stamps].join('/');
    const cached=this.responses.get(key);
    if(cached){
      this.responses.delete(key);
      this.responses.set(key,cached);
      return cached;
    }
    if(this.transfers.has(key))return this.transfers.get(key);
    const pending=this.encode(entry,level,encoded,file,manifestFile);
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

  async encode(entry,level,encoded,file,manifestFile){
    const manifest=JSON.parse(await readFile(manifestFile,'utf8'));
    const mesh=await readFile(file);
    if(manifest.revision!==entry.revision || hash(mesh)!==manifest.hashes[level])throw Error('Invalid model snapshot');
    // The generator already serialized the mesh. Keep its verified JSON byte for byte.
    const source=entry.name.startsWith('terrain:')?'procedural':entry.kind;
    const prefix=JSON.stringify({source,level,revision:entry.revision}).slice(0,-1)+',"mesh":';
    const bytes=Buffer.concat([Buffer.from(prefix),mesh,Buffer.from('}')]);
    if(encoded && bytes.length>1024)return {bytes:await compress(bytes,{level:1}),compressed:true};
    return {bytes,compressed:false};
  }

  async model(identity, level, encoded) {
    if (!LEVELS.includes(level)) throw new RangeError('Invalid LOD level');
    const actual = this.entries.get(`entity:${identity.uid}`);
    const blueprint = this.links ? this.links[identity.uid] : npcPlan(identity);
    const entry = actual ?? (blueprint && this.entries.get(`blueprint:${blueprint}`));
    if (!entry) return { status: 404, body: { error: 'Entity model unavailable' } };
    if (entry.status === 'error') return { status: 503, body: { error: 'LOD generation failed' } };
    if (entry.status !== 'ready') return { status: 202, body: { status: 'generating', revision: entry.revision } };
    try {
      const directory = this.cachePath(entry);
      if(encoded!==undefined)return {status:200,...await this.transfer(entry,level,encoded,directory)};
      const value=await this.encode(entry,level,false,path.join(directory,level+'.json'),path.join(directory,'manifest.json'));
      return {status:200,body:JSON.parse(value.bytes.toString())};
    } catch (error) {
      entry.status = 'pending'; this.enqueue(entry.key);
      return { status: 202, body: { status: 'generating', revision: entry.revision } };
    }
  }
}
