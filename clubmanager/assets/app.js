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
window.CSPClubManager=api;
})();