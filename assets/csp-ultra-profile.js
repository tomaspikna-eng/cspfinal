(() => {
'use strict';

const auth=window.cspAuth;
if(!auth) return;

const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));
const params=new URLSearchParams(location.search);
let publicOwnerId=params.get('id');
const publicClubId=params.get('club_id');
const publicMode=params.get('view')==='public' && (!!publicOwnerId || !!publicClubId);

let session=null,profile=null,club=null,venues=[],calendarReservations=[],calendarOffset=0;
let publicTournaments=[],publicEvents=[],publicLeagues=[],publicRankings=[],publicBookingSlots=[],selectedPublicBookingSlots=new Map(),publicBookingDate=null,publicBookingWeekAnchor=null,selectedPublicBookingSport=null;

const dayKeys=['mon','tue','wed','thu','fri','sat','sun'];
const dayLabels=['Po','Ut','St','Št','Pi','So','Ne'];
const dayInputIds=['settingsMon','settingsTue','settingsWed','settingsThu','settingsFri','settingsSat','settingsSun'];

function initials(name){
  return String(name||'CSP').trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase()||'CSP';
}
function fmtDate(v){
  if(!v)return 'Člen CSP';
  return 'Člen od '+new Date(v).toLocaleDateString('sk-SK',{month:'long',year:'numeric'});
}
function todayRange(){
  const a=new Date();a.setHours(0,0,0,0);
  const b=new Date(a);b.setDate(b.getDate()+1);
  return [a.toISOString(),b.toISOString()];
}
function weekStart(base=new Date()){
  const d=new Date(base);d.setHours(0,0,0,0);
  const n=(d.getDay()+6)%7;d.setDate(d.getDate()-n);
  return d;
}
function applyPublicMode(){
  document.body.classList.remove('is-admin');
  document.body.classList.add('public-mode');
  document.querySelectorAll('.plan-create,#editProfile,#profileSettingsBtn,#logoutBtn,#mobileLogout').forEach(el=>el?.remove());
  document.querySelectorAll('a[href^="/clubmanager/"]').forEach(el=>el.style.display='none');
  const account=$('accountToggle');if(account)account.style.display='none';
}
function openSettings(){
  if(publicMode)return;
  $('settingsName').value=club?.name||profile?.full_name||'';
  $('settingsBio').value=profile?.bio||'';
  $('settingsAddress').value=club?.address_line1||'';
  $('settingsPostalCode').value=club?.postal_code||'';
  $('settingsCity').value=club?.city||'';
  $('settingsCountry').value=club?.country||'';
  const hours=club?.opening_hours||{};
  dayKeys.forEach((key,i)=>$(dayInputIds[i]).value=hours[key]||'');
  renderAvatarPreview();
  $('settingsOverlay').classList.add('show');
}
function renderAvatarPreview(){
  const root=$('avatarPreview');if(!root)return;
  root.replaceChildren();
  if(profile?.avatar_url){const img=new Image();img.src=profile.avatar_url;img.alt='Profilová fotografia';root.append(img);}
  else{const mark=document.createElement('span');mark.id='avatarInitials';mark.textContent=initials(club?.name||profile?.full_name||'Klub');root.append(mark);}
}
// Rovnaký editor fotografie ako v hráčskom profile; len pre majiteľa účtu.
function enableAvatarEditor(){
  if(publicMode||document.querySelector('script[data-avatar-editor]'))return;
  $('avatarButton')?.addEventListener('click',()=>$('avatarInput').click());
  const script=document.createElement('script');
  script.src='/assets/csp-avatar-crop.js?v=20260923-avatar-upload-1';
  script.setAttribute('data-avatar-editor','1');
  document.head.appendChild(script);
}
function closeSettings(){ $('settingsOverlay')?.classList.remove('show'); }

function renderIdentity(){
  const name=club?.name||profile?.full_name||'Klub';
  $('profileName').textContent=name;
  $('accountName') && ($('accountName').textContent=name);
  $('profileInitials').textContent=initials(name);
  $('accountAvatar') && ($('accountAvatar').textContent=initials(name));
  $('memberSince').textContent=fmtDate(club?.created_at||profile?.created_at);
  $('profileQuote').textContent=profile?.bio ? '„'+profile.bio+'“' : '';
  const location=[club?.address_line1,club?.postal_code,club?.city,club?.country].filter(Boolean).join(', ');
  $('profileLocationLine').textContent=[club?.city,club?.country&&window.CSPFlags?CSPFlags.name(club.country):club?.country].filter(Boolean).join(', ')||'Klubový účet';
  { const f=window.CSPFlags&&CSPFlags.img(club?.country,{h:13}); if(f)$('profileLocationLine').prepend(f); }
  $('profileLocation').textContent=location||'Adresa nie je nastavená';
  if(profile?.avatar_url){
    $('profileAvatar').src=profile.avatar_url;
    $('profileAvatar').hidden=false;
    $('profilePortrait').classList.add('has-image');
    if(publicMode){
      const img=$('profileAvatar');
      img.style.objectPosition=`${profile.avatar_position_x??50}% ${profile.avatar_position_y??50}%`;
      img.style.transform=`scale(${profile.avatar_zoom??1})`;
    }
  }
}

function renderActivity(tournaments,events){
  const items=[];
  (tournaments||[]).forEach(t=>items.push({
    icon:'🏆',title:t.name||'Turnaj',body:[t.sport,t.status].filter(Boolean).join(' · '),time:t.date||t.created_at,
    href:t.id?'/turnament/?id='+encodeURIComponent(t.id):'/turnament/'
  }));
  (events||[]).forEach(e=>items.push({
    icon:'▣',title:e.title||'Udalosť',body:[e.sport,e.status].filter(Boolean).join(' · '),time:e.starts_at||e.created_at,
    href:e.id?'/udalost/?id='+encodeURIComponent(e.id):'/udalost/'
  }));
  items.sort((a,b)=>new Date(b.time||0)-new Date(a.time||0));
  $('activityList').innerHTML=items.length?items.slice(0,5).map(x=>`<a class="activity-row" href="${esc(x.href)}"><span class="activity-symbol">${esc(x.icon)}</span><div><b>${esc(x.title)}</b><p>${esc(x.body||'')}</p></div><time>${x.time?new Date(x.time).toLocaleDateString('sk-SK'):'—'}</time></a>`).join(''):'<div class="empty-row">Zatiaľ bez udalostí alebo turnajov.</div>';
}

function renderPublicTab(tab){
  if(!publicMode)return;
  document.querySelectorAll('[data-public-tab]').forEach(btn=>btn.classList.toggle('active',btn.dataset.publicTab===tab));
  const title=$('activityList')?.closest('.activity-calendar-panel')?.querySelector('.panel-title h2');
  const sub=$('activityList')?.closest('.activity-calendar-panel')?.querySelector('.panel-subtitle');
  const link=$('activityList')?.closest('.activity-calendar-panel')?.querySelector('.panel-title a');
  if(!title||!sub||!link)return;

  if(tab==='overview'){
    title.textContent='Kalendár aktivít';
    sub.textContent='Turnaje, ligy a udalosti klubu na jednom mieste';
    link.hidden=false;
    link.href='/kalendar-turnajov/';
    link.textContent='Otvoriť kalendár →';
    renderActivity(publicTournaments,publicEvents);
    return;
  }

  link.hidden=true;
  if(tab==='tournaments'){
    title.textContent='Turnaje klubu';
    sub.textContent='Verejné turnaje organizované klubom';
    $('activityList').innerHTML=publicTournaments.length?'<div class="public-section-list">'+publicTournaments.map(t=>`<a class="public-section-row" href="/turnament/?id=${encodeURIComponent(t.id)}"><span class="public-section-icon">🏆</span><span><b>${esc(t.name||'Turnaj')}</b><span>${esc([t.sport,t.discipline,t.status].filter(Boolean).join(' · '))}</span></span><em>${t.date?new Date(t.date+'T12:00:00').toLocaleDateString('sk-SK'):'DETAIL'}</em></a>`).join('')+'</div>':'<div class="empty-row">Klub zatiaľ nemá verejné turnaje.</div>';
    return;
  }
  if(tab==='leagues'){
    title.textContent='Ligy klubu';
    sub.textContent='Verejné ligové súťaže klubu';
    $('activityList').innerHTML=publicLeagues.length?'<div class="public-section-list">'+publicLeagues.map(l=>`<a class="public-section-row" href="/ligy/?id=${encodeURIComponent(l.id)}"><span class="public-section-icon">◆</span><span><b>${esc(l.name||'Liga')}</b><span>${esc([l.sport,l.discipline,l.season_name].filter(Boolean).join(' · '))}</span></span><em>DETAIL →</em></a>`).join('')+'</div>':'<div class="empty-row">Klub zatiaľ nemá verejné ligy.</div>';
    return;
  }
  if(tab==='rankings'){
    title.textContent='Rebríčky klubu';
    sub.textContent='Verejné rebríčky a série klubu';
    $('activityList').innerHTML=publicRankings.length?'<div class="public-section-list">'+publicRankings.map(r=>`<a class="public-section-row" href="/rebricek/?id=${encodeURIComponent(r.id)}"><span class="public-section-icon">▤</span><span><b>${esc(r.title||'Rebríček')}</b><span>${esc([r.sport,r.discipline,r.status].filter(Boolean).join(' · '))}</span></span><em>OTVORIŤ →</em></a>`).join('')+'</div>':'<div class="empty-row">Klub zatiaľ nemá verejné rebríčky.</div>';
  }
}


function normalizeOpeningValue(value){
  const raw=String(value||'').trim();
  if(!raw)return 'Nenastavené';
  if(/zatvor|closed/i.test(raw))return 'Zatvorené';
  let m=raw.match(/^(\d{1,2})(?::(\d{2}))?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?$/);
  if(m){
    const sh=String(Math.min(23,Number(m[1]))).padStart(2,'0'),sm=String(Number(m[2]||0)).padStart(2,'0');
    const eh=String(Math.min(24,Number(m[3]))).padStart(2,'0'),em=String(Number(m[4]||0)).padStart(2,'0');
    return sh+':'+sm+'–'+eh+':'+em;
  }
  m=raw.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);
  if(m&&Number(m[1])<=24&&Number(m[2])<=24){
    return String(Number(m[1])).padStart(2,'0')+':00–'+String(Number(m[2])).padStart(2,'0')+':00';
  }
  return raw;
}

function renderOpeningHours(){
  const labels=['Pondelok','Utorok','Streda','Štvrtok','Piatok','Sobota','Nedeľa'];
  const hours=club?.opening_hours||{};
  const target=$('openingHoursList');
  if(!target)return;
  target.innerHTML=dayKeys.map((key,i)=>{
    const value=normalizeOpeningValue(hours[key]);
    const closed=value==='Zatvorené';
    return `<div class="venue-row ${closed?'is-closed':'is-open'}"><span class="venue-icon">◷</span><span><b>${labels[i]}</b><span>${esc(value)}</span></span><span class="venue-state ${closed?'closed':'open'}">${closed?'ZATVORENÉ':'OTVORENÉ'}</span></div>`;
  }).join('');
}

function renderReservationCalendar(){
  const start=weekStart();
  start.setDate(start.getDate()+calendarOffset*7);
  const end=new Date(start);end.setDate(end.getDate()+7);
  $('calendarTitle').textContent=start.toLocaleDateString('sk-SK',{day:'numeric',month:'short'})+' – '+new Date(end.getTime()-86400000).toLocaleDateString('sk-SK',{day:'numeric',month:'short'});
  const today=new Date();today.setHours(0,0,0,0);

  const days=[];
  for(let i=0;i<7;i++){
    const d=new Date(start);d.setDate(d.getDate()+i);
    const next=new Date(d);next.setDate(next.getDate()+1);
    const count=calendarReservations.filter(r=>{
      const x=new Date(r.starts_at);
      return x>=d&&x<next&&r.status!=='cancelled';
    }).length;
    const bookingDate=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
    days.push(`<div class="reservation-day ${d.getTime()===today.getTime()?'today':''}" data-booking-date="${bookingDate}"><span>${dayLabels[i]}</span><b>${d.getDate()}</b><small>${count} rez.</small></div>`);
  }
  $('reservationWeek').innerHTML=days.join('');

  const rows=calendarReservations.filter(r=>{
    const x=new Date(r.starts_at);
    return x>=start&&x<end&&r.status!=='cancelled';
  }).sort((a,b)=>new Date(a.starts_at)-new Date(b.starts_at));

  $('calendarReservationCount').textContent=String(rows.length);
  $('publicReservationList').innerHTML=rows.length?rows.slice(0,8).map(r=>{
    const d=new Date(r.starts_at);
    const station=r.station_name||r.station_name_snapshot||'Rezervácia';
    const detail=publicMode?'Obsadené':(r.customer_name||'Obsadené');
    return `<div class="public-reservation"><time>${d.toLocaleDateString('sk-SK',{weekday:'short'})}<br>${d.toLocaleTimeString('sk-SK',{hour:'2-digit',minute:'2-digit'})}</time><div><b>${esc(station)}</b><span>${esc(detail)}</span></div></div>`;
  }).join(''):'<div class="empty-row">V tomto týždni nie sú rezervácie.</div>';
}

async function loadPublic(){
  applyPublicMode();
  if(!publicOwnerId && publicClubId){
    const {data:clubOwner,error:clubOwnerError}=await auth.client.from('clubs').select('owner_id').eq('id',publicClubId).maybeSingle();
    if(clubOwnerError)throw clubOwnerError;
    publicOwnerId=clubOwner?.owner_id||null;
  }
  if(!publicOwnerId)throw new Error('Klub sa nenašiel.');
  const {data,error}=await auth.client.rpc('get_public_club_profile',{p_owner_id:publicOwnerId});
  if(error)throw error;
  if(!data?.club)throw new Error('Klub sa nenašiel.');
  profile=data.profile||{};
  club=data.club||{};
  venues=Array.isArray(data.venues)?data.venues:[];
  publicTournaments=Array.isArray(data.tournaments)?data.tournaments:[];
  publicEvents=Array.isArray(data.events)?data.events:[];
  const [cropRes,leagueRes,rankingRes]=await Promise.all([
    auth.client.from('profiles').select('avatar_position_x,avatar_position_y,avatar_zoom').eq('id',publicOwnerId).maybeSingle(),
    auth.client.from('leagues').select('id,name,sport,discipline,season_name,status,visibility').eq('owner_id',publicOwnerId).neq('status','draft').in('visibility',['public','unlisted']).order('created_at',{ascending:false}),
    auth.client.from('event_series').select('id,title,sport,discipline,status,visibility,club_id,owner_id').eq('club_id',club.id).eq('visibility','public').in('status',['published','completed']).order('created_at',{ascending:false})
  ]);
  if(!cropRes.error&&cropRes.data)Object.assign(profile,cropRes.data);
  publicLeagues=leagueRes.error?[]:(leagueRes.data||[]);
  publicRankings=rankingRes.error?[]:(rankingRes.data||[]);

  const calFrom=weekStart();calFrom.setDate(calFrom.getDate()-7);
  const calTo=new Date(calFrom);calTo.setDate(calTo.getDate()+49);
  const {data:res,error:resError}=await auth.client.rpc('get_public_club_reservations',{
    p_owner_id:publicOwnerId,p_from:calFrom.toISOString(),p_to:calTo.toISOString()
  });
  if(resError)throw resError;
  calendarReservations=Array.isArray(res)?res:[];

  renderIdentity();
  renderPublicTab('overview');
  renderOpeningHours();
  renderReservationCalendar();

  const bookingBtn=$('publicBookingBtn');
  if(bookingBtn&&club?.id){
    const {data:bookingContext}=await auth.client.rpc('get_public_club_booking_context',{p_club_id:club.id});
    const ctxRow=Array.isArray(bookingContext)?bookingContext[0]:bookingContext;
    if(ctxRow?.booking_enabled){
      bookingBtn.hidden=false;
      bookingBtn.href='/rezervacia/?club_id='+encodeURIComponent(club.id);
    }
  }

  $('statTournaments').textContent=String(publicTournaments.length);
  $('statReservations').textContent='—';
  $('statVenues').textContent=String(venues.length);
  $('activeStations').textContent='—';
  $('stationSummary').textContent='Verejný profil';
  $('todayReservations').textContent=String(calendarReservations.filter(r=>{
    const a=new Date();a.setHours(0,0,0,0);const b=new Date(a);b.setDate(b.getDate()+1);const x=new Date(r.starts_at);return x>=a&&x<b;
  }).length);
  $('nextReservation').textContent='Verejný kalendár';
  $('employeeCount').textContent='—';
  $('employeeSummary').textContent='Neverejné';
  $('pageState').hidden=true;
}

async function loadPrivate(){
  const s=await auth.getSession();
  session=s.data?.session||null;
  if(!session){ location.replace('/login/?returnTo='+encodeURIComponent(location.pathname)); return; }

  const pr=await auth.getCurrentProfile(session.user);
  if(pr.error) throw pr.error;
  profile=pr.data||null;
  document.body.classList.toggle('is-admin',!!profile?.is_admin);

  const role=String(profile?.role||'').toLowerCase();
  const plan=String(profile?.plan||'').toLowerCase();
  if(!(profile?.is_admin||role==='club'||role==='organization'||plan==='ultra'||plan==='elite')){
    location.replace('/profil/');
    return;
  }

  const clubRes=await auth.client.from('clubs')
    .select('id,name,created_at,address_line1,postal_code,city,country,opening_hours')
    .eq('owner_id',session.user.id).maybeSingle();
  if(clubRes.error) throw clubRes.error;
  club=clubRes.data||null;
  renderIdentity();
  enableAvatarEditor();

  if(!club){
    $('activityList').innerHTML='<div class="empty-row">Klub ešte nie je vytvorený.</div>';
    $('pageState').hidden=true;
    return;
  }

  const [todayStart,todayEnd]=todayRange();
  const calFrom=weekStart();calFrom.setDate(calFrom.getDate()-7);
  const calTo=new Date(calFrom);calTo.setDate(calTo.getDate()+49);

  const [tournamentsRes,eventsRes,resCountRes,venuesRes,employeesRes,activeRes,nextRes,calendarRes]=await Promise.all([
    auth.client.from('tournaments').select('id,name,sport,status,date,created_at').eq('owner_id',session.user.id).order('created_at',{ascending:false}).limit(8),
    auth.client.from('events').select('id,title,sport,status,starts_at,created_at').or('club_id.eq.'+club.id+',owner_id.eq.'+session.user.id).order('starts_at',{ascending:false}).limit(8),
    auth.client.from('reservations').select('id',{count:'exact',head:true}).eq('club_id',club.id).gte('starts_at',todayStart).lt('starts_at',todayEnd).neq('status','cancelled'),
    auth.client.from('venues').select('id,name,sport,description,is_active').eq('club_id',club.id).order('created_at',{ascending:true}),
    auth.client.from('club_employees').select('id',{count:'exact',head:true}).eq('club_id',club.id).eq('is_active',true),
    auth.client.from('club_manager_live_sessions').select('id,station_id,status').eq('club_id',club.id).in('status',['running','paused']),
    auth.client.from('reservations').select('id,starts_at,station_name_snapshot').eq('club_id',club.id).gte('starts_at',new Date().toISOString()).neq('status','cancelled').order('starts_at',{ascending:true}).limit(1),
    auth.client.from('reservations').select('id,starts_at,customer_name,station_name_snapshot,status').eq('club_id',club.id).gte('starts_at',calFrom.toISOString()).lt('starts_at',calTo.toISOString()).order('starts_at',{ascending:true})
  ]);

  const all=[tournamentsRes,eventsRes,resCountRes,venuesRes,employeesRes,activeRes,nextRes,calendarRes];
  const errors=all.map(x=>x.error).filter(Boolean);
  if(errors.length)console.warn('[profil-ul] partial data errors',errors);

  const tournaments=tournamentsRes.data||[];
  const events=eventsRes.data||[];
  venues=venuesRes.data||[];
  calendarReservations=calendarRes.data||[];
  const reservationsToday=Number(resCountRes.count||0);
  const employees=Number(employeesRes.count||0);
  const active=activeRes.data||[];
  const next=nextRes.data?.[0]||null;

  $('statTournaments').textContent=String(tournaments.length);
  $('statReservations').textContent=String(reservationsToday);
  $('statVenues').textContent=String(venues.length);
  $('activeStations').textContent=String(active.length);
  $('stationSummary').textContent=active.length?active.length+' aktívnych staníc':'Žiadne aktívne stanice';
  $('todayReservations').textContent=String(reservationsToday);
  $('nextReservation').textContent=next?'Najbližšia '+new Date(next.starts_at).toLocaleTimeString('sk-SK',{hour:'2-digit',minute:'2-digit'}):'Bez ďalšej rezervácie';
  $('employeeCount').textContent=String(employees);

  renderActivity(tournaments,events);
  renderOpeningHours();
  renderReservationCalendar();
  $('pageState').hidden=true;
}

$('menuToggle')?.addEventListener('click',()=>$('sidebar').classList.toggle('open'));
document.querySelectorAll('[data-route]').forEach(b=>b.addEventListener('click',e=>{
  if(publicMode&&b.dataset.publicTab){e.preventDefault();return;}
  location.href=b.dataset.route;
}));
$('globalSearch')?.addEventListener('submit',e=>{e.preventDefault();const q=$('globalSearchInput').value.trim();if(q)location.href='/search/?q='+encodeURIComponent(q)});
$('accountToggle')?.addEventListener('click',e=>{if(publicMode||e.target.closest('.notification'))return;e.stopPropagation();$('accountMenu')?.classList.toggle('show')});
document.addEventListener('click',e=>{if(!e.target.closest('#accountToggle'))$('accountMenu')?.classList.remove('show')});
$('profileSettingsBtn')?.addEventListener('click',e=>{e.stopPropagation();$('accountMenu')?.classList.remove('show');openSettings()});
$('editProfile')?.addEventListener('click',openSettings);
// Po uložení novej fotografie editor zmení jej src; zobraz ju aj na profile bez obnovenia stránky.
$('profileAvatar')?.addEventListener('load',e=>{
  if(publicMode||!profile)return;
  profile.avatar_url=e.target.src;
  e.target.hidden=false;
  $('profilePortrait').classList.add('has-image');
});
$('settingsCancel')?.addEventListener('click',closeSettings);
$('settingsOverlay')?.addEventListener('click',e=>{if(e.target===e.currentTarget)closeSettings()});
$('calendarPrev')?.addEventListener('click',()=>{calendarOffset=Math.max(-1,calendarOffset-1);renderReservationCalendar()});
$('calendarNext')?.addEventListener('click',()=>{calendarOffset=Math.min(5,calendarOffset+1);renderReservationCalendar()});
document.querySelectorAll('[data-public-tab]').forEach(btn=>btn.addEventListener('click',e=>{
  if(!publicMode)return;
  e.preventDefault();
  renderPublicTab(btn.dataset.publicTab);
}));
function bookingDateKey(date){
  const d=new Date(date);
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}
function sportLabel(value){
  const raw=String(value||'').trim();
  const key=raw.toLowerCase();
  const map={billiard:'Biliard',biliard:'Biliard',pool:'Biliard',darts:'Šípky','šípky':'Šípky',sipky:'Šípky',bowling:'Bowling',squash:'Squash','table tennis':'Stolný tenis','stolny tenis':'Stolný tenis','stolný tenis':'Stolný tenis',cards:'Karty',karty:'Karty'};
  return map[key]||raw.charAt(0).toUpperCase()+raw.slice(1);
}
function renderPublicBookingWeek(){
  if(!publicBookingWeekAnchor)return;
  const start=new Date(publicBookingWeekAnchor);
  const end=new Date(start);end.setDate(end.getDate()+6);
  $('publicBookingWeekTitle').textContent=start.toLocaleDateString('sk-SK',{day:'numeric',month:'short'})+' – '+end.toLocaleDateString('sk-SK',{day:'numeric',month:'short'});
  const today=new Date();today.setHours(0,0,0,0);
  const days=[];
  for(let i=0;i<7;i++){
    const d=new Date(start);d.setDate(d.getDate()+i);
    const key=bookingDateKey(d);
    const past=d<today;
    const active=key===publicBookingDate;
    days.push(`<button type="button" class="public-booking-day ${active?'active':''} ${past?'past':''}" data-booking-day="${key}" ${past?'disabled':''}><span>${dayLabels[i]}</span><b>${d.getDate()}</b><small>${active?'Vybrané':'Vybrať'}</small></button>`);
  }
  $('publicBookingWeek').innerHTML=days.join('');
}
function renderBookingSports(){
  const sports=[...new Set(publicBookingSlots.map(x=>String(x.sport||'').trim()).filter(Boolean))];
  if(!sports.length){
    selectedPublicBookingSport=null;
    $('publicBookingSports').innerHTML='';
    return;
  }
  if(!selectedPublicBookingSport||!sports.includes(selectedPublicBookingSport)) selectedPublicBookingSport=sports[0];
  $('publicBookingSports').innerHTML=sports.map(s=>`<button type="button" class="public-booking-sport ${s===selectedPublicBookingSport?'active':''}" data-booking-sport="${esc(s)}">${esc(sportLabel(s))}</button>`).join('');
}
function slotKey(slot){return String(slot.station_id)+'|'+String(slot.starts_at)}
function timeLabel(iso){return new Date(iso).toLocaleTimeString('sk-SK',{hour:'2-digit',minute:'2-digit'})}
function renderBookingMatrix(){
  const grid=$('publicBookingGrid');
  const rows=publicBookingSlots.filter(x=>String(x.sport||'')===String(selectedPublicBookingSport||''));
  if(!rows.length){
    grid.innerHTML='<div class="empty-row">Pre tento šport nie sú v daný deň dostupné športoviská.</div>';
    return;
  }
  const times=[...new Map(rows.map(x=>[String(x.starts_at),x])).values()].sort((a,b)=>new Date(a.starts_at)-new Date(b.starts_at));
  const stations=[...new Map(rows.map(x=>[String(x.station_id),x])).values()];
  const head=times.map(x=>`<th>${timeLabel(x.starts_at)}</th>`).join('');
  const body=stations.map(st=>{
    const cells=times.map(t=>{
      const slot=rows.find(x=>String(x.station_id)===String(st.station_id)&&String(x.starts_at)===String(t.starts_at));
      if(!slot)return '<td class="booking-slot-cell blocked">—</td>';
      const state=slot.state==='available'?'available':slot.state==='occupied'?'occupied':'blocked';
      const text=state==='available'?'Voľné':state==='occupied'?'Obsadené':'—';
      const selected=selectedPublicBookingSlots.has(slotKey(slot))?' selected':'';
      const attrs=state==='available'?` data-booking-slot-key="${esc(slotKey(slot))}"`:'';
      return `<td class="booking-slot-cell ${state}${selected}"${attrs}>${text}</td>`;
    }).join('');
    const price=Number(st.base_hourly_rate||0);
    const priceText=price>0?price.toLocaleString('sk-SK',{minimumFractionDigits:0,maximumFractionDigits:2})+' € / h':'';
    return `<tr><th>${esc(st.station_name||'Športovisko')}<small>${esc(priceText)}</small></th>${cells}</tr>`;
  }).join('');
  grid.innerHTML=`<table class="booking-grid-table"><thead><tr><th>${esc(sportLabel(selectedPublicBookingSport))}</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
function clearBookingSelection(){
  selectedPublicBookingSlots.clear();
  $('publicBookingDetails').hidden=true;
  $('publicBookingSelection').textContent='';
  syncBookingSubmit();
  renderBookingMatrix();
}
/* Vybrané hodiny zoskupené po stoloch do súvislých blokov = jednotlivé rezervácie. */
function bookingGroups(){
  const byStation=new Map();
  for(const x of selectedPublicBookingSlots.values()){
    if(!byStation.has(x.station_id))byStation.set(x.station_id,[]);
    byStation.get(x.station_id).push(x);
  }
  const groups=[];
  for(const list of byStation.values()){
    list.sort((a,b)=>new Date(a.starts_at)-new Date(b.starts_at));
    let g=null;
    for(const x of list){
      if(g&&new Date(g.ends_at).getTime()===new Date(x.starts_at).getTime()){g.ends_at=x.ends_at;g.hours++;}
      else{g={station_id:x.station_id,station_name:x.station_name,rate:Number(x.base_hourly_rate||0),starts_at:x.starts_at,ends_at:x.ends_at,hours:1};groups.push(g);}
    }
  }
  return groups.sort((a,b)=>new Date(a.starts_at)-new Date(b.starts_at)||String(a.station_name).localeCompare(String(b.station_name)));
}
function renderBookingSelection(){
  const groups=bookingGroups();
  if(!groups.length){$('publicBookingDetails').hidden=true;$('publicBookingSelection').textContent='';return;}
  const date=new Date(groups[0].starts_at);
  const hours=groups.reduce((a,g)=>a+g.hours,0);
  const price=groups.reduce((a,g)=>a+g.hours*g.rate,0);
  const money=v=>v.toLocaleString('sk-SK',{minimumFractionDigits:0,maximumFractionDigits:2})+' €';
  $('publicBookingSelection').innerHTML='Vybrané · '+esc(date.toLocaleDateString('sk-SK',{day:'numeric',month:'long'}))+':'
    +groups.map(g=>`<br><strong>${esc(g.station_name||'Športovisko')}</strong> · ${timeLabel(g.starts_at)} – ${timeLabel(g.ends_at)} (${g.hours} h)`).join('')
    +`<br>Spolu: <strong>${hours} h${price>0?' · '+money(price):''}</strong>`;
  $('publicBookingDetails').hidden=false;
}
function toggleBookingSlot(slot){
  const key=slotKey(slot);
  if(selectedPublicBookingSlots.has(key))selectedPublicBookingSlots.delete(key);
  else selectedPublicBookingSlots.set(key,slot);
  renderBookingSelection();
  syncBookingSubmit();
  renderBookingMatrix();
  if(selectedPublicBookingSlots.size===1&&selectedPublicBookingSlots.has(key))$('publicBookingDetails').scrollIntoView({behavior:'smooth',block:'nearest'});
}
function syncBookingSubmit(){
  const submit=$('publicBookingSubmit');
  if(!submit)return;
  const valid=!!(
    $('publicBookingFirstName')?.value.trim() &&
    $('publicBookingLastName')?.value.trim() &&
    $('publicBookingEmail')?.value.trim() &&
    $('publicBookingPhone')?.value.trim() &&
    selectedPublicBookingSlots.size>0
  );
  submit.disabled=!valid;
}
async function loadPublicBookingDay(date){
  if(!club?.id)return;
  publicBookingDate=date;
  selectedPublicBookingSlots.clear();
  renderPublicBookingWeek();
  $('publicBookingDetails').hidden=true;
  const msg=$('publicBookingMessage');
  msg.textContent='';
  msg.classList.remove('error');
  $('publicBookingTitle').textContent='Rezervácie · '+new Date(date+'T12:00:00').toLocaleDateString('sk-SK',{weekday:'long',day:'numeric',month:'long'});
  $('publicBookingSubtitle').textContent='Načítavam dostupnosť…';
  $('publicBookingSports').innerHTML='';
  $('publicBookingGrid').innerHTML='<div class="empty-row">Načítavam…</div>';
  try{
    const {data,error}=await auth.client.rpc('get_public_booking_calendar',{p_club_id:club.id,p_day:date});
    if(error)throw error;
    const daySlots=Array.isArray(data)?data:[];
    /* Rezervácia môže začať najneskôr hodinu pred zatváracou hodinou; časy, ktoré už začali, sa neponúkajú. */
    const closeAt=daySlots.reduce((m,x)=>Math.max(m,new Date(x.ends_at).getTime()),0);
    const lastStart=closeAt-60*60*1000,now=Date.now();
    publicBookingSlots=daySlots.filter(x=>{const t=new Date(x.starts_at).getTime();return t>now&&t<=lastStart;});
    renderBookingSports();
    renderBookingMatrix();
    $('publicBookingSubtitle').textContent=publicBookingSlots.length
      ?'Klikni na voľný čas v tabuľke.'
      :'V tento deň nie sú k dispozícii žiadne rezervačné časy.';
  }catch(err){
    $('publicBookingSubtitle').textContent='Dostupnosť sa nepodarilo načítať.';
    $('publicBookingGrid').innerHTML='';
    msg.textContent=err?.message||'Chyba rezervačného systému.';
    msg.classList.add('error');
  }
}
async function openInlineBooking(date){
  if(!club?.id)return;
  publicBookingWeekAnchor=weekStart(new Date(date+'T12:00:00'));
  selectedPublicBookingSport=null;
  $('publicBookingInline').hidden=false;
  document.body.style.overflow='hidden';
  await loadPublicBookingDay(date);
}
function closeInlineBooking(){
  const panel=$('publicBookingInline');
  if(panel)panel.hidden=true;
  document.body.style.overflow='';
  selectedPublicBookingSlots.clear();
  selectedPublicBookingSport=null;
  publicBookingSlots=[];
  $('publicBookingDetails') && ($('publicBookingDetails').hidden=true);
}
async function refreshPublicReservationData(){
  if(!club?.id)return;
  const calFrom=weekStart();calFrom.setDate(calFrom.getDate()-7);
  const calTo=new Date(calFrom);calTo.setDate(calTo.getDate()+49);
  let data,error;
  if(publicMode){
    const result=await auth.client.rpc('get_public_club_reservations',{p_owner_id:publicOwnerId,p_from:calFrom.toISOString(),p_to:calTo.toISOString()});
    data=result.data;error=result.error;
  }else{
    const result=await auth.client.from('reservations').select('starts_at,ends_at,station_name_snapshot,status').eq('club_id',club.id).gte('starts_at',calFrom.toISOString()).lt('starts_at',calTo.toISOString()).neq('status','cancelled').order('starts_at',{ascending:true});
    data=(result.data||[]).map(r=>({starts_at:r.starts_at,ends_at:r.ends_at,station_name:r.station_name_snapshot,status:r.status}));error=result.error;
  }
  if(!error)calendarReservations=Array.isArray(data)?data:[];
  renderReservationCalendar();
}
$('reservationWeek')?.addEventListener('click',e=>{
  if(!club?.id)return;
  const day=e.target.closest('.reservation-day[data-booking-date]');
  if(day)openInlineBooking(day.dataset.bookingDate);
});
$('calendarOpen')?.addEventListener('click',e=>{
  e.preventDefault();
  if(!club?.id)return;
  const d=new Date();
  openInlineBooking(d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'));
});
$('publicBookingWeek')?.addEventListener('click',e=>{
  const day=e.target.closest('[data-booking-day]');
  if(!day||day.disabled)return;
  selectedPublicBookingSport=null;
  loadPublicBookingDay(day.dataset.bookingDay);
});
$('publicBookingWeekPrev')?.addEventListener('click',()=>{
  if(!publicBookingWeekAnchor)return;
  publicBookingWeekAnchor.setDate(publicBookingWeekAnchor.getDate()-7);
  selectedPublicBookingSport=null;
  loadPublicBookingDay(bookingDateKey(publicBookingWeekAnchor));
});
$('publicBookingWeekNext')?.addEventListener('click',()=>{
  if(!publicBookingWeekAnchor)return;
  publicBookingWeekAnchor.setDate(publicBookingWeekAnchor.getDate()+7);
  selectedPublicBookingSport=null;
  loadPublicBookingDay(bookingDateKey(publicBookingWeekAnchor));
});
$('publicBookingSports')?.addEventListener('click',e=>{
  const button=e.target.closest('[data-booking-sport]');
  if(!button)return;
  selectedPublicBookingSport=button.dataset.bookingSport;
  clearBookingSelection();
  renderBookingSports();
});
$('publicBookingGrid')?.addEventListener('click',e=>{
  const cell=e.target.closest('[data-booking-slot-key]');
  if(!cell)return;
  const slot=publicBookingSlots.find(x=>slotKey(x)===cell.dataset.bookingSlotKey);
  if(slot&&slot.state==='available')toggleBookingSlot(slot);
});
$('publicBookingClose')?.addEventListener('click',closeInlineBooking);
$('publicBookingInline')?.addEventListener('click',e=>{if(e.target===e.currentTarget)closeInlineBooking()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('publicBookingInline')?.hidden)closeInlineBooking()});
['publicBookingFirstName','publicBookingLastName','publicBookingEmail','publicBookingPhone'].forEach(id=>{
  $(id)?.addEventListener('input',syncBookingSubmit);
});
$('publicBookingForm')?.addEventListener('submit',async e=>{
  e.preventDefault();
  if(!club?.id||!selectedPublicBookingSlots.size)return;
  const firstName=$('publicBookingFirstName').value.trim();
  const lastName=$('publicBookingLastName').value.trim();
  const email=$('publicBookingEmail').value.trim();
  const phone=$('publicBookingPhone').value.trim();
  const msg=$('publicBookingMessage'),submit=$('publicBookingSubmit');
  msg.textContent='';msg.classList.remove('error');
  if(!firstName||!lastName||!email||!phone){
    msg.textContent='Vyplň meno, priezvisko, e-mail a telefón.';
    msg.classList.add('error');
    return;
  }
  submit.disabled=true;submit.textContent='Potvrdzujem…';
  try{
    const groups=bookingGroups();
    const done=[];
    for(const g of groups){
      const {error}=await auth.client.rpc('create_public_reservation',{
        p_club_id:club.id,
        p_station_id:g.station_id,
        p_starts_at:g.starts_at,
        p_ends_at:g.ends_at,
        p_customer_name:(firstName+' '+lastName).trim(),
        p_customer_email:email,
        p_customer_phone:phone,
        p_party_size:1,
        p_public_note:null
      });
      if(error){
        const failed=`${g.station_name||'Športovisko'} ${timeLabel(g.starts_at)} – ${timeLabel(g.ends_at)}`;
        throw new Error((done.length?'Vytvorené: '+done.join(', ')+'. ':'')+'Nepodarilo sa: '+failed+' (termín už nie je voľný).');
      }
      done.push(`${g.station_name||'Športovisko'} ${timeLabel(g.starts_at)} – ${timeLabel(g.ends_at)}`);
    }
    $('publicBookingForm').reset();
    closeInlineBooking();
    await refreshPublicReservationData();
  }catch(err){
    msg.textContent=err?.message||'Rezerváciu sa nepodarilo vytvoriť.';
    msg.classList.add('error');
    submit.textContent='Potvrdiť rezerváciu';
    syncBookingSubmit();
  }
});
$('settingsSave')?.addEventListener('click',async()=>{
  if(publicMode)return;
  const btn=$('settingsSave');btn.disabled=true;btn.textContent='Ukladám…';
  try{
    if(!session?.user?.id)throw new Error('Prihlásenie nie je aktívne. Obnov stránku a prihlás sa znova.');

    if(!club?.id){
      const clubRes=await auth.client.from('clubs')
        .select('id,name,created_at,address_line1,postal_code,city,country,opening_hours')
        .eq('owner_id',session.user.id)
        .maybeSingle();
      if(clubRes.error)throw clubRes.error;
      club=clubRes.data||null;
    }
    if(!club?.id)throw new Error('Klubový profil nie je priradený k tomuto účtu.');

    const name=$('settingsName').value.trim(),bio=$('settingsBio').value.trim();
    const opening_hours={};
    dayKeys.forEach((key,i)=>{const v=$(dayInputIds[i]).value.trim();if(v)opening_hours[key]=v;});
    const {error}=await auth.client.from('profiles').update({full_name:name||null,bio:bio||null}).eq('id',session.user.id);
    if(error)throw error;
    const clubPatch={
      name:name||club.name||'Klub',
      address_line1:$('settingsAddress').value.trim()||null,
      postal_code:$('settingsPostalCode').value.trim()||null,
      city:$('settingsCity').value.trim()||null,
      country:(window.CSPFlags?CSPFlags.name($('settingsCountry').value):$('settingsCountry').value.trim())||null,
      opening_hours
    };
    const {data:updated,error:clubError}=await auth.client.from('clubs').update(clubPatch).eq('id',club.id).select('id,name,created_at,address_line1,postal_code,city,country,opening_hours').single();
    if(clubError)throw clubError;
    profile=profile||{};
    profile.full_name=name||profile.full_name;
    profile.bio=bio||null;
    club=updated;
    renderIdentity();
    renderOpeningHours();
    closeSettings();
  }catch(err){alert(err?.message||'Profil sa nepodarilo uložiť.')}
  finally{btn.disabled=false;btn.textContent='Uložiť'}
});

$('logoutBtn')?.addEventListener('click',async()=>{if(publicMode)return;await auth.signOut();location.replace('/login/')});
$('mobileLogout')?.addEventListener('click',async()=>{if(publicMode)return;await auth.signOut();location.replace('/login/')});

(publicMode?loadPublic():loadPrivate()).catch(err=>{
  console.error('[profil-ul]',err);
  $('pageState').textContent='Profil sa nepodarilo načítať.';
});
})();