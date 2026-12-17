import path from 'node:path';
import {Tracking} from './tracking.js';
import { rm } from 'node:fs/promises';
import { MapData } from './map-data.js';
import { databaseStamp, captureDatabase } from './database-snapshot.js';

/** Switch readers atomically after recovery and validation of a fresh private snapshot. */
export class LiveMapData {
  constructor(starmadeDir, world, { cacheDir, refreshMs, feedDir=starmadeDir, Data = MapData, stamp = databaseStamp, capture = captureDatabase, onError = error => console.error('Database refresh:', error.message) }) {
    this.feedDir=feedDir; this.starmadeDir = starmadeDir; this.world = world; this.cacheDir = cacheDir; this.refreshMs = refreshMs;
    this.Data = Data; this.stamp = stamp; this.capture = capture; this.onError = onError;
    this.current = null; this.snapshot = null; this.refreshPromise = null; this.timer = null; this.closed = false; this.readers = new Map();
    this.lastError = false;
    this.verifiedAt = null;
    this.inflight=new WeakMap();
    this.tracking=new Tracking(()=>this.invalidate());
  }
  // Coalesce bursts without postponing refresh indefinitely. A commit arriving
  // during recovery always gets a subsequent read.
  invalidate(){
    if(this.closed || this.pending)return;
    this.pending=setTimeout(async()=>{
      await Promise.allSettled([this.refreshPromise]);
      this.pending=null;
      await this.refresh().catch(this.onError);
    },500);
  }
  get query() { return this.current?.query ?? null; }
  async open() {
    await this.refresh();
    await this.tracking.restore(path.join(this.cacheDir,'contacts-'+this.world+'.json'),this.world);
    this.tracking.start(this.starmadeDir,this.world,this.feedDir);
    this.timer = setInterval(() => this.refresh().catch(this.onError), this.refreshMs);
  }
  refresh() {
    if (this.closed) return Promise.resolve();
    if (!this.refreshPromise) this.refreshPromise = this.replaceSnapshot().catch(error => { this.lastError = true; throw error; }).finally(() => { this.refreshPromise = null; });
    return this.refreshPromise;
  }
  async replaceSnapshot() {
    const source = await this.stamp(this.starmadeDir, this.world);
    if (source.identity === this.snapshot?.identity) { this.lastError = false; this.verifiedAt = new Date().toISOString(); return; }
    const snapshot = await this.capture(this.starmadeDir, this.world, this.cacheDir);
    const data = new this.Data(snapshot.directory, this.world, false);
    try {
      await data.open();
      await data.home(); // Prove recovery and map queries work before switching readers.
    } catch (error) {
      this.lastError = true; await data.close(); await rm(snapshot.directory, { recursive: true, force: true }); throw error;
    }
    if (this.closed) { await data.close(); await rm(snapshot.directory, { recursive: true, force: true }); return; }
    data.starmadeDir = this.starmadeDir;
    data.tracking=this.tracking;
    data.feedDir=this.feedDir;
    const old = this.current, oldSnapshot = this.snapshot;
    this.current = data; this.snapshot = snapshot; this.lastError = false;
    this.verifiedAt = new Date().toISOString();
    this.tracking.notify();
    if (old) await this.retire(old, oldSnapshot);
  }
  async retire(data, snapshot) {
    const readers = this.readers.get(data);
    if (readers) await Promise.allSettled([...readers]);
    await data.close(); await rm(snapshot.directory, { recursive: true, force: true });
  }
  async read(method, ...args) {
    const data = this.current, snapshot = this.snapshot;
    if (!data) throw new Error('Map database unavailable');
    const pending = data[method](...args);
    let readers = this.readers.get(data);
    if (!readers) { readers = new Set(); this.readers.set(data, readers); }
    readers.add(pending);
    try {
      const result = await pending;
      return method === 'viewport' ? { ...result, snapshotAt: snapshot.capturedAt, verifiedAt: this.verifiedAt, databaseDegraded: this.lastError } : result;
    } finally { readers.delete(pending); if (!readers.size) this.readers.delete(data); }
  }
  // Share database work only until the query settles. Projection and
  // authorization still run separately for each HTTP request.
  share(method,...args){
    const reader=this.current;
    if(!reader)return this.read(method,...args);
    let jobs=this.inflight.get(reader);
    if(!jobs){jobs=new Map();this.inflight.set(reader,jobs);}
    const key=JSON.stringify([method,this.tracking.revision,...args]);
    if(!jobs.has(key))jobs.set(key,this.read(method,...args).finally(()=>jobs.delete(key)));
    return jobs.get(key);
  }
  home(admin) { return this.read('home',admin); }
  viewport(view,restricted) { return this.share('viewport',view,restricted); }
  players() { return this.share('players'); }
  systems() { return this.share('systems'); }
  search(text, includeUid, visible) { return this.read('search', text, includeUid, visible); }
  entity(id,restricted) { return this.read('entity', id,restricted); }
  modelIdentity(id) { return this.share('modelIdentity',id); }
  async close() {
    this.closed = true; clearInterval(this.timer);clearTimeout(this.pending);
    await this.tracking.close();
    await Promise.allSettled([this.refreshPromise]);
    if (this.current) { await this.retire(this.current, this.snapshot); this.current = null; }
  }
}
