// The server negotiates this format only for authenticated administrators.
// Worker failures use the original authorized mesh endpoint.
export async function requestModel(fetcher,url,native=false){
  if(typeof Worker==='undefined'||!url.includes('?level=0&'))return fetcher(url);
  const response=await fetcher(url+'&client=blocks1');
  if(response.headers.get('x-mesh-format')!=='blocks1')return response;
  // The compact SDK worker returns only render buffers for cube-only structures.
  if(native==="bake")return response;
  const buffer=await response.arrayBuffer();
  // A full 128-ray light volume for a large station can exhaust the tab.
  // Generate the exact native surface in the WebGPU/CPU geometry worker.
  if(native&&buffer.byteLength<=4+32*32771*4)return new Response(buffer,{headers:response.headers});
  let worker,timer;
  try{
    worker=new Worker('./blocks-worker.js',{type:'module'});
    const bytes=await new Promise(resolve=>{
      worker.onmessage=event=>resolve(event.data);
      worker.onerror=()=>resolve(null);
      timer=setTimeout(resolve,90000);
      worker.postMessage(buffer,[buffer]);
    });
    if(bytes)return new Response(bytes,{headers:{
      'content-type':'application/octet-stream',
      'x-mesh-revision':response.headers.get('x-mesh-revision')
    }});
  }catch{ /* Worker creation can be blocked by the browser. */ }
  finally{clearTimeout(timer);worker?.terminate();}
  return fetcher(url);
}
