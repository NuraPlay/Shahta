'use strict';
const crypto = require('crypto');
const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\\/+$/, '');
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const PREFIX = 'igro:submissions:v1:';
async function redis(...command) {
  if (!REDIS_URL || !REDIS_TOKEN) throw new Error('database_unavailable');
  const response = await fetch(REDIS_URL, {method:'POST',headers:{Authorization:'Bearer '+REDIS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command.map(String))});
  if (!response.ok) throw new Error('database_unavailable');
  const data = await response.json();
  if (data.error) throw new Error('database_unavailable');
  return data.result;
}
function send(res,status,data){res.setHeader('Cache-Control','no-store');return res.status(status).json(data);}
function constantEqual(a,b){
  const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));
  return x.length===y.length && x.length>0 && crypto.timingSafeEqual(x,y);
}
function parse(raw){try{return JSON.parse(raw);}catch(_){return null;}}
module.exports=async function(req,res){
  if(req.method==='OPTIONS'){res.setHeader('Allow','GET, POST, OPTIONS');return res.status(204).end();}
  if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST, OPTIONS');return send(res,405,{ok:false,error:'method_not_allowed'});}
  const expected=process.env.IGRO_ADMIN_TOKEN;
  const auth=String(req.headers.authorization||'').replace(/^Bearer\\s+/i,'');
  if(!expected || !constantEqual(auth,expected)) return send(res,401,{ok:false,error:'unauthorized'});
  try{
    if(req.method==='GET'){
      const rows=await redis('LRANGE',PREFIX+'queue',0,199);
      return send(res,200,{ok:true,pending:(rows||[]).map(parse).filter(Boolean)});
    }
    const body=typeof req.body==='string'?parse(req.body):(req.body||{});
    const id=String(body.id||'').toUpperCase();
    const action=String(body.action||'');
    if(!/^[A-F0-9]{10}$/.test(id) || !['approve','reject'].includes(action)) return send(res,400,{ok:false,error:'invalid_request'});
    const rows=await redis('LRANGE',PREFIX+'queue',0,999);
    const raw=(rows||[]).find(x=>{const item=parse(x);return item&&item.id===id;});
    if(!raw) return send(res,404,{ok:false,error:'submission_not_found'});
    const item=parse(raw);
    if(action==='approve'){
      const published={id:item.id,name:item.name,author:item.author,category:item.category,description:item.description,gameUrl:item.gameUrl,status:'published',createdAt:item.createdAt,publishedAt:new Date().toISOString()};
      await redis('HSET',PREFIX+'published',id,JSON.stringify(published));
      await redis('LREM',PREFIX+'queue',1,raw);
      await redis('LPUSH',PREFIX+'published_order',id);
      return send(res,200,{ok:true,status:'published',id});
    }
    await redis('HSET',PREFIX+'rejected',id,JSON.stringify({...item,status:'rejected',reviewedAt:new Date().toISOString()}));
    await redis('LREM',PREFIX+'queue',1,raw);
    return send(res,200,{ok:true,status:'rejected',id});
  }catch(error){
    console.error('game admin:',error&&error.message);
    return send(res,503,{ok:false,error:'service_unavailable'});
  }
};
