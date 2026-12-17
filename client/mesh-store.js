import {requestModel} from '../src/client-blocks.js';
// Only anonymous models explicitly marked public are persisted. A hit always
// requires a fresh authorized response for this entity, level and digest.
function transaction(db,mode,operation){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('meshes',mode);
    const request=operation(tx.objectStore('meshes'));
    tx.oncomplete=()=>resolve(request.result);
    tx.onabort=()=>reject(tx.error);
  });
}

export class MeshStore {
  async open(){
    this.connection??=new Promise((resolve,reject)=>{
      const request=indexedDB.open('dynmap-mesh-v1',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('meshes');
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    return this.connection;
  }
  async get(key){
    const db=await this.open();
    return transaction(db,'readonly',s=>s.get(key));
  }
  async put(key,value){
    const db=await this.open();
    // Ring slots bound storage to 32 x 4 MiB even on long-running maps.
    if(value.buffer.byteLength>4*1024**2)return;
    await transaction(db,'readwrite',s=>s.put(value,key));
  }
}

async function digest(buffer){
  const hash=await crypto.subtle.digest('SHA-256',buffer);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

export async function fetchMesh(fetcher,store,reference){
  const {url,name,priority}=reference;
  const request=url+'&format=mesh1&focus='+Number(priority===2);
  if(!globalThis.crypto?.subtle)return requestModel(fetcher,request,"bake");
  const key=Array.from(name).reduce((h,c)=>(Math.imul(h,31)+c.charCodeAt(0))>>>0,0)%32;
  const cached=await store.get(key).catch(()=>null);
  const match=cached?.name===name && await digest(cached.buffer)===cached.digest;
  const query=request+(match?'&cached='+cached.digest:'');
  const response=await requestModel(fetcher,query,"bake");
  // Drain pending responses before releasing the transfer slot.
  if(response.status===202)await response.arrayBuffer();
  if(response.status===204){
    if(!match || cached.digest!==response.headers.get('x-mesh-digest'))throw Error('Stale mesh');
    return new Response(cached.buffer,{headers:response.headers});
  }
  if(response.headers.get('x-mesh-public')==='1'){
    const buffer=await response.arrayBuffer();
    const expected=response.headers.get('x-mesh-digest');
    if(await digest(buffer)!==expected)throw Error('Invalid mesh');
    store.put(key,{name,buffer,digest:expected}).catch(()=>{});
    return new Response(buffer,{headers:response.headers});
  }
  return response;
}
