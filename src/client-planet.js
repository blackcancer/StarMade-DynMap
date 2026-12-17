// Access decisions and sector discovery stay on the authorized terrain route.
export async function requestPlanet(fetcher,url){
  if(typeof Worker==='undefined')return fetcher(url);
  const response=await fetcher(url+'&client=planet2');
  if(response.status>=500)return fetcher(url);
  if(response.status!==200)return response;
  const bytes=await response.arrayBuffer();
  const header=new DataView(bytes).getUint32(0);
  if(header!==0x57473200 && header!==0x57473100)return new Response(bytes);
  const workers=[],timers=[];
  try{
    // Limit simultaneous CPU grids for large planets.
    const count=header===0x57473100?1:Math.min(
      JSON.parse(new TextDecoder().decode(bytes.slice(4))).radius>=128?1:3,
      Math.max(1,(navigator.hardwareConcurrency||2)-1));
    const parts=await Promise.all(Array.from({length:count},(_,i)=>new Promise((resolve,reject)=>{
      const worker=new Worker('./blocks-worker.js',{type:'module'});
      workers.push(worker);
      worker.onmessage=e=>e.data?resolve(e.data):reject();
      worker.onerror=reject;
      timers.push(setTimeout(reject,120000));
      const planet=bytes.slice(0);
      worker.postMessage({planet,start:i*12/count,end:(i+1)*12/count},[planet]);
    })));
    if(count===1)return new Response(parts[0]);
    return new Response(new Blob(parts.map((part,i)=>i?part.slice(4):part)));
  }catch{ /* Worker creation or transfer blocked. */ }
  finally{
    for(const timer of timers)clearTimeout(timer);
    for(const worker of workers)worker.terminate();
  }
  return fetcher(url);
}
