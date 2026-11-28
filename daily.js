/* daily.js: ежедневные задания Игротеки (общие для всех игр).
   Подключается ПОСЛЕ wallet.js и invite.js на страницах mine, farm, orda, spot и на tasks.html.
   Всё хранится в браузере (localStorage, ключ igro_dq). Сервера и новых данных на сервере нет.

   Игры отдают прогресс одной строкой и не вмешиваются в свою логику:
     window.Daily&&Daily.ev('farm.harvest',1)
   События: mine.click, mine.buy, farm.harvest, farm.order, orda.kills, orda.run, spot.win, friend.share.
   Задание «Поиграй в 2 разные игры» считается само по активной игре (≈1 минута ввода в игре).

   Правила:
   - День по местному времени, обновление в полночь. Задания выбираются по дате (у всех в этот день одинаковые).
   - Серия: день засчитан, когда выполнено 2 из 3 заданий. За каждые 7 дней серии даётся 1 заморозка (максимум 2),
     она тратится сама на пропущенный день. Если заморозок не хватает, серия начинается заново.
   - Награда за задание: подарок через Igro.gift (метка 'daily'), один раз в сутки на задание.
   - Кристаллы 💠 только за серию: 7 дней +1, 30 дней +3 (Igro.bonus с nonce на каждую серию).
     Перед выдачей сверяем часы устройства с датой сервера (HEAD /robots.txt): если часы ушли больше чем на 6 часов,
     кристаллы ждут, пока время не исправят.
   API: Daily.ev(key,n), Daily.view(), Daily.on(fn), Daily.pop() */
(function(){
'use strict';
if(window.Daily)return;
var K='igro_dq',PLAY=60,NEED=2,MAXF=2,SKEW=6*36e5,DATE=/^\d{4}-\d{2}-\d{2}$/,
  GAMES=['mine','farm','orda','spot'],
  INFO={mine:{e:'⛏️',n:'Шахта',u:'mine.html'},farm:{e:'🚜',n:'Ферма',u:'farm.html'},orda:{e:'🧟',n:'Орда',u:'orda.html'},spot:{e:'🔍',n:'Найди отличия',u:'spot.html'}},
  POOL={
    mine:[{k:'mine.click',t:'Покопай породу',u:'кликов',n:120},{k:'mine.buy',t:'Купи улучшения',u:'покупок',n:8}],
    farm:[{k:'farm.harvest',t:'Собери урожай',u:'грядок',n:12},{k:'farm.order',t:'Выполни заказы',u:'заказов',n:2}],
    orda:[{k:'orda.kills',t:'Победи врагов',u:'врагов',n:150},{k:'orda.run',t:'Сыграй забеги от 30 секунд',u:'забегов',n:2}],
    spot:[{k:'spot.win',t:'Пройди уровни',u:'уровней',n:2}]
  },
  m=location.pathname.match(/\/(mine|farm|orda|spot)(?:\.html)?\/?$/),CUR=m?m[1]:'',
  L=[],pe={},pt=0,tmr=0,last=0,lastDay='',pb=false;

// ---------- даты (местное время игрока) ----------
function p2(n){return n<10?'0'+n:''+n}
function ld(){var t=new Date();return t.getFullYear()+'-'+p2(t.getMonth()+1)+'-'+p2(t.getDate())}
function pd(s){var a=String(s).split('-');return Date.UTC(+a[0],+a[1]-1,+a[2])}
function days(a,b){return Math.round((pd(b)-pd(a))/864e5)}
function addDay(s,n){var t=new Date(pd(s)+n*864e5);return t.getUTCFullYear()+'-'+p2(t.getUTCMonth()+1)+'-'+p2(t.getUTCDate())}
function dow(s){return new Date(pd(s)).getUTCDay()} // 0 — воскресенье
function msLeft(){var t=new Date();return new Date(t.getFullYear(),t.getMonth(),t.getDate()+1)-t}

// ---------- набор заданий на дату (одинаковый у всех, без сервера) ----------
function seed(d){var h=2166136261,s='dq:'+d,i;for(i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);return h>>>0}
function rng(a){return function(){a=(a+0x6D2B79F5)|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function plan(d){
  var r=rng(seed(d)),g=GAMES.slice(),i,j,x,out=[];
  for(i=g.length-1;i>0;i--){j=Math.floor(r()*(i+1));x=g[i];g[i]=g[j];g[j]=x}
  [g[0],g[1]].forEach(function(id,n){var P=POOL[id],t=P[Math.floor(r()*P.length)];
    out.push({id:'t'+(n+1),g:id,k:t.k,t:t.t,u:t.u,n:t.n,r:2,rw:'Подарок в игре «'+INFO[id].n+'»'})});
  if(dow(d)===0)out.push({id:'t3',g:'',k:'friend.share',t:'Позови друга',u:'',n:1,r:1,friend:true,rw:'Подарок во всех играх'});
  else out.push({id:'t3',g:'',k:'play',t:'Поиграй в 2 разные игры',u:'игры',n:2,r:1,rw:'Подарок в обеих играх'});
  return out}

// ---------- состояние ----------
function num(x){x=+x;return x>0&&x<1e9?Math.floor(x):0}
function obj(x){return x&&typeof x==='object'&&!Array.isArray(x)?x:{}}
function load(){var s;try{s=JSON.parse(localStorage.getItem(K)||'null')}catch(e){s=null}
  if(!s||typeof s!=='object')s={};
  s.v=1;s.d=DATE.test(s.d)?s.d:'';s.mx=DATE.test(s.mx)?s.mx:'';s.l=DATE.test(s.l)?s.l:'';s.s=DATE.test(s.s)?s.s:'';
  s.n=num(s.n);s.b=num(s.b);s.f=Math.min(MAXF,num(s.f));
  s.p=obj(s.p);s.c=obj(s.c);s.tm=obj(s.tm);
  s.pg=Array.isArray(s.pg)?s.pg.filter(function(g){return GAMES.indexOf(g)>=0}):[];
  s.pend=Array.isArray(s.pend)?s.pend.filter(function(x){return x&&x.n>0&&typeof x.k==='string'}).slice(0,10):[];
  return s}
function save(s){try{localStorage.setItem(K,JSON.stringify(s));return true}catch(e){return false}}
function roll(s){ // новый день: прогресс обнуляется; откат часов назад не открывает задания заново
  var t=ld();if(s.mx&&s.mx>t&&days(t,s.mx)<=2)t=s.mx;
  if(s.l&&s.l>t)s.l=t;
  s.mx=t;
  if(s.d!==t){s.d=t;s.p={};s.c={};s.tm={};s.pg=[]}
  return s}
function prog(s,t){return t.k==='play'?s.pg.length:(s.p[t.k]||0)}

// ---------- серия ----------
function count(s){ // день засчитан в серию
  if(s.l===s.d)return null;
  var info={froze:0,reset:false,fz:0};
  if(!s.l){s.n=1;s.s=s.d}
  else{var gap=days(s.l,s.d);
    if(gap<=1)s.n++;
    else{var miss=gap-1;if(miss<=s.f){s.f-=miss;s.n++;info.froze=miss}else{s.n=1;s.s=s.d;info.reset=true}}}
  s.l=s.d;if(s.n>s.b)s.b=s.n;
  if(s.n%7===0&&s.f<MAXF){s.f++;info.fz=1}
  if(s.n===7)s.pend.push({n:1,k:'dq-7-'+(s.s||s.d)});
  if(s.n===30)s.pend.push({n:3,k:'dq-30-'+(s.s||s.d)});
  info.n=s.n;return info}

// ---------- проверка заданий ----------
function check(s){
  var res={done:[],cnt:null};
  if(!window.Igro||!Igro.gift)return res; // без кошелька награду выдать нечем: задание зачтётся позже
  plan(s.d).forEach(function(t){
    if(s.c[t.id]||prog(s,t)<t.n)return;
    s.c[t.id]=1;res.done.push(t)});
  if(Object.keys(s.c).length>=NEED&&s.l!==s.d)res.cnt=count(s);
  return res}

// ---------- время сервера (для кристаллов) ----------
function srv(cb){
  try{fetch('/robots.txt',{method:'HEAD',cache:'no-store'}).then(function(r){var d=r.headers.get('date'),t=d?Date.parse(d):NaN;cb(!isNaN(t)&&Math.abs(Date.now()-t)<SKEW)}).catch(function(){cb(false)})}
  catch(e){cb(false)}}
function payout(){ // кристаллы за серию: сначала убираем из очереди, потом начисляем (как в invite.js)
  if(pb||!window.Igro||!Igro.bonus||!load().pend.length)return;
  pb=true;
  srv(function(ok){pb=false;if(!ok)return;
    var s=load(),a=s.pend.splice(0),tot=0;
    if(!a.length||!save(s))return;
    a.forEach(function(x){if(Igro.bonus(x.n,x.k))tot+=x.n});
    if(tot>0)toast('💠 За серию дней: +'+tot+' к кристаллам!')})}

// ---------- события и сохранение ----------
function ev(k,n){
  if(typeof k!=='string'||!/^[a-z]+\.[a-z]+$/.test(k))return;
  n=Math.floor(+n);if(!(n>0))return;
  pe[k]=(pe[k]||0)+Math.min(n,1e5);
  if(!tmr)tmr=setTimeout(commit,400)}
function commit(){
  clearTimeout(tmr);tmr=0;
  var s=roll(load()),ks=Object.keys(pe);
  ks.forEach(function(k){s.p[k]=Math.min((s.p[k]||0)+pe[k],1e6)});pe={};
  if(pt&&CUR){s.tm[CUR]=(s.tm[CUR]||0)+pt;if(s.tm[CUR]>=PLAY&&s.pg.indexOf(CUR)<0)s.pg.push(CUR)}pt=0;
  var res=check(s);save(s);lastDay=s.d;
  fx(res,s);emit();
  if(s.pend.length)payout()}
function fx(res,s){
  if(!res.done.length)return;
  res.done.forEach(function(t){
    (t.k==='play'?s.pg.slice(0,2):t.friend?GAMES:[t.g]).forEach(function(g){Igro.gift(g,t.r,'daily')})});
  var ti=res.done.map(function(t){return t.t}).join(', '),
    x='🎯 Выполнено: '+ti+'\n'+(res.done.length>1?'Награды: подарки в играх':res.done[0].rw);
  if(res.cnt){var c=res.cnt;
    x+='\n🔥 День засчитан. Серия: '+c.n+(c.froze?'\n❄️ Заморозка спасла серию':'')+(c.reset?'\nСерия началась заново':'')+(c.fz?'\n❄️ +1 заморозка':'')}
  toast(x);
  if(CUR&&Igro.flush)Igro.flush(CUR);
  if(dow(s.d)===0&&!s.c.t3&&window.Friends&&Friends.nudge) // мягкая подсказка «позови друга»: это штатная подсказка invite.js со своим интервалом, второй не создаём
    setTimeout(function(){try{Friends.nudge()}catch(e){}},6500)}

// ---------- представление для интерфейса ----------
function view(){
  var s=roll(load()),cnt=0,
    tasks=plan(s.d).map(function(t){var dn=!!s.c[t.id];if(dn)cnt++;
      return{id:t.id,g:t.g,k:t.k,t:t.t,u:t.u,n:t.n,p:Math.min(prog(s,t),t.n),done:dn,rw:t.rw,friend:!!t.friend,
        e:t.g?INFO[t.g].e:t.friend?'🤝':'🎮',url:t.g?INFO[t.g].u:t.friend?'friends.html':'games.html',game:t.g?INFO[t.g].n:''}}),
    counted=s.l===s.d,n=s.n,alive=true,miss=0;
  if(!counted&&s.l){var gap=days(s.l,s.d);if(gap>1){miss=gap-1;if(miss>s.f){n=0;alive=false}}}
  var nx=n<7?7:n<30?30:0;
  return{day:s.d,sunday:dow(s.d)===0,tasks:tasks,done:cnt,need:NEED,counted:counted,
    streak:{n:n,best:s.b,f:s.f,maxf:MAXF,alive:alive,miss:miss,next:nx,left:nx?nx-n:0,crys:nx===7?1:nx===30?3:0},
    pend:s.pend.length,played:s.pg.slice(),left:msLeft(),
    tomorrow:plan(addDay(s.d,1)).slice(0,2).map(function(t){return t.g}),names:INFO}}
function on(f){if(typeof f==='function')L.push(f)}
function emit(){var v=view();L.forEach(function(f){try{f(v)}catch(e){}});if(document.getElementById('dq-p'))drawPop()}

// ---------- плашка и окошко в играх ----------
function css(){if(document.getElementById('dq-css'))return;var st=document.createElement('style');st.id='dq-css';
  st.textContent='#dq-t{position:fixed;left:50%;bottom:112px;transform:translateX(-50%);z-index:99997;width:max-content;max-width:min(92vw,420px);background:#1d2430;color:#eef2f8;border:1.5px solid #ffb84d;border-radius:14px;padding:10px 16px;font:600 14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center;white-space:pre-line;box-shadow:0 10px 30px rgba(0,0,0,.4)}'
  +'#dq-p{position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:99996;width:min(94vw,380px);max-height:calc(100vh - 80px);overflow:auto;background:#1d2430;color:#eef2f8;border:1.5px solid #3a4558;border-radius:18px;padding:12px 14px;font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 18px 40px rgba(0,0,0,.5);text-align:left}'
  +'#dq-p *{box-sizing:border-box}#dq-p .dq-h{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:16px;font-weight:700}'
  +'#dq-p .dq-x{font:inherit;font-weight:700;padding:0;border:1.5px solid #3a4558;background:transparent;color:#eef2f8;border-radius:10px;min-width:36px;height:36px;cursor:pointer}'
  +'#dq-p .dq-r{display:flex;gap:10px;align-items:center;margin:9px 0}#dq-p .dq-i{flex:none;font-size:24px;width:30px;text-align:center}#dq-p .dq-m{flex:1;min-width:0}'
  +'#dq-p .dq-m span{display:block}#dq-p .dq-m .dq-s{color:#9aa5b6;font-size:13px}#dq-p .dq-b{height:6px;border-radius:9px;background:#303849;overflow:hidden;margin-top:4px}#dq-p .dq-b i{display:block;height:100%;background:#3dd6a8}'
  +'#dq-p .dq-r.ok .dq-m>span:first-child{text-decoration:line-through;opacity:.75}#dq-p .dq-f{color:#9aa5b6;font-size:13px;margin-top:6px}#dq-p a{color:#ff8fb1;font-weight:600}';
  document.head.appendChild(st)}
function toast(t){css();var o=document.getElementById('dq-t');if(o)o.remove();o=document.createElement('div');o.id='dq-t';o.setAttribute('role','status');o.textContent=t;document.body.appendChild(o);setTimeout(function(){o.remove()},6000)}
function mk(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e}
var anchor=null;
function drawPop(){var o=document.getElementById('dq-p');if(!o)return;var v=view(),s=v.streak;o.textContent='';
  var h=mk('div','dq-h'),x=mk('button','dq-x','✕');x.type='button';x.setAttribute('aria-label','Закрыть');x.onclick=closePop;
  h.appendChild(mk('span','','🎯 Задания дня: '+v.done+'/3'));h.appendChild(x);o.appendChild(h);
  v.tasks.forEach(function(t){var r=mk('div','dq-r'+(t.done?' ok':'')),m=mk('div','dq-m'),b=mk('div','dq-b'),i=mk('i');
    r.appendChild(mk('div','dq-i',t.done?'✅':t.e));m.appendChild(mk('span','',t.t));
    m.appendChild(mk('span','dq-s',(t.game?t.game+' · ':'')+(t.friend?'нажми «Позвать» на странице заданий':t.p+' из '+t.n+(t.u?' '+t.u:''))));
    i.style.width=Math.round(t.p/t.n*100)+'%';b.appendChild(i);m.appendChild(b);r.appendChild(m);o.appendChild(r)});
  o.appendChild(mk('div','dq-f','🔥 Серия: '+s.n+' дн. · день засчитывается при '+v.need+' из 3 заданий'));
  var f=mk('div','dq-f'),a=mk('a','','Все задания и серия →');a.href='tasks.html';f.appendChild(a);o.appendChild(f)}
function closePop(){var o=document.getElementById('dq-p');if(o)o.remove();document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',esc);if(anchor&&anchor.setAttribute)anchor.setAttribute('aria-expanded','false')}
function outside(e){var o=document.getElementById('dq-p'),p=e.composedPath?e.composedPath():[];if(o&&p.indexOf(o)<0&&p.indexOf(anchor)<0)closePop()}
function esc(e){if(e.key==='Escape')closePop()}
function pop(a){
  if(document.getElementById('dq-p')){closePop();return}
  css();anchor=a||null;if(anchor&&anchor.setAttribute)anchor.setAttribute('aria-expanded','true');
  var o=mk('div');o.id='dq-p';o.setAttribute('role','dialog');o.setAttribute('aria-label','Ежедневные задания');document.body.appendChild(o);drawPop();
  document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',esc)}

// ---------- активная игра: считаем «сыграл в игре», пока есть ввод ----------
function tick(){
  if(lastDay&&ld()!==lastDay){commit();return}
  if(CUR&&!document.hidden&&Date.now()-last<12e4){pt+=5;if(pt>=30)commit()}}
['pointerdown','keydown','touchstart','wheel'].forEach(function(n){addEventListener(n,function(){last=Date.now()},{passive:true,capture:true})});
document.addEventListener('visibilitychange',function(){if(document.hidden)commit()});
addEventListener('pagehide',commit);
addEventListener('storage',function(e){if(e.key===K)emit()});

window.Daily={ev:ev,view:view,on:on,pop:pop,games:GAMES,info:INFO,need:NEED,play:PLAY};
lastDay=ld();
setTimeout(function(){commit()},1200); // после регистрации обмена в wallet.js
setInterval(tick,5000);
})();
