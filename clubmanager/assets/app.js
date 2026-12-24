(() => {
'use strict';
const cfg=window.CSP_CM_CONFIG||{
  supabaseUrl:'https://lcmoykaqvvfybtobhtqg.supabase.co',
  supabaseAnonKey:'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxjbW95a2FxdnZmeWJ0b2JodHFnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMxNjc0ODUsImV4cCI6MjA5ODc0MzQ4NX0.l4-t_EgXOQh_3PjfracM-ECvrky58CP44LGwBgI9TDA'
};
if(!window.supabase) throw new Error('Supabase client is missing.');
const db=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseAnonKey);
const parts=location.pathname.split('/').filter(Boolean);
const routeNames=new Set(['login','dashboard','venues','reservations','reports','dochadzka','personal','bar','rezervacnykalendar','scoreboard','obrazovky','permanentky','simulacia']);
if(parts.length&&routeNames.has(parts.at(-1)))parts.pop();
const rootPath='/'+(parts.length?parts.join('/')+'/':'');
const route=(name='')=>rootPath+String(name).replace(/^\/+/,'');
const esc=v=>String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));

const CM_LANGUAGES={sk:'SK',cs:'CZ',en:'EN',de:'DE',pl:'PL',ru:'RU',hu:'HU'};
const CM_LANG_KEY='csp_language';
function ensureCspTranslationLayer(){
  if(window.CSPTranslate||document.querySelector('script[data-csp-translate-loader]'))return;
  const script=document.createElement('script');
  script.src='/assets/csp-translate.js?v=20261028-global-2';
  script.defer=true;
  script.dataset.cspTranslateLoader='1';
  document.head.appendChild(script);
}
function currentLanguage(){
  const saved=String(localStorage.getItem(CM_LANG_KEY)||'sk').toLowerCase();
  return CM_LANGUAGES[saved]?saved:'sk';
}
function changeLanguage(lang){
  if(!CM_LANGUAGES[lang])lang='sk';
  localStorage.setItem(CM_LANG_KEY,lang);
  if(window.CSPTranslate?.applyLanguage) window.CSPTranslate.applyLanguage(lang);
  else location.reload();
}
function injectLanguageControl(){
  ensureCspTranslationLayer();
  if(document.getElementById('cspLanguageSelect'))return;
  const style=document.createElement('style');
  style.textContent=`
    .csp-lang-wrap{display:inline-flex;align-items:center;gap:7px;margin-left:auto}
    .csp-lang-wrap::before{content:'🌐';font-size:15px}
    .csp-lang-select{min-height:38px;padding:0 30px 0 10px;border:1px solid rgba(255,255,255,.12);border-radius:9px;background:#171717;color:#fff;font-weight:800;cursor:pointer}
    .notranslate{translate:no}
    @media(max-width:760px){.csp-lang-wrap{margin-left:0}.csp-lang-select{min-height:36px}}
  `;
  document.head.appendChild(style);
  const wrap=document.createElement('div');
  wrap.className='csp-lang-wrap notranslate';
  wrap.setAttribute('translate','no');
  wrap.innerHTML=`<select id="cspLanguageSelect" class="csp-lang-select" aria-label="Jazyk" data-csp-language-select translate="no" data-no-translate="true">${Object.entries(CM_LANGUAGES).map(([code,label])=>`<option value="${code}" translate="no" data-no-translate="true">${label}</option>`).join('')}</select>`;
  const topbar=document.querySelector('.topbar');
  const logout=topbar?.querySelector('#logout');
  if(topbar){
    const host=logout?.parentElement&&topbar.contains(logout.parentElement)?logout.parentElement:topbar;
    if(logout&&logout.parentElement===host)host.insertBefore(wrap,logout);else host.appendChild(wrap);
  }else{
    wrap.style.cssText='position:fixed;top:16px;right:16px;z-index:5000';
    document.body.appendChild(wrap);
  }
  const select=document.getElementById('cspLanguageSelect');
  select.value=currentLanguage();
  select.addEventListener('change',()=>changeLanguage(select.value));
  document.querySelectorAll('.brand,.brand-name,.brand-sub,#clubName').forEach(el=>{el.classList.add('notranslate');el.setAttribute('translate','no')});
}
function injectPermanentkyNavigation(){
  const href=route('permanentky/');
  const active=location.pathname.includes('/permanentky/');
  const nav=document.querySelector('nav[aria-label="Club Manager"]');
  if(nav&&!nav.querySelector('a[href="'+href+'"]')){
    const link=document.createElement('a');
    link.className='nav-link'+(active?' active':'');
    link.href=href;
    link.innerHTML='<span class="nav-icon"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M7 14h4"/></svg></span>Permanentky';
    const reports=nav.querySelector('a[href="'+route('reports/')+'"]');
    if(reports)reports.insertAdjacentElement('afterend',link);else nav.appendChild(link);
  }
  const bottom=document.querySelector('.bottom-nav');
  if(bottom&&!bottom.querySelector('a[href="'+href+'"]')){
    const link=document.createElement('a');
    link.href=href;
    link.textContent='Permanentky';
    if(active)link.style.color='var(--gold)';
    bottom.appendChild(link);
    bottom.style.gridTemplateColumns='repeat('+bottom.children.length+',1fr)';
  }
}
function injectSimulationNavigation(){
  const href=route('simulacia/');
  const active=location.pathname.split('/').filter(Boolean).at(-1)==='simulacia';
  const nav=document.querySelector('nav[aria-label="Club Manager"]');
  if(nav&&!nav.querySelector('a[href="'+href+'"]')){
    const link=document.createElement('a');
    link.className='nav-link'+(active?' active':'');
    link.href=href;
    if(active)link.setAttribute('aria-current','page');
    link.innerHTML='<span class="nav-icon"><svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h2M14 11h2M8 15h2M14 15h2M8 18h2M14 18h2"/></svg></span>Simulácia';
    const passes=nav.querySelector('a[href="'+route('permanentky/')+'"]');
    if(passes)passes.insertAdjacentElement('afterend',link);else nav.appendChild(link);
  }
  const bottom=document.querySelector('.bottom-nav');
  if(bottom&&!bottom.querySelector('a[href="'+href+'"]')){
    const link=document.createElement('a');
    link.href=href;
    link.textContent='Simulácia';
    if(active){link.style.color='var(--gold)';link.setAttribute('aria-current','page')}
    bottom.appendChild(link);
    bottom.style.gridTemplateColumns='repeat('+bottom.children.length+',minmax(75px,1fr))';
    bottom.style.overflowX='auto';
  }
}
function initShell(){
  injectLanguageControl();
  injectPermanentkyNavigation();
  injectSimulationNavigation();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initShell,{once:true});
else initShell();

/* ---------- PIN prístup: majiteľ / manažér / personál ---------- */
const PIN_KEY='csp_cm_pin_access';
const PIN_IDLE_MS=5*60*1000;
const STAFF_PAGES=new Set(['dashboard','reservations','rezervacnykalendar']);
const PIN_EXEMPT=new Set(['login','bar','scoreboard']);
const LEVEL_LABEL={owner:'Majiteľ',manager:'Manažér',staff:'Personál'};
const pageKey=()=>{const p=location.pathname.split('/').filter(Boolean);const k=p.at(-1)||'';return routeNames.has(k)?k:'dashboard';};
let pinClubId=null,pinLastActivity=Date.now();
function pinRead(){try{const v=JSON.parse(sessionStorage.getItem(PIN_KEY)||'null');if(!v||v.club!==pinClubId)return null;if(Date.now()-Number(v.at||0)>PIN_IDLE_MS)return null;return v;}catch(e){return null;}}
function pinWrite(v){try{sessionStorage.setItem(PIN_KEY,JSON.stringify(v));}catch(e){}}
function pinClear(){try{sessionStorage.removeItem(PIN_KEY);}catch(e){}}
function pinTouch(){pinLastActivity=Date.now();const v=pinRead();if(v){v.at=pinLastActivity;pinWrite(v);}}
function pageAllowed(level,key=pageKey()){return level==='owner'||level==='manager'||STAFF_PAGES.has(key);}
function pinStyle(){
  if(document.getElementById('cspPinStyle'))return;
  const s=document.createElement('style');s.id='cspPinStyle';
  s.textContent=`
  .csp-pin-overlay{position:fixed;inset:0;z-index:5000;background:rgba(5,7,8,.96);display:grid;place-items:center;padding:20px;font-family:inherit}
  .csp-pin-card{width:min(360px,100%);background:#0f1415;border:1px solid rgba(255,255,255,.1);border-radius:16px;padding:26px 22px;text-align:center;color:#f3f4f4}
  .csp-pin-card h2{margin:0 0 6px;font-size:20px;color:#e4bb62}.csp-pin-card p{margin:0 0 18px;color:#939a9e;font-size:13px;line-height:1.5}
  .csp-pin-dots{display:flex;justify-content:center;gap:12px;margin:0 0 16px}.csp-pin-dots i{width:14px;height:14px;border-radius:50%;border:2px solid #58df8a}.csp-pin-dots i.on{background:#58df8a}
  .csp-pin-keys{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.csp-pin-keys button{height:56px;border-radius:12px;border:1px solid rgba(255,255,255,.12);background:#151b1c;color:#f3f4f4;font-size:22px;font-weight:700;cursor:pointer}
  .csp-pin-keys button:active{background:#1e2829}.csp-pin-keys .ghost-key{font-size:14px;color:#939a9e}
  .csp-pin-err{min-height:18px;margin:12px 0 0;color:#ff7b7b;font-size:13px}
  .csp-pin-card .csp-pin-btn{margin-top:14px;width:100%;height:44px;border-radius:10px;border:0;background:#58df8a;color:#0b0d0e;font-weight:800;cursor:pointer}
  .cm-locked{opacity:.32!important;pointer-events:none!important;filter:grayscale(1)}
  .csp-pin-user{display:inline-flex;align-items:center;gap:8px;font-size:13px;color:#e4bb62;font-weight:700}
  .csp-pin-user small{color:#939a9e;font-weight:600}`;
  document.head.appendChild(s);
}
function pinPad({title,text,onSubmit}){
  pinStyle();
  return new Promise(resolve=>{
    const o=document.createElement('div');o.className='csp-pin-overlay';
    o.innerHTML=`<div class="csp-pin-card" role="dialog" aria-modal="true"><h2>${esc(title)}</h2><p>${esc(text)}</p><div class="csp-pin-dots">${'<i></i>'.repeat(5)}</div><div class="csp-pin-keys">${[1,2,3,4,5,6,7,8,9].map(n=>`<button type="button" data-k="${n}">${n}</button>`).join('')}<button type="button" class="ghost-key" data-k="clr">Zmazať</button><button type="button" data-k="0">0</button><button type="button" class="ghost-key" data-k="del">⌫</button></div><div class="csp-pin-err"></div></div>`;
    document.body.appendChild(o);
    let pin='',busy=false;
    const dots=[...o.querySelectorAll('.csp-pin-dots i')],err=o.querySelector('.csp-pin-err');
    const draw=()=>dots.forEach((d,i)=>d.classList.toggle('on',i<pin.length));
    const press=async k=>{
      if(busy)return;
      if(k==='del')pin=pin.slice(0,-1);else if(k==='clr')pin='';else if(pin.length<5)pin+=k;
      draw();err.textContent='';
      if(pin.length===5){
        busy=true;
        try{const r=await onSubmit(pin);o.remove();removeEventListener('keydown',kb);resolve(r);}
        catch(e){err.textContent=e.message||'Nesprávny PIN.';pin='';draw();}
        finally{busy=false;}
      }
    };
    const kb=e=>{if(/^[0-9]$/.test(e.key))press(e.key);else if(e.key==='Backspace')press('del');};
    o.addEventListener('click',e=>{const b=e.target.closest('[data-k]');if(b)press(b.dataset.k);});
    addEventListener('keydown',kb);
  });
}
const pinMessage=m=>m.includes('PIN_INVALID')?'Nesprávny PIN.':m.includes('PIN_AMBIGUOUS')?'Tento PIN má viac ľudí. Zmeň ho v časti Personál.':m.includes('PIN_ALREADY_USED')?'Tento PIN už niekto používa.':m.includes('PIN_FORMAT')?'PIN musí mať 5 číslic.':(m||'Chyba overenia PIN.');
async function setupOwnerPin(){
  let first='';
  await pinPad({title:'Nastav PIN majiteľa',text:'Club Manager sa odomyká 5-miestnym PIN-om. Zadaj PIN majiteľa (plný prístup).',onSubmit:async pin=>{first=pin;}});
  await pinPad({title:'Zopakuj PIN',text:'Zadaj ten istý PIN ešte raz.',onSubmit:async pin=>{
    if(pin!==first)throw new Error('PIN sa nezhoduje. Zadaj ho znova.');
    const {error}=await db.rpc('club_manager_set_owner_pin',{p_club_id:pinClubId,p_pin:pin});if(error)throw new Error(pinMessage(error.message));
  }});
  return {club:pinClubId,level:'owner',name:'Majiteľ',employee_id:null,at:Date.now()};
}
async function unlockWithPin(){
  return pinPad({title:'Zadaj PIN',text:'Club Manager je zamknutý. Zadaj svoj 5-miestny PIN.',onSubmit:async pin=>{
    const {data,error}=await db.rpc('club_manager_access_unlock',{p_club_id:pinClubId,p_pin:pin});
    if(error)throw new Error(pinMessage(error.message));
    return {club:pinClubId,level:data.level,name:data.name||LEVEL_LABEL[data.level],employee_id:data.employee_id||null,at:Date.now()};
  }});
}
function applyPinUi(state){
  pinStyle();
  const staff=state.level==='staff';
  document.querySelectorAll('.sidebar a[href], .bottom-nav a[href]').forEach(a=>{
    const href=a.getAttribute('href')||'';
    const m=href.match(/\/clubmanager\/(?:.*\/)?([a-z]+)\/?$/);
    const blocked=staff&&(m?!STAFF_PAGES.has(m[1]):href!=='#');
    a.classList.toggle('cm-locked',blocked);
    if(blocked)a.setAttribute('aria-disabled','true');else a.removeAttribute('aria-disabled');
  });
  document.querySelectorAll('a[href="/profil-ul/"], #logout, #logoutMobile').forEach(el=>el.classList.toggle('cm-locked',staff));
  const bar=document.querySelector('.topbar > div:last-child');
  if(bar){
    let box=document.getElementById('cspPinUser');
    if(!box){box=document.createElement('span');box.id='cspPinUser';box.className='csp-pin-user';bar.prepend(box);}
    box.innerHTML=`${esc(state.name||LEVEL_LABEL[state.level])} <small>${esc(LEVEL_LABEL[state.level]||'')}</small><button type="button" class="ghost" id="cspPinLock">Zamknúť</button>`;
    box.querySelector('#cspPinLock').onclick=()=>pinLock();
  }
}
function pinLock(){pinClear();location.reload();}
async function pinGate(boot){
  if(PIN_EXEMPT.has(pageKey()))return null;
  pinClubId=boot?.club?.id||null;
  if(!pinClubId)return null;
  let state=pinRead();
  if(!state){
    const {data:st}=await db.rpc('club_manager_access_state',{p_club_id:pinClubId});
    state=st?.owner_pin_set?await unlockWithPin():await setupOwnerPin();
    pinWrite(state);
  }
  if(!pageAllowed(state.level)){location.replace(route('dashboard/'));throw new Error('PIN_PAGE_DENIED');}
  const apply=()=>applyPinUi(state);
  apply();setTimeout(apply,300);setTimeout(apply,1200);
  ['click','keydown','pointerdown','touchstart'].forEach(ev=>addEventListener(ev,pinTouch,{passive:true}));
  pinTouch();
  setInterval(()=>{if(Date.now()-pinLastActivity>PIN_IDLE_MS)pinLock();},15000);
  return state;
}

const api={
 db,route,esc,
 async session(){const {data,error}=await db.auth.getSession();if(error)throw error;return data.session;},
 async requireAccess(){
   const session=await api.session();
   if(!session){
     location.replace(route('login/?returnTo=')+encodeURIComponent(location.pathname+location.search));
     throw new Error('LOGIN_REQUIRED');
   }
   const {data,error}=await db.rpc('club_manager_bootstrap');if(error)throw error;
   if(!data?.allowed){
     document.body.innerHTML=`<main class="access-denied"><section><div class="brand-mark">C</div><h1>Club Manager nemáte aktivovaný</h1><p>Prístup určuje oprávnenie účtu.</p><a href="/profil-ul/">Späť na profil</a><button id="logoutDenied">Odhlásiť sa</button></section></main>`;
     document.getElementById('logoutDenied').onclick=async()=>{await db.auth.signOut();location.replace('/login/');};
     throw new Error('PLAN_REQUIRED');
   }
   data.pinAccess=await pinGate(data);
   return data;
 },
 money:v=>`${Number(v||0).toFixed(2)} €`,
 time(seconds){seconds=Math.max(0,Math.floor(Number(seconds||0)));const h=Math.floor(seconds/3600),m=Math.floor((seconds%3600)/60),s=seconds%60;return h?`${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`:`${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;},
 currentSeconds(s){const base=Number(s.accumulated_seconds||0);return s.status==='running'&&s.started_at?base+Math.max(0,Math.floor((Date.now()-new Date(s.started_at).getTime())/1000)):base;},
 scoreboardSport(st){const v=String(st?.sport||'').toLowerCase();return v.includes('dart')||v.includes('šíp')?'darts':v.includes('billiard')||v.includes('biliard')||v.includes('pool')?'billiard':'other';},
 scoreboardUrl(st){const u=new URL('https://connectsportspro.com/scoreboard/');u.searchParams.set('station',st.name);u.searchParams.set('station_id',st.id);u.searchParams.set('sport',api.scoreboardSport(st));u.searchParams.set('lock',st.lock_mode?'1':'0');if(st.token)u.searchParams.set('station_token',st.token);u.searchParams.set('from',location.origin+route('dashboard/'));return u.toString();},
 subscribe(clubId,handler){return db.channel(`cm-${clubId}`).on('postgres_changes',{event:'*',schema:'public',table:'club_manager_live_sessions',filter:`club_id=eq.${clubId}`},handler).on('postgres_changes',{event:'*',schema:'public',table:'stations',filter:`club_id=eq.${clubId}`},handler).on('postgres_changes',{event:'*',schema:'public',table:'reservations',filter:`club_id=eq.${clubId}`},handler).subscribe();},
 async logout(){await db.auth.signOut();location.replace(route('login/'));}
};
const setNetwork=()=>document.documentElement.classList.toggle('offline',!navigator.onLine);
addEventListener('online',setNetwork);addEventListener('offline',setNetwork);setNetwork();
if('serviceWorker'in navigator)navigator.serviceWorker.register('/clubmanager/service-worker.js',{scope:'/clubmanager/',updateViaCache:'none'}).catch(()=>{});
api.pinLock=pinLock;
window.CSPClubManager=api;
})();