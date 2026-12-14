import {createMapServer} from './http.js';

/** Mount after the host's session, origin and authorization checks. Never trust a browser-supplied actor. */
export function mountDynMap({data,lod,config,assets,generateTerrain}){
  const map=createMapServer(data,lod,{...config,embedded:true},assets,'',async()=>({admin:true,enabled:false}),generateTerrain);
  return (req,res,identity)=>{
    if(identity?.actor!=='local-owner'){res.writeHead(403);res.end();return;}
    if(!/^\/dynmap\/(?!\/|auth\/)/.test(req.url)){res.writeHead(404);res.end();return;}
    const request={url:req.url.slice('/dynmap'.length),method:req.method,headers:{'accept-encoding':req.headers['accept-encoding']}};
    map.emit('request',request,res);
  };
}
