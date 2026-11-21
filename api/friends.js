// Мини-клиент базы Upstash Redis (REST). Переменные окружения Vercel добавляет сам, когда подключаешь базу к проекту.
const crypto=require('crypto');
const RU=process.env.UPSTASH_REDIS_REST_URL||process.env.KV_REST_API_URL,RT=process.env.UPSTASH_REDIS_REST_TOKEN||process.env.KV_REST_API_TOKEN;
async function redis(...cmd){
  if(!RU||!RT)throw new Error('db not connected');
  const r=await fetch(RU,{method:'POST',headers:{Authorization:'Bearer '+RT},body:JSON.stringify(cmd.map(String))}),j=await r.json();
  if(j.error)throw new Error(j.error);return j.result}
const out=(res,c,o)=>{res.setHeader('Cache-Control','no-store');res.status(c).json(o)};
const KEY=/^[a-f0-9]{24}$/,ID=/^[A-Z0-9]{4}-[A-Z0-9]{4}$/,AL='23456789ABCDEFGHJKMNPQRSTUVWXYZ';
// Ступени наград: сколько активных друзей нужно (сами награды лежат в invite.js на странице, сервер лишь следит за порогами и «один раз»).
const STEPS=[1,3,5,10,25,50,100];
// Публичный код приглашения = отпечаток секретного ключа игрока (тот же расчёт в invite.js). Чужой код «занять» нельзя: без ключа его не подтвердить.
const codeOf=k=>{const h=crypto.createHash('sha256').update('igro-fr:'+k).digest();let s='';for(let i=0;i<8;i++)s+=AL[h[i]%AL.length];return s.slice(0,4)+'-'+s.slice(4)};
// «Друзья Игротеки». Награды только игровые, денег здесь нет. Один уровень: считаются только те, кого пригласил сам игрок.
// Ключи Redis (префикс fr:, с рейтингами и старыми приглашениями «Фермы» не пересекаются):
//   fr:j:КОД_ДРУГА = КОД_ПРИГЛАСИВШЕГО (друг засчитывается один раз), fr:n:КОД = число активных друзей, fr:c:КОД = полученные ступени (хэш),
//   fr:ip:IP = сколько друзей засчитано с этого адреса за сутки, fr:rd:КОД = сколько друзей засчитано пригласившему за сутки (оба стираются сами), fr:r:... = пауза между запросами.
module.exports=async(req,res)=>{
  try{
    if(req.method!=='POST')return out(res,405,{error:'method'});
    const b=typeof req.body==='string'?JSON.parse(req.body):(req.body||{}),a=req.query.a,ip=(req.headers['x-forwarded-for']||'x').split(',')[0].trim();
    if(!KEY.test(b.k||''))return out(res,400,{error:'bad'});
    const me=codeOf(b.k);
    if(a==='join'){ // приглашённый дошёл до активности (10 минут игры): засчитываем его пригласившему
      if(!ID.test(b.ref||''))return out(res,400,{error:'bad'});
      if(b.ref===me)return out(res,200,{ok:true,self:true});
      if(await redis('GET','fr:j:'+me))return out(res,200,{ok:true,dup:true});
      if((+(await redis('GET','fr:ip:'+ip))||0)>=6||(+(await redis('GET','fr:rd:'+b.ref))||0)>=15)return out(res,200,{ok:true,limited:true}); // не больше 6 друзей в сутки с одного IP и не больше 15 в сутки на одного пригласившего; друг не «сгорает», клиент повторит позже
      if(await redis('SET','fr:j:'+me,b.ref,'NX')!=='OK')return out(res,200,{ok:true,dup:true});
      const n=await redis('INCR','fr:ip:'+ip);if(+n===1)await redis('EXPIRE','fr:ip:'+ip,'86400');
      await redis('INCR','fr:n:'+b.ref);
      const d=await redis('INCR','fr:rd:'+b.ref);if(+d===1)await redis('EXPIRE','fr:rd:'+b.ref,'86400');
      return out(res,200,{ok:true})}
    if(a==='me'||a==='claim'){
      if(await redis('SET','fr:r:'+a+':'+me,'1','EX','2','NX')!=='OK')return out(res,429,{error:'slow'}); // не чаще раза в 2 секунды
      const n=Math.min(1e6,+(await redis('GET','fr:n:'+me))||0);
      if(a==='me'){
        const c=await redis('HMGET','fr:c:'+me,...STEPS.map((_,i)=>'s'+i)),j=await redis('GET','fr:j:'+me);
        return out(res,200,{code:me,n,c:c.map(x=>x===null?0:1),j:j?1:0})}
      const got=[]; // ступень выдаётся тому, кто первым успел её отметить: с двух устройств дважды не получить
      for(let i=0;i<STEPS.length;i++)if(n>=STEPS[i]&&+(await redis('HSETNX','fr:c:'+me,'s'+i,String(Date.now())))===1)got.push(i);
      return out(res,200,{n,got})}
    out(res,404,{error:'unknown'})
  }catch(e){console.error('friends:',e&&e.message);out(res,500,{error:'server'})}
};
