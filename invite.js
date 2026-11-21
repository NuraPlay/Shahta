/* «Друзья Игротеки»: приглашения на весь сайт. Награды только игровые, денег здесь нет, уровень приглашений один.
   Подключается на страницах игр сразу после wallet.js (подарки выдаёт wallet.js через Igro.gift) и на странице friends.html;
   на остальных страницах его подгружает site.js, чтобы ссылка с ?ref= работала на любой странице.
   В браузере хранится ключ «igro_fr»: секретный ключ игрока, чей-то код (если пригласили), время игры и полученные ступени.
   Публичный код игрока считается из секретного ключа так же, как на сервере (api/friends.js), поэтому чужой код занять нельзя. */
(function(){
if(window.Friends)return;
var K='igro_fr',AL='23456789ABCDEFGHJKMNPQRSTUVWXYZ',ID=/^[A-Z0-9]{4}-[A-Z0-9]{4}$/,KEY=/^[a-f0-9]{24}$/,
  GAMES=['farm','mine','orda','spot'],SAVES=['farm_v1','mine_v1','orda_v1','spot_v1'],
  STEPS=[1,3,5,10,25,50,100],                        // сколько друзей нужно; тот же список в api/friends.js
  UNITS=[2,3,5,8,15,30,60],                           // подарок в каждой игре «как за N кристаллов» (Igro.gift)
  CRYS=[0,0,0,1,2,4,8],                               // бонусные кристаллы 💠 только на крупных ступенях
  TITLES=[['🌱','Проводник'],['🔦','Следопыт'],['⛏️','Бригадир'],['🛡️','Капитан'],['🚀','Лидер экспедиции'],['👑','Легенда'],['🏆','Хранитель Игротеки']],
  WELCOME=2,                                          // подарок другу в каждой игре «как за 2 кристалла»
  NEED=600;                                           // друг засчитывается после 10 минут активной игры
function rd(){try{var o=JSON.parse(localStorage.getItem(K)||'{}');return o&&typeof o==='object'?o:{}}catch(e){return{}}}
var st=rd();st.a=st.a&&typeof st.a==='object'?st.a:{};st.pt=+st.pt||0;
function save(){try{localStorage.setItem(K,JSON.stringify(st))}catch(e){}}
function hex(){var r=crypto.getRandomValues(new Uint8Array(12)),s='',i;for(i=0;i<12;i++)s+=('0'+r[i].toString(16)).slice(-2);return s}
function key(){if(!KEY.test(st.k||'')){st.k=hex();save()}return st.k}
function derive(k){ // тот же расчёт, что codeOf() на сервере
  if(!(window.crypto&&crypto.subtle&&window.TextEncoder))return Promise.reject(new Error('no subtle'));
  return crypto.subtle.digest('SHA-256',new TextEncoder().encode('igro-fr:'+k)).then(function(b){var h=new Uint8Array(b),s='',i;for(i=0;i<8;i++)s+=AL[h[i]%AL.length];return s.slice(0,4)+'-'+s.slice(4)})}
function code(){return ID.test(st.code||'')?Promise.resolve(st.code):derive(key()).then(function(c){st.code=c;save();return c})}
function link(){return code().then(function(c){return location.origin+'/?ref='+c})}
function post(a,o){return fetch('/api/friends?a='+a,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(o)}).then(function(r){return r.json().then(function(j){if(!r.ok)throw j;return j},function(){throw{}})})}
function isGamePage(){return !!window.Igro}
// ---------- небольшие карточки и уведомления ----------
var CSS='#igf-c{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99997;width:min(94vw,420px);box-sizing:border-box;background:#1d2430;color:#eef2f8;border:1.5px solid #3dd6a8;border-radius:16px;padding:14px 16px;font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 12px 34px rgba(0,0,0,.45)}'
 +'#igf-c b{display:block;font-size:16px;margin-bottom:4px}#igf-c p{margin:0 0 10px}#igf-c .igf-b{display:flex;gap:8px;flex-wrap:wrap}'
 +'#igf-c button,#igf-c a{flex:1;min-width:120px;text-align:center;text-decoration:none;font:600 15px system-ui,sans-serif;padding:10px 12px;border-radius:12px;border:1.5px solid #3dd6a8;background:#3dd6a8;color:#0d1b16;cursor:pointer;box-sizing:border-box}'
 +'#igf-c button.s,#igf-c a.s{background:transparent;color:#eef2f8;border-color:#4a5468}#igf-c button:focus-visible,#igf-c a:focus-visible{outline:3px solid #fff;outline-offset:2px}'
 +'#igf-t{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:99998;max-width:min(92vw,420px);background:#1d2430;color:#eef2f8;border:1.5px solid #3dd6a8;border-radius:14px;padding:11px 16px;font:600 15px/1.4 system-ui,sans-serif;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.4)}';
function css(){if(document.getElementById('igf-css'))return;var s=document.createElement('style');s.id='igf-css';s.textContent=CSS;document.head.appendChild(s)}
function toast(t){css();var o=document.getElementById('igf-t');if(o)o.remove();o=document.createElement('div');o.id='igf-t';o.setAttribute('role','status');o.textContent=t;document.body.appendChild(o);setTimeout(function(){o.remove()},4500)}
var cardTimer=0;
function closeCard(){var o=document.getElementById('igf-c');if(o)o.remove();clearTimeout(cardTimer)}
function card(title,text,btns,ms){ // btns: [{t:'Текст',f:function,s:true,h:'ссылка'}]
  css();closeCard();var o=document.createElement('div');o.id='igf-c';o.setAttribute('role','status');
  o.innerHTML='<b></b><p></p><div class="igf-b"></div>';o.firstChild.textContent=title;o.children[1].textContent=text;
  btns.forEach(function(b){var e=document.createElement(b.h?'a':'button');e.textContent=b.t;if(b.h)e.href=b.h;if(b.s)e.className='s';e.addEventListener('click',function(){if(b.f)b.f();closeCard()});o.children[2].appendChild(e)});
  document.body.appendChild(o);cardTimer=setTimeout(closeCard,ms||15000)}
// ---------- общие действия ----------
function shareText(){return 'Играю в «Игротеку»: бесплатные игры в браузере (Шахта, Ферма, Орда и другие). Заходи по моей ссылке: в каждой игре тебя ждёт подарок!'}
function copy(){return link().then(function(u){return(navigator.clipboard?navigator.clipboard.writeText(u):Promise.reject()).then(function(){toast('Ссылка скопирована')},function(){prompt('Скопируй ссылку:',u)})}).catch(function(){toast('Не получилось создать ссылку, попробуй позже')})}
function share(){return link().then(function(u){if(navigator.share){return navigator.share({title:'Игротека',text:shareText(),url:u}).catch(function(){})}return copy()}).catch(function(){toast('Не получилось создать ссылку, попробуй позже')})}
function tier(){var m=0,i;for(i=0;i<STEPS.length;i++)if(st.a[i])m=i+1;return m}
function apply(i){ // выдаём награду ступени один раз: сначала отметка, потом начисление (подарки встают в очередь wallet.js, кристаллы с nonce)
  if(st.a[i]||!window.Igro||!Igro.gift)return false;
  st.a[i]=1;save();
  GAMES.forEach(function(g){Igro.gift(g,UNITS[i])});
  if(CRYS[i]&&Igro.bonus)Igro.bonus(CRYS[i],'fr-step-'+i);
  return true}
function me(){return post('me',{k:key()}).then(function(j){
  st.code=j.code;st.n=+j.n||0;st.c=j.c||[];st.me=Date.now();save();
  st.c.forEach(function(v,i){if(v)apply(i)}); // если ступень отмечена на сервере, а награда ещё не выдана здесь
  return j})}
function claim(){return post('claim',{k:key()}).then(function(j){var got=[];(j.got||[]).forEach(function(i){if(apply(i))got.push(i)});st.n=+j.n||st.n;save();return{n:st.n,got:got}})}
function state(){return{n:+st.n||0,c:(st.c||[]).slice(),a:JSON.parse(JSON.stringify(st.a)),ref:st.ref||'',joined:!!st.jn,pt:st.pt,need:NEED,code:st.code||'',me:+st.me||0}}
// ---------- приглашённый друг ----------
function isOld(){try{return SAVES.some(function(k){return localStorage.getItem(k)!==null})}catch(e){return false}}
function capture(){
  if(st.ref||st.noref)return;
  var r=new URLSearchParams(location.search).get('ref');if(!r||!ID.test(r)||r===st.code)return;
  if(isOld()){st.noref=1;save();return}          // ссылка действует только для новых игроков: тот, кто уже играл, другом не считается
  st.ref=r;st.rt=Date.now();key();save()}
function welcome(){ // подарок другу в каждой игре, выдаётся при первом открытии игры (wallet.js)
  if(!st.ref||st.w||!window.Igro||!Igro.gift)return;
  st.w=1;save();GAMES.forEach(function(g){Igro.gift(g,WELCOME)})}
function report(){
  if(!st.ref||st.jn||st.busy||Date.now()<(+st.jt||0))return;
  st.busy=1;
  post('join',{k:key(),ref:st.ref}).then(function(j){if(j&&j.ok&&!j.limited)st.jn=1;else st.jt=Date.now()+6*36e5})
    .catch(function(){st.jt=Date.now()+10*6e4}).then(function(){st.busy=0;save()})}
// ---------- подсказка «позови друга» ----------
function nudge(force){
  if(!force&&(Date.now()<(+st.nx||0)||document.getElementById('igf-c')))return;
  st.nx=Date.now()+5*864e5;st.pn=st.pt;save();
  card('🤝 Позови друга','Друг получит подарок в каждой игре, а ты откроешь ступени с бонусами и званиями.',[
    {t:'Позвать',f:function(){st.nx=Date.now()+30*864e5;save();share()}},
    {t:'Бонусы',s:true,h:'friends.html'},
    {t:'Позже',s:true,f:function(){st.nx=Date.now()+14*864e5;save()}}],16000)}
// ---------- учёт активной игры ----------
var last=Date.now(),inp=function(){last=Date.now()};
['pointerdown','keydown','touchstart','wheel'].forEach(function(e){addEventListener(e,inp,{passive:true})});
function tick(){
  if(!isGamePage()||document.hidden||Date.now()-last>120000)return;
  st.pt+=5;if(st.pt%30===0)save();
  if(st.ref&&!st.jn&&st.pt>=NEED)report();
  if(st.pt-(+st.pn||0)>=NEED)nudge(false)}
function init(){
  if(st.ref&&!st.bn&&!isGamePage()){st.bn=1;save();css();
    card('🎁 Тебя пригласил друг','Открой любую игру: в каждой тебя ждёт подарок. Через 10 минут игры друг получит свою награду.',[{t:'Выбрать игру',h:'games.html'},{t:'Закрыть',s:true}],20000)}
  setInterval(tick,5000)}
window.Friends={steps:STEPS,units:UNITS,crystals:CRYS,titles:TITLES,welcome:WELCOME,need:NEED,me:me,claim:claim,link:link,share:share,copy:copy,tier:tier,state:state,nudge:function(){nudge(false)},toast:toast};
capture();welcome(); // сразу, до того как игра зарегистрирует обмен в wallet.js и заберёт подарок
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
