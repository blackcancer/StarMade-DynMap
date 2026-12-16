import {unpackMesh} from './mesh-wire.js';
/** Bounded async transfers with shared promises, retryable failures and an LRU cache. */
export class ModelQueue {
  constructor({ fetcher = (...args) => fetch(...args), sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)), maxConcurrent = 2, maxCached = 72, attempts = 60 } = {}) {
    this.fetcher = fetcher; this.sleep = sleep; this.maxConcurrent = maxConcurrent; this.maxCached = maxCached; this.attempts = attempts;
    this.active = 0; this.pending = []; this.cache = new Map();
  }
  load(reference) {
    if (!this.cache.has(reference.name)) {
      const promise = new Promise((resolve, reject) => { this.pending.push({ reference, resolve, reject });
        this.pending.sort((a,b)=>b.reference.priority-a.reference.priority); });
      this.cache.set(reference.name, promise); this.pump();
    }
    const promise = this.cache.get(reference.name);
    this.cache.delete(reference.name); this.cache.set(reference.name, promise);
    return promise;
  }
  pump() {
    while (this.active < this.maxConcurrent && this.pending.length) {
      const task = this.pending.shift(); this.active++;
      this.fetchReady(task.reference).then(task.resolve, error => { this.cache.delete(task.reference.name); task.reject(error); })
        .finally(() => {
          this.active--;
          while (this.cache.size > this.maxCached) this.cache.delete(this.cache.keys().next().value);
          this.pump();
        });
    }
  }
  async fetchReady(reference) {
    for (let attempt = 0; attempt < this.attempts; attempt++) {
      const response = await this.fetcher(reference.url,reference);
      if (response.status === 202) { await this.sleep(reference.priority ? Math.min(1000,100*2**attempt) : 1000); continue; }
      if (!response.ok) throw new Error('Modèle indisponible');
      if(response.headers?.get('content-type')==='application/octet-stream'){
        return {revision:response.headers.get('x-mesh-revision'),mesh:unpackMesh(await response.arrayBuffer())};
      }
      return response.json();
    }
    throw new Error('Génération du modèle encore en cours');
  }
}
