import {randomBytes} from 'node:crypto';

const registry='https://registry.star-made.org';
const cookie=(value,age)=>'__Host-dynmap='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;

async function credentials(request){
  const chunks=[];
  let size=0;
  for await(const chunk of request){
    size+=chunk.length;
    if(size>4096)throw Error();
    chunks.push(chunk);
  }
  const {username,password}=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(typeof username!=='string'||!username.trim()||typeof password!=='string'||!password)throw Error();
  return {username:username.trim(),password};
}

// Same exchange as StarMade SessionNewStyle.login. Only verified profile data survives the request.
export function starAuth({origin='https://localhost:8006',admins=[]}={},transport=fetch){
  const sessions=new Map(),attempts=new Map();
  let reset=0,total=0;
  function limited(name){
    if(Date.now()>=reset){attempts.clear();total=0;reset=Date.now()+60000;}
    if(total>=60)return true;
    const count=attempts.get(name)??0;
    if(count>=8)return true;
    attempts.set(name,count+1);
    total++;
    return false;
  }
  return async(url,request,response)=>{
    const id=/(?:^|; *)__Host-dynmap=([\w-]+)/.exec(request.headers.cookie)?.[1];
    let session=sessions.get(id);
    if(session && session.expires<=Date.now()){sessions.delete(id);session=null;}
    function finish(status,headers={}){
      response.writeHead(status,{'cache-control':'no-store','referrer-policy':'no-referrer',...headers});
      response.end(Buffer.alloc(0));
      return null;
    }
    if(url.pathname==='/auth/logout' && request.method==='POST'){
      sessions.delete(id);
      return finish(303,{location:'/','set-cookie':cookie('',0)});
    }
    if(url.pathname==='/api/bookmarks'&&request.method==='POST'&&
      (request.headers.origin!==origin||request.headers['content-type']!=='application/json'))return finish(403);
    if(url.pathname!=='/auth/login')return {enabled:true,username:session?.username,admin:session?.admin,registryId:session?.registryId};
    if(request.method!=='POST')return finish(405);
    if(request.headers.origin!==origin || request.headers['content-type']!=='application/json')return finish(403);
    let account;
    try{account=await credentials(request);}catch{return finish(400);}
    if(limited(account.username.toLowerCase()))return finish(429);
    try{
      const init={redirect:'error',signal:AbortSignal.timeout(12000)};
      const login=await transport(registry+'/oauth/token',{...init,method:'POST',
        body:new URLSearchParams({grant_type:'password',...account,scope:'public read_citizen_info client'})});
      if(!login.ok)return finish(login.status===401?401:503);
      const {access_token}=await login.json();
      if(typeof access_token!=='string'||!access_token)return finish(503);
      const profile=await transport(registry+'/api/v1/users/me.json',{...init,headers:{Authorization:'Bearer '+access_token}});
      if(!profile.ok)return finish(503);
      const {user}=await profile.json();
      if(!Number.isSafeInteger(user.id)||typeof user.username!=='string'||!user.username.trim())return finish(503);
      sessions.delete(id);
      const key=randomBytes(32).toString('base64url');
      sessions.set(key,{registryId:user.id,username:user.username,admin:admins.includes(user.id),expires:Date.now()+3600000});
      if(sessions.size>4096)sessions.delete(sessions.keys().next().value);
      return finish(204,{'set-cookie':cookie(key,3600)});
    }catch{return finish(503);}
  };
}
