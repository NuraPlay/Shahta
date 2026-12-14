'use strict';
const REDIS_URL=(process.env.UPSTASH_REDIS_REST_URL||process.env.KV_REST_API_URL||'').replace(/\\/+$/,'');
const REDIS_TOKEN=process.env.UPSTASH_REDIS_REST_TOKEN||process.env.KV_REST_API_TOKEN;
module.exports=async function(req,res){
  res.setHeader('Cache-Control','public, s-maxage=60, stale-while-revalidate=300');
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({ok:false,error:'method_not_allowed'});}
  if(!REDIS_URL||!REDIS_TOKEN)return res.status(503).json({ok:false,error:'database_unavailable'});
  try{
    const response=await fetch(REDIS_URL,{method:'POST',headers:{Authorization:'Bearer '+REDIS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(['HVALS','igro:submissions:v1:published'])});
    if(!response.ok)throw new Error('redis_unavailable');
    const data=await response.json();if(data.error)throw new Error('redis_unavailable');
    const games=(data.result||[]).map(x=>{try{return JSON.parse(x);}catch(_){return null;}}).filter(x=>x&&x.status==='published').sort((a,b)=>String(b.publishedAt).localeCompare(String(a.publishedAt))).slice(0,200);
    return res.status(200).json({ok:true,games});
  }catch(error){console.error('public games:',error&&error.message);return res.status(503).json({ok:false,error:'service_unavailable'});}
};
