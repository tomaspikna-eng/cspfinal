"use strict";

const SUPABASE_URL="https://lcmoykaqvvfybtobhtqg.supabase.co";
const SUPABASE_KEY="sb_publishable_h3_yK3K_GUahLdz13dDWDg_PzxGE6xR";
const PAGE=document.body.dataset.page||"overview";
const ROOT=document.getElementById("root");
const MONTHS=["január","február","marec","apríl","máj","jún","júl","august","september","október","november","december"];
const MONTH_SHORT=["JAN","FEB","MAR","APR","MÁJ","JÚN","JÚL","AUG","SEP","OKT","NOV","DEC"];
const DAYS=["NE","PO","UT","ST","ŠT","PI","SO"];
const PAGE_META={overview:["PREHĽAD","Výkonnostný denník"],profile:["MÔJ PROFIL","Verejný hráčsky profil"],tournaments:["TURNAJE","Kalendár a história"],training:["TRÉNINGY","Štatistiky a tréningový plán"],rankings:["REBRÍČKY","Moje pozície"],friends:["PRIATELIA","Hráči, ktorých sledujem"]};
const NAV=[
  ["overview","⌂","Prehľad","/profil/"],
  ["profile","●","Môj profil","/profil/moj-profil/"],
  ["tournaments","▦","Turnaje","/profil/turnaje/"],
  ["training","◎","Tréningy","/profil/treningy/"],
  ["rankings","≋","Rebríčky","/profil/rebricky/"],
  ["friends","◇","Priatelia","/profil/priatelia/"]
];

const esc=value=>String(value??"").replace(/[&<>'"]/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[char]));
const planLabel=value=>String(value||"free").toLowerCase()==="pro_plus"?"PRO+":String(value||"free").toUpperCase();
const playerPlanHome=value=>({free:"/profil-free/",pro:"/profil-pro/",pro_plus:"/profil-pro-plus/"})[String(value||"free").toLowerCase()]||"/profil-free/";
const safeMediaUrl=value=>{try{const url=new URL(String(value||""),location.origin);return ["http:","https:"].includes(url.protocol)?url.href:""}catch{return""}};
const safeCssUrl=value=>safeMediaUrl(value).replaceAll("'","%27").replaceAll('"',"%22").replaceAll("(","%28").replaceAll(")","%29");
const dateValue=value=>{const d=new Date(value);return Number.isNaN(d.getTime())?null:d};
const formatDate=(value,options={day:"numeric",month:"short"})=>{const d=dateValue(value);return d?new Intl.DateTimeFormat("sk-SK",options).format(d):"–"};
const formatDuration=seconds=>{const total=Math.max(0,Number(seconds)||0),h=Math.floor(total/3600),m=Math.floor((total%3600)/60);return h?`${h} h${m?` ${m} m`:""}`:`${m} min`};
const initials=name=>String(name||"Hráč").trim().split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase();
const activityTime=item=>item.scheduled_for||item.occurred_at||item.completed_at||item.played_at||item.started_at||item.created_at;
const eventStatus=item=>{if(item.kind==="match")return"completed";const s=String(item.status||"").toLowerCase();return["completed","done"].includes(s)?"completed":["missed","cancelled"].includes(s)?"missed":"planned"};
const proChip=()=>'<small class="pro-chip">PRO</small>';

function logo(){return'<span class="brand-mark"><img src="/assets/csp-player-logo.png" alt="CSP monogram"></span>'}
function avatarHtml(profile,className="mini-avatar"){const name=profile.full_name||"Hráč",avatar=safeMediaUrl(profile.avatar_url);return avatar?`<span class="${className}"><img src="${esc(avatar)}" alt="${esc(name)}"></span>`:`<span class="${className}">${esc(initials(name))}</span>`}
function normalizedPlayerPlan(value){
  const plan=String(value||"free").trim().toLowerCase();
  return plan==="pro_plus"?"pro_plus":plan==="pro"?"pro":"free";
}
function sidebar(profile){
  const plan=normalizedPlayerPlan(profile.plan),home=playerPlanHome(plan);
  const active=id=>PAGE===id?" active":"";
  const link=(id,icon,label,href)=>`<a class="nav-link${active(id)}" href="${href}"><span class="nav-icon">${icon}</span>${label}</a>`;
  const createDisabled=plan!=="pro_plus";
  const create=(icon,label,href)=>`<a class="nav-link plan-create" data-create-feature href="${href}"${createDisabled?' aria-disabled="true"':""}><span class="nav-icon">${icon}</span>${label}</a>`;
  const nav=[
    link("home","⌂","Domov","/"),
    link("play","◎","Hrať","/scoreboard/"),
    link("tournaments","▦","Turnaje","/profil/turnaje/"),
    link("training","◉","Tréningy","/profil/treningy/"),
    link("challenges","◆","Výzvy","/profil-pro-plus/vyzvy/"),
    link("rankings","≋","Štatistiky","/profil/rebricky/"),
    link("friends","◇","Komunita","/profil/priatelia/"),
    link("profile","●","Profil",home),
    '<span class="nav-divider" aria-hidden="true"></span>',
    create("＋","Vytvoriť turnaj","/turnament/"),
    create("◆","Vytvoriť ligu","/ligy/"),
    create("▦","Vytvoriť udalosť","/udalost/")
  ].join("");
  return`<aside id="profile-sidebar" class="sidebar"><button class="mobile-sidebar-close" type="button" data-profile-menu-close aria-label="Zavrieť profilové menu">×</button><a class="brand" href="${home}">${logo()}<span class="brand-copy"><b>Connect</b><strong>Sports Pro</strong></span></a><nav class="nav" aria-label="Hlavná navigácia">${nav}</nav><div class="side-spacer"></div><div class="smart-card"><span>SMART SYSTEM</span><p>Tvoj šport. Tvoje dáta. Tvoj progres.</p></div><div class="side-user">${avatarHtml(profile)}<div><b>${esc(profile.full_name||"Hráč")}</b><span>${esc(planLabel(plan))} účet</span></div></div></aside>`;
}
function shell(profile,content){
  const [label,title]=PAGE_META[PAGE],plan=normalizedPlayerPlan(profile.plan);
  return`<div class="shell plan-${plan.replace("_","-")}">${sidebar(profile)}<div class="sidebar-backdrop" data-profile-menu-backdrop aria-hidden="true"></div><main class="workspace"><header class="topbar"><button class="mobile-menu-toggle" type="button" data-profile-menu-toggle aria-controls="profile-sidebar" aria-expanded="false" aria-label="Otvoriť profilové menu"><span></span></button><span class="mobile-brand"><img src="/assets/csp-player-logo.png" alt="CSP"></span><div class="topbar-title"><span>${label}</span><b>${title}</b></div><div class="topbar-tools"><button class="notification-button" type="button" data-csp-notifications-button aria-label="Notifikácie">🔔</button><div class="data-state"><i></i><span>Dáta zo Supabase</span></div></div></header><div class="stage">${content}</div></main></div>`;
}
function authState(error=false){ROOT.innerHTML=`<section class="auth-screen"><div class="auth-card">${logo()}<h1>${error?"Profil sa nepodarilo načítať":"Prihlásenie je potrebné"}</h1><p>${error?"Obnov stránku alebo skontroluj pripojenie.":"Tieto stránky zobrazujú dáta aktuálne prihláseného hráča."}</p>${error?"":'<a class="button gold" href="/login/?returnTo=/profil/">Prihlásiť sa</a>'}</div></section>`}
function lock(){return'<span class="preview-lock pro-chip">PRO NÁHĽAD</span>'}
function pageIntro(label,title,copy,actions=""){return`<div class="page-intro"><div><span class="label">${label}</span><h1>${title}</h1><p>${copy}</p></div>${actions?`<div class="actions">${actions}</div>`:""}</div>`}
function metrics(summary){const completed=Number(summary.trainings_completed)||0,planned=Number(summary.trainings_planned)||0,missed=Number(summary.trainings_missed)||0,wins=Number(summary.wins)||0,losses=Number(summary.losses)||0,winRate=Math.round(Number(summary.win_rate)||0);return`<section class="metrics" data-pro-content>${lock()}<div class="metric gold"><span>ČAS V HRE</span><strong>${formatDuration(summary.time_in_game_seconds)}</strong><small>posledných 30 dní</small></div><div class="metric green"><span>TRÉNINGY</span><strong>${completed}</strong><small>${planned} naplánovaných</small></div><div class="metric red"><span>VYNECHANÉ</span><strong>${missed}</strong><small>z ${planned} naplánovaných</small></div><div class="metric green"><span>ÚSPEŠNOSŤ</span><strong>${winRate} %</strong><small>${wins} výhier · ${losses} prehier</small></div></section>`}
function playerHero(profile,disciplines){const name=profile.full_name||"Hráč",plan=planLabel(profile.plan),primary=disciplines.find(item=>item.is_primary)||disciplines[0],joined=dateValue(profile.created_at),cover=safeMediaUrl(profile.cover_url);const coverStyle=cover?` style="background-image:linear-gradient(90deg,rgba(5,6,5,.2),rgba(5,6,5,.8)),url('${safeCssUrl(cover)}')"`:"";return`<section class="panel hero public-content"><div class="hero-cover ${cover?"has-image":""}"${coverStyle}></div>${avatarHtml(profile,"avatar")}<div class="identity"><span class="eyebrow"><i class="live-dot"></i> HRÁČSKY PROFIL</span><div class="name-row"><h1>${esc(name)}</h1><span class="plan-badge ${plan==="FREE"?"free":""}">${plan}</span></div><p><b>${esc(String(profile.role||"hráč").toUpperCase())}</b><i></i><span>${esc(primary?[primary.sport,primary.discipline].filter(Boolean).join(" · "):"Športový profil")}</span>${joined?`<i></i><span>Člen od ${MONTHS[joined.getMonth()]} ${joined.getFullYear()}</span>`:""}</p></div><div class="hero-actions"><button class="button ghost" data-share>Zdieľať</button><a class="button gold" href="/profil/moj-profil/">Môj profil</a></div></section>`}
function activitiesFrom(data,plans){const completed=(data.recent_trainings||[]).map(item=>({...item,kind:"training",status:item.status||"completed"})),upcoming=(data.upcoming_trainings||[]).map(item=>({...item,kind:"training",status:item.status||"planned"})),planned=(plans||[]).map(item=>({...item,kind:"training"})),matches=(data.recent_matches||[]).map(item=>({...item,kind:"match"})),map=new Map();[...completed,...upcoming,...planned,...matches].forEach(item=>map.set(`${item.kind}:${item.id||activityTime(item)}`,item));return[...map.values()]}
function weekHtml(activities){const today=new Date();today.setHours(0,0,0,0);const monday=new Date(today);monday.setDate(today.getDate()-((today.getDay()+6)%7));return`<div class="week">${Array.from({length:7},(_,i)=>{const d=new Date(monday);d.setDate(monday.getDate()+i);const key=d.toISOString().slice(0,10);const states=activities.filter(item=>{const t=dateValue(activityTime(item));return t&&t.toISOString().slice(0,10)===key}).map(eventStatus);const state=states.includes("missed")?"missed":states.includes("planned")?"planned":states.includes("completed")?"completed":"";return`<span class="${state} ${key===today.toISOString().slice(0,10)?"today":""}"><small>${DAYS[d.getDay()]}</small><b>${d.getDate()}</b>${state?"<i></i>":""}</span>`}).join("")}</div>`}
function timelineHtml(activities,limit=6){const items=[...activities].filter(item=>activityTime(item)).sort((a,b)=>new Date(activityTime(b))-new Date(activityTime(a))).slice(0,limit);if(!items.length)return'<div class="empty">Zatiaľ tu nie sú žiadne tréningy ani zápasy.</div>';return`<div class="timeline">${items.map(item=>{const d=dateValue(activityTime(item)),state=eventStatus(item),type=item.kind==="match"?"ZÁPAS":"TRÉNING",score=item.my_score!=null&&item.opponent_score!=null?`${item.my_score} : ${item.opponent_score}`:"",detail=item.kind==="match"?[item.discipline,item.opponent_name,score]:[formatDate(d,{hour:"2-digit",minute:"2-digit"}),item.discipline,item.venue];return`<article class="timeline-row"><time><b>${String(d.getDate()).padStart(2,"0")}</b><small>${MONTH_SHORT[d.getMonth()]}</small></time><i class="timeline-dot ${state}"></i><div class="timeline-card ${state}"><span>${type} · ${state==="completed"?"UKONČENÉ":state==="missed"?"NEABSOLVOVANÉ":"NAPLÁNOVANÉ"}</span><h3>${esc(item.title||item.tournament_name||(type==="ZÁPAS"?"Odohraný zápas":"Športový tréning"))}</h3><p>${esc(detail.filter(Boolean).join(" · ")||"Aktivita hráča")}</p></div></article>`}).join("")}</div>`}
function analyticsHtml(data){const rate=Math.round(Number(data.summary.win_rate)||0),disc=data.disciplines||[];return`<section class="panel panel-pad analytics" data-pro-content>${lock()}<span class="label">PRO ANALÝZA</span><h2>Vývoj výkonu</h2><div class="analytics-number"><strong>${rate} %</strong><div class="spark">${[34,47,41,60,56,72,66,86].map(v=>`<i style="height:${v}%"></i>`).join("")}</div></div><div class="progress-list">${(disc.length?disc.slice(0,2):[{discipline:"Hlavná disciplína"},{discipline:"Forma"}]).map((item,i)=>{const v=Math.max(8,i?Math.round(rate*.82):rate);return`<div class="progress-row"><span>${esc(item.discipline)}</span><i><em style="width:${v}%"></em></i><b>${v} %</b></div>`}).join("")}</div></section>`}
function matchRows(matches,limit=4){if(!matches.length)return'<div class="empty">Zatiaľ nie sú zaznamenané žiadne zápasy.</div>';return`<div class="match-list">${matches.slice(0,limit).map(match=>{const won=match.result==="win",score=match.my_score!=null&&match.opponent_score!=null?`${match.my_score} : ${match.opponent_score}`:"–";return`<div class="list-row"><span class="status-box ${won?"win":"loss"}">${won?"V":"P"}</span><div><b>${esc(match.opponent_name||"Súper")}</b><small>${esc([match.discipline,match.tournament_name,formatDate(match.occurred_at)].filter(Boolean).join(" · "))}</small></div><strong class="${won?"green-text":"red-text"}">${score}</strong></div>`}).join("")}</div>`}
function overviewPage(data,plans){const activities=activitiesFrom(data,plans);return`${playerHero(data.profile,data.disciplines||[])}${metrics(data.summary)}<div class="grid overview-grid"><section class="panel panel-pad" data-pro-content>${lock()}<div class="panel-heading"><div><span class="label">ŠPORTOVÝ DENNÍK</span><h2>${MONTHS[new Date().getMonth()]} ${new Date().getFullYear()}</h2></div><a href="/profil/treningy/">Otvoriť tréningy</a></div>${weekHtml(activities)}${timelineHtml(activities)}</section><div class="side-stack">${analyticsHtml(data)}<section class="panel panel-pad" data-pro-content>${lock()}<div class="panel-heading"><div><span class="label">POSLEDNÉ ZÁPASY</span><h2>Aktuálna forma</h2></div><a href="/profil/turnaje/">Turnaje</a></div>${matchRows(data.recent_matches||[],3)}</section></div></div>`}
function profilePage(data){const p=data.profile||{},disc=data.disciplines||[],primary=disc.find(x=>x.is_primary)||disc[0],joined=dateValue(p.created_at);return`${pageIntro("VEREJNÁ VRSTVA","Môj hráčsky profil","Takto ťa uvidia ostatní hráči, kluby a organizátori.",'<button class="button ghost" data-share>Zdieľať</button><a class="button gold" href="/profil/moj-profil/">Upraviť profil</a>')}<div class="grid public-profile public-content"><section class="panel profile-card">${avatarHtml(p,"profile-photo")}<h2>${esc(p.full_name||"Hráč")}</h2><p>${esc(primary?[primary.sport,primary.discipline].filter(Boolean).join(" · "):"Športový profil")}</p><div class="tag-row">${disc.map(d=>`<span class="tag">${esc(d.discipline)}</span>`).join("")||'<span class="tag">Bez disciplíny</span>'}</div></section><section class="panel bio-card"><span class="label">NIEČO O MNE</span><blockquote>${esc(p.bio||"Doplň si krátke bio, športový príbeh a to, čo ťa na tvojom športe baví.")}</blockquote><div class="meta-grid"><div class="meta"><span>ŠPORT</span><b>${esc(primary?.sport||"Neuvedené")}</b></div><div class="meta"><span>HLAVNÁ DISCIPLÍNA</span><b>${esc(primary?.discipline||"Neuvedené")}</b></div><div class="meta"><span>ČLEN OD</span><b>${joined?`${MONTHS[joined.getMonth()]} ${joined.getFullYear()}`:"Neuvedené"}</b></div></div></section></div>`}
function monthGrid(tournaments){const now=new Date(),year=now.getFullYear(),month=now.getMonth(),first=new Date(year,month,1),startOffset=(first.getDay()+6)%7,days=new Date(year,month+1,0).getDate(),cells=[];for(let i=0;i<42;i++){const day=i-startOffset+1,isCurrent=day>=1&&day<=days,d=new Date(year,month,day),key=d.toISOString().slice(0,10),events=tournaments.filter(t=>String(t.date||"").slice(0,10)===key);cells.push(`<div class="month-cell ${isCurrent?"":"muted"} ${key===now.toISOString().slice(0,10)?"today":""}">${d.getDate()}${events.map(e=>`<span class="event-dot ${e.status==="completed"?"completed":""}"><i></i>${esc(e.name)}</span>`).join("")}</div>`)}return`<div class="month-grid">${["PO","UT","ST","ŠT","PI","SO","NE"].map(d=>`<div class="month-cell month-head">${d}</div>`).join("")}${cells.join("")}</div>`}
function tournamentCard(t){const id=t.tournament_id||t.id,href=id?`/turnament/?id=${encodeURIComponent(id)}`:"/kalendar-turnajov/";return`<a class="tournament-card" href="${href}"><time>${formatDate(t.date,{day:"numeric",month:"long",year:"numeric"})}</time><h3>${esc(t.name)}</h3><p>${esc([t.sport,t.discipline,t.venue].filter(Boolean).join(" · "))}</p></a>`}
function tournamentResultCard(t){
  const position=Number(t.final_position),played=Number(t.matches_played)||0,wins=Number(t.wins)||0,losses=Number(t.losses)||0;
  const scoreFor=Number(t.score_for)||0,scoreAgainst=Number(t.score_against)||0;
  const positionText=Number.isFinite(position)&&position>0?`${position}. miesto`:"Umiestnenie neuvedené";
  return`<article class="tournament-card tournament-result-card"><div class="result-rank">${esc(positionText)}</div><time>${formatDate(t.date,{day:"numeric",month:"long",year:"numeric"})}</time><h3>${esc(t.name)}</h3><p>${esc([t.sport,t.discipline,t.venue].filter(Boolean).join(" · "))}</p><div class="result-stats"><span><b>${wins}</b> výhier</span><span><b>${losses}</b> prehier</span><span><b>${played}</b> zápasov</span><span><b>${scoreFor}:${scoreAgainst}</b> skóre</span></div></article>`;
}
function seriesFolder(items,renderer){
  const sorted=[...items].sort((a,b)=>(Number(a.series_round_number)||999)-(Number(b.series_round_number)||999)||String(a.date||"").localeCompare(String(b.date||"")));
  const first=sorted[0]||{},last=sorted[sorted.length-1]||first;
  const title=first.series_title||first.name||"Turnajová séria";
  const dates=[first.date,last.date].filter(Boolean);
  const range=dates.length?(dates.length===1||dates[0]===dates[1]?formatDate(dates[0],{day:"numeric",month:"short",year:"numeric"}):`${formatDate(dates[0],{day:"numeric",month:"short"})} – ${formatDate(dates[1],{day:"numeric",month:"short",year:"numeric"})}`):"";
  return `<details class="tournament-series"><summary><span class="series-folder-icon">▸</span><div><b>${esc(title)}</b><small>${esc([sorted.length+" kôl",range].filter(Boolean).join(" · "))}</small></div><span class="series-count">${sorted.length}</span></summary><div class="series-rounds">${sorted.map((item,index)=>renderer({...item,name:item.name||`${title} · ${Number(item.series_round_number)||index+1}. kolo`})).join("")}</div></details>`;
}
function groupedTournamentHtml(items,renderer,limit,ascending=false){
  const groups=new Map(),standalone=[];
  items.forEach(item=>{if(item.series_id){if(!groups.has(item.series_id))groups.set(item.series_id,[]);groups.get(item.series_id).push(item)}else standalone.push(item)});
  const blocks=[
    ...[...groups.values()].map(group=>({date:group.map(x=>x.date||"").sort()[0]||"",html:seriesFolder(group,renderer)})),
    ...standalone.map(item=>({date:item.date||"",html:renderer(item)}))
  ];
  blocks.sort((a,b)=>ascending?String(a.date).localeCompare(String(b.date)):String(b.date).localeCompare(String(a.date)));
  return blocks.slice(0,limit).map(x=>x.html).join("");
}
function tournamentsPage(data,tournaments,historyRows=[]){
  const now=new Date().toISOString().slice(0,10);
  const upcoming=tournaments.filter(t=>t.date&&t.date>=now&&t.status!=="completed").sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  const history=[...historyRows].sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));
  return `${pageIntro("MOJE TURNAJE","Kalendár a história","Nadchádzajúce turnaje a tvoje konečné umiestnenia v ukončených turnajoch.",'<a class="button gold" href="/kalendar-turnajov/">Nájsť turnaj</a>')}<div class="grid calendar-layout"><section class="panel panel-pad" data-pro-content>${lock()}<div class="panel-heading"><div><span class="label">KALENDÁR</span><h2>${MONTHS[new Date().getMonth()]} ${new Date().getFullYear()}</h2></div></div>${monthGrid(tournaments)}</section><div class="side-stack"><section class="panel panel-pad" data-pro-content>${lock()}<span class="label">NADCHÁDZAJÚCE</span>${upcoming.length?groupedTournamentHtml(upcoming,tournamentCard,4,true):'<div class="empty">Žiadny nadchádzajúci turnaj.</div>'}</section><section class="panel panel-pad" data-pro-content>${lock()}<span class="label">VÝSLEDKOVÁ LISTINA</span>${history.length?groupedTournamentHtml(history,tournamentResultCard,8,false):'<div class="empty">Zatiaľ nemáš ukončený turnaj s výsledkom.</div>'}</section></div></div>${metrics(data.summary)}`;
}
function trainingScoreText(session){
  const players=Array.isArray(session?.final_score?.players)?session.final_score.players:[];
  if(players.length){
    const mode=session?.final_score?.mode||"frame";
    const value=p=>mode==="frame"?Number(p?.score)||0:mode==="points"?Number(p?.frames)||0:mode==="darts"?Number(p?.legs)||0:Number(p?.sets)||0;
    return players.map(p=>`${p?.name||"Hráč"} ${value(p)}`).join(" : ");
  }
  const names=Array.isArray(session?.player_names)?session.player_names:[];
  const scores=Array.isArray(session?.live_scores)?session.live_scores:[];
  if(names.length&&scores.length)return names.map((name,i)=>`${name||"Hráč"} ${Number(scores[i])||0}`).join(" : ");
  return session?.winner_name?`Víťaz: ${session.winner_name}`:"Bez výsledku";
}
function trainingOpponentText(session){
  const names=Array.isArray(session?.player_names)?session.player_names.filter(Boolean):[];
  if(names.length<=1)return "Individuálny tréning";
  return names.slice(1).join(", ");
}
function trainingUnitLabel(session,count){
  const mode=session?.session_summary?.mode||session?.final_score?.mode||"frame";
  if(mode==="darts")return count===1?"leg":"legov";
  if(["tabletennis","racket","universal"].includes(mode))return count===1?"set":"setov";
  return count===1?"frame":"frameov";
}
function trainingHighlightChips(session){
  const m=session?.session_summary||{},chips=[];
  const add=(value,label)=>{if(Number(value)>0)chips.push(`<span class="training-highlight">${Number(value)}× ${esc(label)}</span>`)};
  add(m.break_and_runs,"Čistá hra");
  add(m.runouts,"Dohrávka");
  add(m.golden_breaks,"ESO");
  add(m.combo_wins,"Combo");
  add(m.three_foul_wins,"3 chyby");
  if(Number(m.achievement_count)>0)chips.push(`<span class="training-highlight reward">Achievement +${Number(m.achievement_count)}</span>`);
  if(Number(m.challenge_count)>0)chips.push(`<span class="training-highlight reward">Výzva +${Number(m.challenge_count)}</span>`);
  return chips.slice(0,3).join("");
}
function trainingSessionRows(sessions){
  if(!sessions.length)return'<div class="empty">Zatiaľ nie sú zaznamenané žiadne tréningy.</div>';
  return `<div class="training-session-list">${sessions.map(session=>{
    const summary=session.session_summary||{};
    const units=Number(summary.unit_count)||0;
    const avg=summary.average_unit_seconds!=null?clockSeconds(summary.average_unit_seconds):"–";
    const duration=Number(summary.duration_seconds)||Number(session.duration_seconds)||0;
    const chips=trainingHighlightChips(session);
    return `<article class="training-session-row" data-training-session="${esc(session.id)}">
      <button class="training-session-open" type="button" data-training-open="${esc(session.id)}" aria-label="Otvoriť detail tréningu">
        <span class="training-session-date"><b>${formatDate(session.occurred_at,{day:"2-digit"})}</b><span>${formatDate(session.occurred_at,{month:"short"}).toUpperCase()}</span></span>
        <span class="training-session-main">
          <span class="training-session-kicker">${esc([session.sport,session.discipline].filter(Boolean).join(" · ")||"Tréning")}</span>
          <h3>${esc(trainingScoreText(session))}</h3>
          <p class="training-session-opponent">S kým: ${esc(trainingOpponentText(session))}</p>
          <span class="training-session-stats">${duration?esc(formatDuration(duration)):"–"} · ${units} ${esc(trainingUnitLabel(session,units))} · Ø ${esc(avg)}</span>
          ${chips?`<span class="training-session-highlights">${chips}</span>`:""}
        </span>
        <span class="training-session-action">Detail <b>›</b></span>
      </button>
      <button class="training-session-delete" type="button" data-training-delete="${esc(session.id)}" aria-label="Zmazať tréning">Zmazať</button>
    </article>`;
  }).join("")}</div>`;
}

function trainingDetailShell(){
  return '<div class="training-detail-backdrop" data-training-detail-backdrop hidden><section class="training-detail-modal" role="dialog" aria-modal="true" aria-labelledby="trainingDetailTitle"><button class="training-detail-close" type="button" data-training-detail-close aria-label="Zavrieť">×</button><div id="trainingDetailBody"><div class="training-detail-loading">Načítavam detail tréningu…</div></div></section></div>';
}
function clockSeconds(value){
  const n=Math.max(0,Math.round(Number(value)||0)),m=Math.floor(n/60),s=n%60;
  return m?`${m}:${String(s).padStart(2,"0")} min`:`${s} s`;
}
function trainingDetailHtml(d){
  const participants=Array.isArray(d.participants)?d.participants:[];
  const achievements=Array.isArray(d.achievements)?d.achievements:[];
  const challenges=Array.isArray(d.challenges)?d.challenges:[];
  const summary=d.session_summary||{};
  const units=Number(summary.unit_count)||Number(d.frame_count)||0;
  const average=summary.average_unit_seconds!=null?summary.average_unit_seconds:d.average_frame_seconds;
  const score=trainingScoreText(d);
  const highlights=trainingHighlightChips({session_summary:summary});
  const checkoutResults=Array.isArray(d?.final_score?.checkout_results)?d.final_score.checkout_results:[];
  const checkoutTotal=checkoutResults.reduce((sum,item)=>sum+(Number(item?.darts)||0),0);
  const checkoutAvg=checkoutResults.length?Math.round((checkoutTotal/checkoutResults.length)*10)/10:null;
  const checkoutBest=checkoutResults.length?Math.min(...checkoutResults.map(item=>Number(item?.darts)||999).filter(Number.isFinite)):null;
  const checkoutHtml=checkoutResults.length?`<section><span class="label">CHECKOUTY</span><div class="training-facts">${checkoutResults.map(item=>`<div><span>${Number(item.attempt)||1}. pokus · ${Number(item.start_score)||0}</span><b>${Number(item.darts)||0} šípok</b></div>`).join("")}</div></section>`:"";
  return `<div class="training-detail-head"><span class="label">DETAIL TRÉNINGU</span><h2 id="trainingDetailTitle">${esc([d.sport,d.discipline].filter(Boolean).join(" · ")||"Tréning")}</h2><p>${esc(formatDate(d.started_at,{day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit"}))}</p></div>
  <div class="training-detail-score"><span>VÝSLEDOK</span><strong>${esc(score)}</strong>${d.winner_name?`<small>Víťaz: ${esc(d.winner_name)}</small>`:""}</div>
  <div class="training-detail-metrics">
    <div><span>CELKOVÝ ČAS</span><b>${esc(formatDuration(d.duration_seconds))}</b></div>
    <div><span>ODOHRANÉ</span><b>${units} ${esc(trainingUnitLabel({session_summary:summary,final_score:d.final_score},units))}</b></div>
    <div><span>PRIEMER / JEDNOTKU</span><b>${average!=null?esc(clockSeconds(average)):"–"}</b></div>
    <div><span>RACE TO</span><b>${d.race_to||"–"}</b></div>
    ${checkoutResults.length?`<div><span>PRIEMER ŠÍPOK / CHECKOUT</span><b>${checkoutAvg}</b></div><div><span>NAJLEPŠÍ CHECKOUT</span><b>${checkoutBest} šípok</b></div>`:""}
    <div><span>NAJRÝCHLEJŠÍ FRAME</span><b>${summary.fastest_unit_seconds!=null?esc(clockSeconds(summary.fastest_unit_seconds)):"–"}</b></div>
    <div><span>NAJDLHŠÍ FRAME</span><b>${summary.longest_unit_seconds!=null?esc(clockSeconds(summary.longest_unit_seconds)):"–"}</b></div>
    <div><span>ZAČIATOK</span><b>${esc(formatDate(d.started_at,{hour:"2-digit",minute:"2-digit"}))}</b></div>
    <div><span>KONIEC</span><b>${esc(formatDate(d.ended_at,{hour:"2-digit",minute:"2-digit"}))}</b></div>
  </div>
  ${highlights?`<div class="training-detail-highlights">${highlights}</div>`:""}
  <div class="training-detail-grid">
    <section><span class="label">S KÝM</span><div class="training-participants">${participants.length?participants.map(p=>`<div><b>${esc(p.name||"Hráč")}</b>${p.is_me?"<small>TY</small>":""}</div>`).join(""):'<div class="empty">Účastníci nie sú zaznamenaní.</div>'}</div></section>
    <section><span class="label">SESSION</span><div class="training-facts"><div><span>Šport</span><b>${esc(d.sport||"–")}</b></div><div><span>Disciplína</span><b>${esc(d.discipline||"–")}</b></div><div><span>Stav</span><b>${esc(d.status||"ukončené")}</b></div></div></section>
    ${checkoutHtml}
  </div>
  <div class="training-rewards">
    <section><span class="label">ACHIEVEMENTS ZÍSKANÉ POČAS TRÉNINGU</span>${achievements.length?achievements.map(a=>`<article class="training-reward"><div><b>${esc(a.name||a.code)}</b><p>${esc(a.description||"")}</p></div><strong>+${Number(a.points)||0}</strong></article>`).join(""):'<div class="empty">Počas tohto tréningu nebol odomknutý nový achievement.</div>'}</section>
    <section><span class="label">VÝZVY DOKONČENÉ POČAS TRÉNINGU</span>${challenges.length?challenges.map(c=>`<article class="training-reward"><div><b>${esc(c.title||c.code)}</b><p>${esc(c.description||"")}</p></div><strong>${esc(c.badge_symbol||c.medal||"✓")}</strong></article>`).join(""):'<div class="empty">Počas tohto tréningu nebola dokončená žiadna výzva.</div>'}</section>
  </div>`;
}
async function openTrainingDetail(client,id){
  const backdrop=document.querySelector("[data-training-detail-backdrop]"),body=document.getElementById("trainingDetailBody");
  if(!backdrop||!body)return;
  backdrop.hidden=false;document.body.classList.add("training-detail-open");
  body.innerHTML='<div class="training-detail-loading">Načítavam detail tréningu…</div>';
  try{
    const {data,error}=await client.rpc("get_my_training_session_detail",{p_session_id:id});
    if(error)throw error;
    body.innerHTML=trainingDetailHtml(data||{});
  }catch(error){
    console.error("[profil] training detail",error);
    body.innerHTML='<div class="empty">Detail tréningu sa nepodarilo načítať.</div>';
  }
}
function bindTrainingDetails(client){
  if(PAGE!=="training")return;
  const backdrop=document.querySelector("[data-training-detail-backdrop]");
  const close=()=>{if(backdrop)backdrop.hidden=true;document.body.classList.remove("training-detail-open")};
  document.querySelector("[data-training-detail-close]")?.addEventListener("click",close);
  backdrop?.addEventListener("click",event=>{if(event.target===backdrop)close()});

  document.querySelectorAll("[data-training-open]").forEach(button=>{
    button.addEventListener("click",()=>client?openTrainingDetail(client,button.dataset.trainingOpen):null);
  });

  document.querySelectorAll("[data-training-delete]").forEach(button=>{
    button.addEventListener("click",async event=>{
      event.stopPropagation();
      if(!client)return;
      const id=button.dataset.trainingDelete;
      if(!confirm("Naozaj chceš zmazať tento tréning z histórie?"))return;
      const original=button.textContent;
      button.disabled=true;
      button.textContent="Mažem…";
      try{
        const {error}=await client.from("training_sessions").delete().eq("id",id);
        if(error)throw error;
        document.querySelector(`[data-training-session="${CSS.escape(id)}"]`)?.remove();
        if(!document.querySelector(".training-session-row")){
          document.querySelector(".training-session-list")?.replaceWith(Object.assign(document.createElement("div"),{className:"empty",textContent:"Zatiaľ nie sú zaznamenané žiadne tréningy."}));
        }
      }catch(error){
        console.error("[profil] delete training",error);
        alert("Tréning sa nepodarilo zmazať.");
        button.disabled=false;
        button.textContent=original;
      }
    });
  });

  window.addEventListener("keydown",event=>{if(event.key==="Escape"&&!backdrop?.hidden)close()});
}

function trainingPage(data,plans){const sessions=data.recent_trainings||[],bars=[24,42,58,36,72,64,85];return`${pageIntro("TRÉNINGOVÉ CENTRUM","Tréningy","Vývoj výkonu, história tréningov a rýchly vstup do scoreboardu.",'<a class="button gold" href="#plan">Naplánovať tréning</a>')}<div class="training-hero"><section class="panel panel-pad" data-pro-content>${lock()}<span class="label">VÝVOJ TRÉNINGU</span><h2>Aktivita za posledných 7 dní</h2><div class="chart">${bars.map(v=>`<i style="height:${v}%"></i>`).join("")}</div><div class="chart-labels">${["PO","UT","ST","ŠT","PI","SO","NE"].map(d=>`<span>${d}</span>`).join("")}</div></section><section class="panel scoreboard-cta" data-pro-content>${lock()}<span class="play">▶</span><span class="label">LIVE SCOREBOARD</span><h2>Spustiť tréning</h2><p>Čas, skóre a priebeh tréningu sa zapíšu do profilu.</p><a class="button green" href="/scoreboard/" data-scoreboard>Otvoriť scoreboard</a></section></div>${metrics(data.summary)}<div class="grid grid-2" style="margin-top:8px"><section class="panel panel-pad" data-pro-content>${lock()}<span class="label">HISTÓRIA TRÉNINGOV</span><h2>Odohrané session</h2>${trainingSessionRows(sessions)}</section><section id="plan" class="panel panel-pad" data-pro-content>${lock()}<span class="label">TRÉNINGOVÝ PLÁN</span>${plans.length?plans.slice(0,8).map(p=>`<article class="tournament-card"><time>${formatDate(p.scheduled_for,{day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"})}</time><h3>${esc(p.title)}</h3><p>${esc([p.discipline,p.venue,p.status].filter(Boolean).join(" · "))}</p></article>`).join(""):'<div class="empty">Nemáš naplánovaný žiadny tréning.</div>'}</section></div>${trainingDetailShell()}`}

function rankingsPage(data,standings){const rows=Array.isArray(standings)?standings:[];return`${pageIntro("MOJE REBRÍČKY","Rebríčky","Tvoje reálne pozície v ukončených kolách turnajových sezón.",'<a class="button gold" href="/rebricky/">Všetky rebríčky</a>')}<section class="panel panel-pad" data-pro-content>${lock()}<div class="panel-heading"><div><span class="label">AKTUÁLNE POZÍCIE</span><h2>Turnajové rebríčky</h2></div></div>${rows.length?`<div class="table"><div class="table-head"><span>#</span><span>REBRÍČEK</span><span>KOLÁ</span><span>BODY</span><span></span></div>${rows.map(row=>`<a class="table-row me" href="/rebricek/?id=${encodeURIComponent(row.series_id)}"><span class="position">${Number(row.standing_position)||'–'}</span><b>${esc(row.series_title||'Rebríček')}</b><span>${Number(row.rounds_played)||0} odohrané</span><strong>${Number(row.total_points)||0}</strong><span>›</span></a>`).join("")}</div>`:'<div class="empty">Zatiaľ nie si vo výsledkoch žiadneho rebríčka. Pozícia sa zobrazí po uzavretí prvého bodovaného kola.</div>'}</section>`}
function friendsPage(data,profiles){const me=data.profile.id,list=profiles.filter(p=>p.id!==me).slice(0,9);return`${pageIntro("HRÁČSKA SIEŤ","Priatelia","Nájdi hráčov, sleduj ich verejné profily a športové výsledky.")}<section class="panel friends-hero" data-pro-content>${lock()}<div><span class="label">NÁJSŤ HRÁČA</span><h2>Rozšír svoju športovú komunitu</h2><p>Vyhľadávaj podľa mena, športu alebo disciplíny.</p></div><div class="search"><input id="friend-search" type="search" placeholder="Meno hráča"><button class="button gold" type="button">Hľadať</button></div></section><div id="friend-grid" class="friend-grid" data-pro-content>${lock()}${list.length?list.map(friendCard).join(""):'<section class="panel empty">Zatiaľ nie sú dostupné verejné profily hráčov.</section>'}</div>`}
function friendCard(p){return`<article class="panel friend-card" data-friend-name="${esc(String(p.full_name||"").toLowerCase())}">${avatarHtml(p,"friend-avatar")}<div><h3>${esc(p.full_name||"CSP hráč")}</h3><p>${esc(String(p.role||"hráč").toUpperCase())} · ${esc(planLabel(p.plan))}</p></div><div class="friend-actions"><a class="button ghost" href="/profil/?id=${encodeURIComponent(p.id)}&view=public">Profil</a><button class="button gold" type="button" data-follow-profile="${esc(p.id)}"><span data-follow-label>+ Sledovať</span></button></div></article>`}
function bindProfileMobileMenu(){const sidebar=document.getElementById("profile-sidebar"),backdrop=document.querySelector("[data-profile-menu-backdrop]"),toggle=document.querySelector("[data-profile-menu-toggle]");if(!sidebar||!backdrop||!toggle)return;const setOpen=open=>{sidebar.classList.toggle("open",open);backdrop.classList.toggle("open",open);backdrop.setAttribute("aria-hidden",String(!open));toggle.setAttribute("aria-expanded",String(open));document.body.classList.toggle("profile-menu-open",open)};toggle.addEventListener("click",()=>setOpen(!sidebar.classList.contains("open")));document.querySelectorAll("[data-profile-menu-close]").forEach(button=>button.addEventListener("click",()=>setOpen(false)));backdrop.addEventListener("click",()=>setOpen(false));sidebar.querySelectorAll(".nav a").forEach(link=>link.addEventListener("click",()=>setOpen(false)));window.addEventListener("keydown",event=>{if(event.key==="Escape")setOpen(false)});window.addEventListener("resize",()=>{if(window.innerWidth>780)setOpen(false)})}
function attachInteractions(planValue,client=null){
  const plan=normalizedPlayerPlan(planValue),isFree=plan==="free";
  bindProfileMobileMenu();
  document.querySelectorAll("[data-create-feature]").forEach(link=>{
    if(plan==="pro_plus"){link.removeAttribute("aria-disabled");return}
    link.setAttribute("aria-disabled","true");
    link.addEventListener("click",event=>{event.preventDefault();location.href="/upgrade/?required=pro_plus";});
  });
  document.querySelectorAll("[data-share]").forEach(button=>button.addEventListener("click",async()=>{try{if(navigator.share)await navigator.share({title:document.title,url:location.href});else await navigator.clipboard.writeText(location.href)}catch(error){if(error.name!=="AbortError")console.warn(error)}}));
  document.querySelectorAll("[data-scoreboard]").forEach(link=>{if(isFree)link.addEventListener("click",event=>{event.preventDefault();alert("Spustenie tréningu je dostupné v pláne PRO. Toto je náhľad funkcionality.")})});
  const search=document.getElementById("friend-search");if(search)search.addEventListener("input",()=>{const q=search.value.trim().toLowerCase();document.querySelectorAll("[data-friend-name]").forEach(card=>card.classList.toggle("hidden",q&&!card.dataset.friendName.includes(q)))});
  if(client&&window.cspSocial?.bindFollowButtons){window.cspSocial.bindFollowButtons({client,onError:error=>console.error("[profil] follow:",error)}).catch(error=>console.error("[profil] follow init:",error));}
  if(client&&window.cspNotifications?.bind){window.cspNotifications.bind({client,button:document.querySelector("[data-csp-notifications-button]")}).catch(error=>console.error("[profil] notifications:",error));}
  bindTrainingDetails(client);
}

function previewData(plan){const now=new Date(),past=days=>new Date(now.getTime()-days*86400000).toISOString(),future=days=>new Date(now.getTime()+days*86400000).toISOString();return{data:{profile:{id:"preview-player",full_name:"Tomáš Pikna",role:"player",plan,avatar_url:null,cover_url:null,bio:"Biliard je moja celoživotná vášeň. Hrám najmä 9-ball a rád prepájam šport, komunitu a moderné technológie.",created_at:"2026-05-01T10:00:00Z"},disciplines:[{sport:"Biliard",discipline:"9-ball",is_primary:true},{sport:"Biliard",discipline:"8-ball",is_primary:false}],summary:{time_in_game_seconds:67320,trainings_completed:12,trainings_planned:14,trainings_missed:2,wins:16,losses:8,win_rate:67,analytics_unlocked:plan!=="free",training_planner_unlocked:plan!=="free"},recent_trainings:[{id:"t1",sport:"Biliard",discipline:"9-ball",occurred_at:past(2)},{id:"t2",sport:"Biliard",discipline:"9-ball",occurred_at:past(5)}],upcoming_trainings:[{id:"t3",title:"Kontrola bielej gule",sport:"Biliard",discipline:"9-ball",scheduled_for:future(2),venue:"BK Kanianka",status:"planned"}],recent_matches:[{id:"m1",tournament_name:"Klubová liga",discipline:"9-ball",opponent_name:"Martin K.",my_score:7,opponent_score:4,result:"win",occurred_at:past(3)},{id:"m2",tournament_name:"Open turnaj",discipline:"9-ball",opponent_name:"Peter S.",my_score:5,opponent_score:7,result:"loss",occurred_at:past(8)}]},plans:[{id:"p1",title:"Klubový tréning",sport:"Biliard",discipline:"9-ball",venue:"BK Kanianka",scheduled_for:future(2),status:"planned"},{id:"p2",title:"Rozstrely a prvá pozícia",sport:"Biliard",discipline:"9-ball",venue:"Moment club",scheduled_for:future(6),status:"planned"}],tournaments:[{id:"u1",name:"Kanianka 9-ball Open",sport:"Biliard",discipline:"9-ball",venue:"BK Kanianka",date:future(5).slice(0,10),status:"active"},{id:"h1",name:"Letný klubový turnaj",sport:"Biliard",discipline:"9-ball",venue:"POINT Trenčín",date:past(18).slice(0,10),status:"completed"}],profiles:[{id:"f1",full_name:"Martin Kováč",role:"player",plan:"pro",avatar_url:null},{id:"f2",full_name:"Peter Slávik",role:"player",plan:"free",avatar_url:null},{id:"f3",full_name:"Róbert Malina",role:"player",plan:"pro",avatar_url:null}]}}
function renderPreview(plan){const sample=previewData(plan),data=sample.data,plans=sample.plans,isFree=plan==="free";let content=PAGE==="overview"?overviewPage(data,plans):PAGE==="profile"?profilePage(data):PAGE==="tournaments"?tournamentsPage(data,sample.tournaments):PAGE==="training"?trainingPage(data,plans):PAGE==="rankings"?rankingsPage(data,[]):friendsPage(data,sample.profiles);ROOT.innerHTML=shell(data.profile,content);attachInteractions(plan)}

async function init(){
  try{
    const demo=new URLSearchParams(location.search).get("demo");if(location.hostname==="terminal.local"&&["pro","free"].includes(demo)){renderPreview(demo);return}
    if(!window.supabase)throw new Error("Supabase client unavailable");
    const client=((window.cspAuth&&window.cspAuth.client)||window.__cspSupabaseClient||(window.__cspSupabaseClient=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}})));
    const authResult=await Promise.race([
      client.auth.getUser(),
      new Promise((_,reject)=>setTimeout(()=>reject(new Error("Auth timeout")),10000))
    ]);
    const {data:userData,error:userError}=authResult;if(userError||!userData.user){authState(false);return}
    const dashboardResult=await Promise.race([
      client.rpc("get_my_player_profile_dashboard"),
      new Promise((_,reject)=>setTimeout(()=>reject(new Error("Profile dashboard timeout")),12000))
    ]);
    const {data,error}=dashboardResult;if(error)throw error;
    const from=new Date();from.setDate(from.getDate()-180);const to=new Date();to.setDate(to.getDate()+180);
    const requests=[client.from("training_plans").select("id,title,sport,discipline,venue,notes,scheduled_for,status,created_at").gte("scheduled_for",from.toISOString()).lte("scheduled_for",to.toISOString()).order("scheduled_for",{ascending:false})];
    if(PAGE==="tournaments")requests.push(Promise.all([client.from("user_tournament_history").select("*").eq("user_id",userData.user.id).order("date",{ascending:false}),client.from("tournament_players").select("tournament_id,tournaments!inner(id,name,sport,discipline,format,date,venue,status,source_event_id)").eq("user_id",userData.user.id)]));
    if(PAGE==="rankings")requests.push(client.from("event_series_standings").select("standing_position,series_id,series_title,total_points,rounds_played,counted_rounds,victories").eq("profile_id",userData.user.id).order("standing_position",{ascending:true}));
    if(PAGE==="friends")requests.push(client.from("profiles").select("id,full_name,role,plan,avatar_url").eq("role","player").not("full_name","is",null).limit(30));
    const results=await Promise.all(requests),plans=results[0].data||[];if(results[0].error)console.warn(results[0].error.message);
    const profile=data.profile||{},isFree=String(profile.plan||"free").toLowerCase()==="free";let content="";
    if(PAGE==="overview")content=overviewPage(data,plans);
    if(PAGE==="profile")content=profilePage(data);
    if(PAGE==="tournaments"){const pair=results[1]||[],history=pair[0]?.data||[],joined=(pair[1]?.data||[]).map(row=>row.tournaments).filter(Boolean),map=new Map();joined.forEach(t=>map.set(t.id,t));history.forEach(t=>{const key=t.tournament_id||t.id;map.set(key,{...(map.get(key)||{}),...t})});const sourceIds=[...new Set([...map.values()].map(t=>t.source_event_id).filter(Boolean))];if(sourceIds.length){const {data:eventRows,error:eventError}=await client.from("events").select("id,series_id,series_round_number").in("id",sourceIds);if(eventError)console.warn("[player-profile] tournament series events",eventError.message);else{const seriesIds=[...new Set((eventRows||[]).map(e=>e.series_id).filter(Boolean))];let seriesTitles=new Map();if(seriesIds.length){const {data:seriesRows,error:seriesError}=await client.from("event_series").select("id,title,total_rounds").in("id",seriesIds);if(seriesError)console.warn("[player-profile] tournament series",seriesError.message);else seriesTitles=new Map((seriesRows||[]).map(s=>[s.id,s]))}const eventMap=new Map((eventRows||[]).map(e=>[e.id,e]));map.forEach((t,key)=>{const e=eventMap.get(t.source_event_id);if(!e)return;const s=seriesTitles.get(e.series_id)||{};map.set(key,{...t,series_id:e.series_id||null,series_round_number:e.series_round_number||null,series_title:s.title||null,series_total_rounds:s.total_rounds||null})});history.forEach(t=>{const sourceId=t.source_event_id||map.get(t.tournament_id||t.id)?.source_event_id;const e=eventMap.get(sourceId);if(!e)return;const s=seriesTitles.get(e.series_id)||{};t.series_id=e.series_id||null;t.series_round_number=e.series_round_number||null;t.series_title=s.title||null;t.series_total_rounds=s.total_rounds||null})}}content=tournamentsPage(data,[...map.values()],history)}
    if(PAGE==="training")content=trainingPage(data,plans);
    if(PAGE==="rankings")content=rankingsPage(data,results[1]?.data||[]);
    if(PAGE==="friends")content=friendsPage(data,results[1]?.data||[]);
    ROOT.innerHTML=shell(profile,content);attachInteractions(profile.plan,client);
  }catch(error){console.error(error);authState(true)}
}

window.addEventListener("DOMContentLoaded",()=>setTimeout(init,0));
