import {unpackMesh} from './mesh-wire.js';
/** Bounded async transfers with shared promises, retryable failures and an LRU cache. */
export class ModelQueue {
  constructor({ fetcher = (...args) => fetch(...args), sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)), maxConcurrent = 2, maxCached = 72, maxBytes = 48*1024**2, attempts = 60 } = {}) {
    this.fetcher = fetcher; this.sleep = sleep; this.maxConcurrent = maxConcurrent; this.maxCached = maxCached; this.attempts = attempts;
    this.maxBytes=maxBytes;this.bytes=0;this.completed=new Map();
    this.active = 0; this.pending = []; this.cache = new Map();
  }
  load(reference) {
    if (!this.cache.has(reference.name)) {
      const promise = new Promise((resolve, reject) => { this.pending.push({ reference:{...reference}, resolve, reject });
        this.pending.sort((a,b)=>b.reference.priority-a.reference.priority); });
      this.cache.set(reference.name, promise); this.pump();
    }
    const promise = this.cache.get(reference.name);
    if(this.completed.has(reference.name)){
      const size=this.completed.get(reference.name);
      this.completed.delete(reference.name);
      this.completed.set(reference.name,size);
    }
    return promise;
  }
  pump() {
    while (this.active < this.maxConcurrent && this.pending.length) {
      const task = this.pending.shift(); this.active++;
      this.fetchReady(task.reference).then(value=>{
        const size=task.reference.binaryBytes??0;
        this.completed.set(task.reference.name,size);
        this.bytes+=size;
        while(this.completed.size>this.maxCached || this.bytes>this.maxBytes){
          const oldest=this.completed.keys().next().value;
          this.bytes-=this.completed.get(oldest);
          this.completed.delete(oldest);
          this.cache.delete(oldest);
        }
        task.resolve(value);
      }, error => { this.cache.delete(task.reference.name); task.reject(error); })
        .finally(() => {
          this.active--;
          this.pump();
        });
    }
  }
  async fetchReady(reference) {
    for (let attempt = 0; attempt < this.attempts; attempt++) {
      const response = await this.fetcher(reference.url,reference);
      if (response.status === 202) { await this.sleep(reference.priority ? Math.min(1000,100*2**attempt) : 1000); continue; }
      if(response.status===503 && response.headers?.get('retry-after')==='1'){
        await response.arrayBuffer();
        await this.sleep(1000);
        continue;
      }
      if (!response.ok) throw new Error('Modèle indisponible');
      if(response.headers?.get('content-type')==='application/octet-stream'){
        const buffer=await response.arrayBuffer();
        reference.binaryBytes=buffer.byteLength;
        return {revision:response.headers.get('x-mesh-revision'),mesh:response.headers.get('x-mesh-format')==='blocks1'?{blocks:buffer}:unpackMesh(buffer)};
      }
      return response.json();
    }
    throw new Error('Génération du modèle encore en cours');
  }
}
