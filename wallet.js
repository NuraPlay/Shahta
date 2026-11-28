/* wallet.js: общий кошелёк Игротеки (💠 кристаллы). Подключается на страницах игр и на donate.html.
   Игра регистрирует обмен: Igro.game({id,name,icon,unit,per:()=>число,give:n=>{...},fmt:необязательно})
   и открывает окно обмена: Igro.open(id).
   Для будущих покупок «фишек»: if(Igro.spend(20)){ ...включить фишку... }
   Подарки от друзей (invite.js): Igro.gift(id,N) кладёт в очередь подарок «как за N кристаллов» для игры id; он выдаётся сам,
   когда игра регистрирует обмен через Igro.game. Igro.bonus(n,nonce) добавляет бонусные кристаллы (в отличие от credit не считается покупкой).
   Igro.gift(id,N,'daily') ставит метку «за задания» (daily.js): в сообщении будет «Награда за задания», а не «от друзей».
   Igro.flush(id) сразу выдаёт игре id накопленный подарок (для текущей страницы игры; обычно подарок ждёт следующего открытия). */
(function(){
'use strict';
var K='igroteka_pay',GK='igro_gifts',G={},L=[],cur=null;
var CSS='#igw{position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.62);display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}'
+'#igw .igw-c{background:#1d2430;color:#eef2f8;border:1.5px solid #3a4558;border-radius:18px;padding:18px;max-width:380px;width:100%;line-height:1.5;text-align:left}'
+'#igw h3{margin:0 0 6px;font-size:20px;color:#eef2f8}#igw p{margin:6px 0;color:#eef2f8}'
+'#igw-bt{display:grid;gap:8px;margin:10px 0}#igw-bt button{font:inherit;font-weight:700;border:0;border-radius:12px;padding:12px;background:#ff6b9a;color:#2a0a16;cursor:pointer}'
+'#igw .igw-x{font:inherit;font-weight:700;width:100%;border:1.5px solid #3a4558;background:transparent;color:#eef2f8;border-radius:12px;padding:11px;margin-top:8px;cursor:pointer}'
+'#igw .igw-l{display:block;text-align:center;color:#ff8fb1;margin-top:6px}#igw-m{color:#3dd6a8!important;font-weight:700;min-height:1.5em}';
function rd(){try{return JSON.parse(localStorage.getItem(K)||'{}')||{}}catch(e){return{}}}
function wr(p){try{localStorage.setItem(K,JSON.stringify(p));return true}catch(e){return false}}
function load(){var p=rd();p.used=p.used||[];p.bal=+p.bal||0;p.sum=+p.sum||0;
  if(!p.id){var A='23456789ABCDEFGHJKMNPQRSTUVWXYZ',r=crypto.getRandomValues(new Uint8Array(8)),s='',i;for(i=0;i<8;i++)s+=A[r[i]%A.length];p.id=s.slice(0,4)+'-'+s.slice(4);wr(p)}
  return p}
function fire(){L.forEach(function(f){try{f()}catch(e){}});if(cur)try{cur()}catch(e){}}
function fnum(n){return Math.floor(n).toLocaleString('ru-RU')}
function gq(){try{var o=JSON.parse(localStorage.getItem(GK)||'{}');return o&&typeof o==='object'?o:{}}catch(e){return{}}}
function gw(o){try{localStorage.setItem(GK,JSON.stringify(o));return true}catch(e){return false}}
function note(t){var o=document.createElement('div');o.setAttribute('role','status');o.textContent=t;
  o.style.cssText='position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:99998;max-width:min(92vw,420px);background:#1d2430;color:#eef2f8;border:1.5px solid #3dd6a8;border-radius:14px;padding:11px 16px;font:600 15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.4)';
  document.body.appendChild(o);setTimeout(function(){o.remove()},6000)}
// выдаём игре накопленный подарок: сначала убираем из очереди, потом начисляем (чтобы не выдать дважды)
function take(c){var q=gq(),u=+q[c.id]||0;if(!(u>0))return;var per=Math.floor(c.per());if(!(per>0))return;
  var tg=q['~'+c.id],pre=tg==='daily'?'🎯 Награда за задания: +':tg==='mix'?'🎁 Подарок: +':'🎁 Подарок от друзей: +';
  delete q[c.id];delete q['~'+c.id];if(!gw(q))return;
  try{var n=Math.floor(u*per);if(n>0){c.give(n);note(pre+(c.fmt||fnum)(n)+' '+c.icon+' ('+c.name+')')}}
  catch(e){if(window.console)console.error('Igro.gift:',e&&e.message)}} // назад в очередь не возвращаем: give() мог уже частично начислить, лучше потерять подарок, чем выдавать его повторно
function later(f){document.readyState==='loading'?document.addEventListener('DOMContentLoaded',f):setTimeout(f,0)} // подарок выдаём, когда страница игры дочитана и все её переменные созданы
function shut(){var o=document.getElementById('igw');if(o)o.remove();cur=null}
var Igro=window.Igro={
  id:function(){return load().id},
  bal:function(){return load().bal},
  sum:function(){return load().sum},
  credit:function(n,nonce){var p=load();if(!(n>0)||p.used.indexOf(nonce)>=0)return false;p.used.push(nonce);p.bal+=n;p.sum+=n;if(!wr(p))return false;fire();return true},
  spend:function(n){var p=load();if(!(n>0)||p.bal<n)return false;p.bal-=n;if(!wr(p))return false;fire();return true},
  on:function(f){L.push(f)},
  game:function(c){G[c.id]=c;later(function(){take(c)})},
  gift:function(id,u,tag){if(!/^[a-z]{2,12}$/.test(String(id))||!(u>0)||u>1000)return false;var q=gq(),t=tag==='daily'?'daily':'fr',o=(+q[id]>0)?q['~'+id]:'';q[id]=(+q[id]||0)+u;q['~'+id]=(o&&o!==t)?'mix':t;return gw(q)},
  flush:function(id){var c=G[id];if(c)take(c)},
  bonus:function(n,nonce){var p=load();if(!(n>0)||n>1000||!nonce||p.used.indexOf(nonce)>=0)return false;p.used.push(nonce);p.bal+=n;if(!wr(p))return false;fire();return true},
  open:function(id){var c=G[id];if(!c)return;shut();
    if(!document.getElementById('igw-css')){var st=document.createElement('style');st.id='igw-css';st.textContent=CSS;document.head.appendChild(st)}
    var o=document.createElement('div');o.id='igw';
    o.innerHTML='<div class="igw-c" role="dialog" aria-modal="true" aria-label="Обмен кристаллов"><h3>💠 Обмен кристаллов</h3><p id="igw-b"></p><p id="igw-r"></p><div id="igw-bt"></div><p id="igw-m"></p><a class="igw-l" href="donate.html">Купить кристаллы и поддержать автора</a><a class="igw-l" href="friends.html">🤝 Бонусы за приглашение друзей</a><button class="igw-x" id="igw-x">Закрыть</button></div>';
    document.body.appendChild(o);
    var F=c.fmt||fnum,$=function(i){return document.getElementById(i)};
    function draw(){var bal=Igro.bal(),per=Math.floor(c.per()),h='';
      $('igw-b').innerHTML='На кошельке: <b>💠 '+fnum(bal)+'</b>';
      $('igw-r').innerHTML='1 💠 = <b>'+F(per)+' '+c.icon+'</b> · '+c.unit;
      if(bal<1){$('igw-bt').innerHTML='<p>Кристаллов пока нет. Их можно купить на странице поддержки.</p>';return}
      [1,5,10,50,bal].filter(function(n,i,a){return n<=bal&&a.indexOf(n)===i}).forEach(function(n){h+='<button data-n="'+n+'">'+(n===bal&&n>1?'Всё: ':'')+'💠 '+fnum(n)+' → '+F(n*per)+' '+c.icon+'</button>'});
      $('igw-bt').innerHTML=h}
    o.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('button');
      if(e.target===o||(b&&b.id==='igw-x')){shut();return}
      if(b&&b.dataset.n){var n=+b.dataset.n,per=Math.floor(c.per());
        if(!Igro.spend(n)){$('igw-m').textContent='Не хватает кристаллов';draw();return}
        try{c.give(n*per);$('igw-m').textContent='Готово! Начислено '+F(n*per)+' '+c.icon}
        catch(x){var p=load();p.bal+=n;wr(p);fire();$('igw-m').textContent='Не получилось, кристаллы возвращены'}
        draw()}});
    cur=draw;draw();$('igw-x').focus()}
};
addEventListener('keydown',function(e){if(e.key==='Escape')shut()});
addEventListener('storage',function(e){if(e.key===K)fire();if(e.key===GK)for(var id in G)take(G[id])});
})();
