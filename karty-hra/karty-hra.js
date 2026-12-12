(function(){
'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>(n<0?'−'+Math.abs(n):String(n));
const KEY='csp_karty_volna_hra_v1';
const GAME_NAMES={zoliky:'Žolíky',gin_rummy:'Gin rummy',marias:'Mariáš',custom:'Vlastná hra'};

const friendlyRequested=new URLSearchParams(location.search).get('friendly');
let st=friendlyRequested?blank():(load()||blank());
let friendlyRevision=0,friendlyName='',friendlyBusy=false;
let draft={},editing=null,errMsg='',timerId=null;
const client=window.cspAuth?.client||null;
let session=null,parties=[],partySel=new Set(),saveBusy=false,startBusy=false;
const curParty=()=>parties.find(p=>p.id===st.partyId)||null;

function blank(){return{phase:'setup',players:['','','',''].map((n,i)=>({id:'p'+(i+1),name:n})),limit:1000,rules:{game:'zoliky',close_points:-10,hand_multiplier:2,hand_rule:'bez dokladania',ace_value:10,joker_value:50,min_points:2,full_hand_points:100},scores:[],scorer:null,referee:false,started_at:null,finished_at:null}}
function load(){try{const r=localStorage.getItem(KEY);return r?JSON.parse(r):null}catch(_){return null}}
function persist(){if(friendlyRequested||st.friendlyId)return;try{localStorage.setItem(KEY,JSON.stringify(st))}catch(_){}}

/* ---------- setup ---------- */
function drawParty(){
  const sel=$('partySel');
  if(!session){$('partySub').innerHTML='Na ukladanie hier do celoročnej partie sa <a href="/login/?returnTo=/karty-hra/" style="color:var(--gold);font-weight:800">prihlás</a>. Bez prihlásenia môžeš hrať voľnú hru.';sel.disabled=true;$('memberWrap').hidden=true;$('newPartyWrap').hidden=true;$('playersCard').hidden=false;return}
  sel.disabled=false;
  $('partySub').textContent='Hry partie sa ukladajú do celoročného rebríčka. Vyber partiu alebo založ novú.';
  sel.innerHTML='<option value="">Bez partie (hra sa neukladá)</option>'+parties.map(p=>`<option value="${p.id}">${esc(p.name)} · ${p.games} hier</option>`).join('')+'<option value="__new">+ Nová partia…</option>';
  sel.value=st.partyId||(st.newParty?'__new':'');
  $('newPartyWrap').hidden=!st.newParty;
  const party=curParty();
  $('memberWrap').hidden=!party;
  $('playersCard').hidden=!!party;
  $('partyLink').innerHTML=party?`<span class="plink">Rebríček partie: <a href="/partia/?id=${party.id}" target="_blank" rel="noopener">otvoriť ↗</a></span>`:(st.newParty?'<span class="hint">Hráčov zadaj nižšie, pri štarte sa uložia do novej partie.</span>':'');
  if(party?.active_series){
    const s=party.active_series;
    const complete=s.total_rounds!=null&&s.rounds_played>=s.total_rounds;
    $('partySub').textContent=s.name+' · '+(complete?'Počet kôl dosiahnutý. Uprav alebo ukonči sériu.':'Nasleduje '+(Number(s.rounds_played)+1)+'. kolo'+(s.total_rounds!=null?' z '+s.total_rounds:''));
  }
  if(party){$('memberChips').innerHTML=party.members.map(m=>`<button type="button" data-mid="${m.id}" class="${partySel.has(m.id)?'on':''}">${esc(m.name)}</button>`).join('')||'<span class="hint">Partia zatiaľ nemá hráčov. Pridaj ich nižšie.</span>'}
}
async function loadParties(){
  if(!client)return;
  try{const r=await client.auth.getSession();session=r?.data?.session||null}catch(_){session=null}
  if(session){const {data,error}=await client.rpc('get_my_card_parties');if(!error)parties=Array.isArray(data)?data:[]}
  if(st.partyId&&!curParty()){st.partyId=null}
  if(curParty()&&!partySel.size)st.players.forEach(p=>{if(curParty().members.some(m=>m.id===p.id))partySel.add(p.id)});
  const qp=new URLSearchParams(location.search).get('partia');
  if(qp&&st.phase==='setup'&&parties.some(p=>p.id===qp)&&st.partyId!==qp){st.partyId=qp;st.newParty=false;partySel=new Set();const pp=curParty();if(pp&&Number(pp.limit_points))st.limit=Number(pp.limit_points);if(pp&&pp.rules&&pp.rules.game)st.rules={...st.rules,...pp.rules};persist()}
  if(st.phase==='setup')drawSetup();
  if(st.phase==='over'){drawSaved();if(curParty()&&!st.savedGameId)saveToParty()}
}
function drawSetup(){
  $('setup').hidden=false;$('app').hidden=true;$('pills').hidden=true;
  drawParty();
  $('hTitle').textContent='Karty · voľná hra';$('hSub').textContent='Nastav hráčov, pravidlá a hranicu hry';
  $('plist').innerHTML=st.players.map((p,i)=>`<div class="prow"><span class="n">${i+1}.</span><input class="inp" data-pn="${i}" value="${esc(p.name)}" placeholder="Meno hráča" maxlength="40"/>${st.players.length>2?`<button class="rm" type="button" data-prm="${i}" aria-label="Odobrať hráča">×</button>`:'<span></span>'}</div>`).join('');
  $('addP').hidden=st.players.length>=5;
  $('limit').value=st.limit;
  const R=st.rules;$('rGame').value=R.game;$('rClose').value=R.close_points;$('rMult').value=String(R.hand_multiplier);$('rHand').value=R.hand_rule;$('rAce').value=String(R.ace_value);$('rJoker').value=R.joker_value;$('rMin').value=R.min_points;$('rFull').value=R.full_hand_points;
  markQuick();
}
function markQuick(){document.querySelectorAll('#qv button').forEach(b=>b.classList.toggle('on',Number(b.dataset.v)===Number($('limit').value)))}
function readSetup(){
  st.players.forEach((p,i)=>{const el=document.querySelector(`[data-pn="${i}"]`);if(el)p.name=el.value.trim()});
  st.limit=Math.max(1,parseInt($('limit').value,10)||0);
  st.rules={game:$('rGame').value,close_points:parseInt($('rClose').value,10)||0,hand_multiplier:parseInt($('rMult').value,10)||1,hand_rule:$('rHand').value,ace_value:parseInt($('rAce').value,10)||10,joker_value:parseInt($('rJoker').value,10)||0,min_points:Math.max(0,parseInt($('rMin').value,10)||0),full_hand_points:parseInt($('rFull').value,10)||0};
}
$('partySel').onchange=e=>{readSetup();const v=e.target.value;st.newParty=v==='__new';st.partyId=v&&v!=='__new'?v:null;partySel=new Set();
  const party=curParty();if(party){if(Number(party.limit_points))st.limit=Number(party.limit_points);if(party.rules&&party.rules.game)st.rules={...st.rules,...party.rules}}
  persist();drawSetup()};
$('memberChips').addEventListener('click',e=>{const b=e.target.closest('[data-mid]');if(!b)return;const id=b.dataset.mid;if(partySel.has(id))partySel.delete(id);else{if(partySel.size>=5){$('setupErr').textContent='Najviac 5 hráčov.';return}partySel.add(id)}$('setupErr').textContent='';drawParty()});
$('addMember').onclick=async()=>{const name=$('newMember').value.trim();const party=curParty();if(!name||!party)return;
  const {data,error}=await client.rpc('add_card_party_member',{p_party_id:party.id,p_name:name});
  if(error){$('setupErr').textContent='Hráča sa nepodarilo pridať.';return}
  if(!party.members.some(m=>m.id===data))party.members.push({id:data,name});party.members.sort((a,b)=>a.name.localeCompare(b.name,'sk'));
  if(partySel.size<5)partySel.add(data);$('newMember').value='';drawParty()};
$('addP').onclick=()=>{readSetup();if(st.players.length<5){st.players.push({id:'p'+Date.now(),name:''});persist();drawSetup();document.querySelector(`[data-pn="${st.players.length-1}"]`)?.focus()}};
$('plist').addEventListener('click',e=>{const b=e.target.closest('[data-prm]');if(!b)return;readSetup();st.players.splice(Number(b.dataset.prm),1);persist();drawSetup()});
$('qv').addEventListener('click',e=>{const b=e.target.closest('[data-v]');if(!b)return;$('limit').value=b.dataset.v;markQuick()});
$('limit').addEventListener('input',markQuick);
$('startBtn').onclick=async()=>{
  if(startBusy)return;
  readSetup();
  const party=curParty();
  if(party){
    if(partySel.size<2){$('setupErr').textContent='Vyber aspoň 2 hráčov partie.';return}
    st.players=party.members.filter(m=>partySel.has(m.id)).map(m=>({id:m.id,name:m.name}));
  }
  if(st.newParty){
    const nm=$('newPartyName').value.trim();
    if(!nm){$('setupErr').textContent='Zadaj názov novej partie.';return}
    const names0=st.players.map(p=>p.name);
    if(names0.some(n=>!n)){$('setupErr').textContent='Doplň mená všetkých hráčov.';return}
    $('startBtn').disabled=true;
    const {data,error}=await client.rpc('create_card_party',{p_name:nm,p_limit:st.limit,p_rules:st.rules,p_members:names0});
    $('startBtn').disabled=false;
    if(error){$('setupErr').textContent='Partiu sa nepodarilo vytvoriť.';return}
    await loadParties();
    st.partyId=data;st.newParty=false;
    const np=curParty();if(np){st.players=st.players.map(p=>{const m=np.members.find(x=>x.name.toLowerCase()===p.name.toLowerCase());return m?{id:m.id,name:m.name}:p});partySel=new Set(st.players.map(p=>p.id))}
  }
  const names=st.players.map(p=>p.name);
  if(names.some(n=>!n)){$('setupErr').textContent='Doplň mená všetkých hráčov.';return}
  if(new Set(names.map(n=>n.toLowerCase())).size!==names.length){$('setupErr').textContent='Mená hráčov sa nesmú opakovať.';return}
  if(!(st.limit>0)){$('setupErr').textContent='Zadaj hranicu hry.';return}
  $('setupErr').textContent='';
  if(st.partyId){
    startBusy=true;$('startBtn').disabled=true;
    try{
      const {data,error}=await client.rpc('get_my_card_parties');if(error)throw error;
      parties=Array.isArray(data)?data:[];
      const p=curParty();if(!p)throw new Error('Partia nie je dostupná.');
      const s=p.active_series;
      if(s&&s.total_rounds!=null&&s.rounds_played>=s.total_rounds)throw new Error('Plánovaný počet kôl série bol dosiahnutý. Pred ďalšou hrou zvýš počet kôl alebo ukonči sériu.');
      st.seriesId=s?.id||null;st.seriesName=s?.name||null;
    }catch(e){$('setupErr').textContent=e.message||'Sériu sa nepodarilo overiť.';return}
    finally{startBusy=false;$('startBtn').disabled=false}
  }else{st.seriesId=null;st.seriesName=null}
  st.gameId=crypto.randomUUID();
  st.phase='play';st.scores=[];st.scorer=null;st.referee=false;st.started_at=null;st.finished_at=null;st.savedGameId=null;draft={};editing=null;errMsg='';
  persist();render();
};
async function saveToParty(){
  const party=curParty();if(!party||st.savedGameId||!client||saveBusy)return;
  saveBusy=true;st.gameId=st.gameId||crypto.randomUUID();persist();
  const t=totals(),wins={};for(const p of st.players)wins[p.id]=0;for(const r of rows())for(const w of winnersOf(r))wins[w]++;
  const payload={game_id:st.gameId,...(st.seriesId!==undefined?{series_id:st.seriesId}:{}),limit:st.limit,rules:st.rules,started_at:st.started_at,finished_at:st.finished_at,rows:st.scores,players:st.players.map(p=>({member_id:p.id,total:t[p.id],wins:wins[p.id]}))};
  $('endSaved').innerHTML='<div class="saved" style="background:var(--golddim);border-color:var(--goldb);color:var(--muted2)">Ukladám do partie…</div>';
  try{
    const {data,error}=await client.rpc('save_card_party_game',{p_party_id:party.id,p_game:payload});
    if(error)throw error;
    st.savedGameId=data;persist();party.games=(party.games||0)+1;if(party.active_series&&party.active_series.id===st.seriesId)party.active_series.rounds_played=Number(party.active_series.rounds_played||0)+1;drawSaved();
  }catch(error){
    const msg=String(error?.message||error);
    const reason=msg.includes('SERIES_ROUND_LIMIT_REACHED')?'Počet kôl série bol dosiahnutý. Zvýš ho v nastaveniach série.':msg.includes('SERIES_NOT_ACTIVE')?'Séria už bola ukončená. Výsledok zostáva v zariadení.':'Hru sa nepodarilo uložiť do partie.';
    $('endSaved').innerHTML='<div class="saved" style="background:rgba(227,81,73,.12);border-color:rgba(227,81,73,.45);color:#ff8f88">'+esc(reason)+' <button class="btn" data-act="retrysave" type="button">Skúsiť znova</button></div>';
  }finally{saveBusy=false}
}
function drawSaved(){const party=curParty();$('endSaved').innerHTML=st.savedGameId&&party?`<div class="saved">✓ Uložené do partie <b>${esc(party.name)}</b> · <a href="/partia/?id=${party.id}" target="_blank" rel="noopener">Rebríček partie ↗</a></div>`:(party?'':'')}

/* ---------- game logic ---------- */
const rows=()=>st.scores;
function totals(){const t={};for(const p of st.players)t[p.id]=0;for(const r of rows())for(const id in r)if(id in t)t[id]+=r[id];return t}
function winnersOf(r){const v=Object.values(r);if(!v.length)return[];const b=Math.min(...v);return Object.keys(r).filter(k=>r[k]===b)}
function isHand(r,w){const cp=Number(st.rules.close_points)||0,m=Number(st.rules.hand_multiplier)||1;return w.length===1&&m>1&&cp!==0&&r[w[0]]===cp*m}
function standings(){
  const t=totals(),wins={};for(const p of st.players)wins[p.id]=0;
  for(const r of rows())for(const w of winnersOf(r))wins[w]++;
  const last=rows()[rows().length-1]||{};
  return st.players.map(p=>({p,total:t[p.id],wins:wins[p.id],last:last[p.id]??0})).sort((a,b)=>a.total-b.total||b.wins-a.wins||a.last-b.last);
}
function reached(){const t=totals();return st.players.some(p=>t[p.id]>=st.limit)}
function scorerSet(){return !!(st.scorer||st.referee)}
function over(){return st.phase==='over'}

function fmtClock(sec){sec=Math.max(0,Math.floor(sec));const h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=sec%60;return(h?h+':'+String(m).padStart(2,'0'):String(m).padStart(2,'0'))+':'+String(s).padStart(2,'0')}
function tick(){if(!st.started_at){$('clock').textContent='00:00';$('clockChip').classList.remove('run');return}
  const e=st.finished_at?Date.parse(st.finished_at):Date.now();$('clock').textContent=fmtClock((e-Date.parse(st.started_at))/1000);$('clockChip').classList.toggle('run',!st.finished_at)}
setInterval(tick,1000);

function render(){
  if(st.phase==='setup'){drawSetup();return}
  $('setup').hidden=true;$('app').hidden=false;$('pills').hidden=false;
  const R=st.rules,players=st.players,t=totals(),done=rows().length,cur=over()?null:done+1;
  const editRow=editing??cur;
  $('hTitle').textContent=`${GAME_NAMES[R.game]||'Karty'} · hra do ${st.limit}`;
  $('hSub').textContent=(curParty()?curParty().name+' · ':'')+(st.seriesName?st.seriesName+' · ':'')+players.map(p=>p.name).join(' · ');
  $('gameChip').textContent=over()?`Koniec · ${done} hier`:`Hra ${cur}`;
  $('limChip').innerHTML=`Hranica <b>${st.limit}</b>`;
  if(st.friendlyId){$('hTitle').textContent=friendlyName+' · '+st.limit+' b.'; $('friendlyStatus').hidden=false;$('friendlyStatus').innerHTML='<a href="/turnament/friendly/" style="color:var(--gold);font-weight:800">← Moje hry</a> · FRIENDLY · '+(over()?'Ukončená':'Rozhraná')+' · uložené v účte';}
  // who
  const sp=players.find(p=>p.id===st.scorer);
  $('who').innerHTML=over()?'':(!scorerSet()
    ?`<div class="who need">✍ <span><b>Kto bude zapisovať?</b> Prepni prepínač pri mene hráča, ktorý zapisuje. Časomiera sa spustí automaticky.</span><button class="btn o" data-ref="1">Zapisuje niekto iný</button></div>`
    :`<div class="who">✍ <span>Zapisuje: <b>${st.referee?'niekto mimo hry':esc(sp?.name||'—')}</b></span></div>`);
  // table
  let h=`<thead><tr><th class="lbl">MENO</th>${players.map(p=>`<th class="${st.scorer===p.id?'scorer':''}" title="${esc(p.name)}"><div class="thn"><span class="nm">${esc(p.name)}</span><label class="sw${over()?' dis':''}"><input type="checkbox" data-scorer="${p.id}" ${st.scorer===p.id?'checked':''}/><span class="tr"></span><span class="tx">${st.scorer===p.id?'zapisuje':'zapisovateľ'}</span></label></div></th>`).join('')}</tr></thead><tbody>`;
  rows().forEach((r,i)=>{
    const g=i+1;
    if(editing===g){h+=inputRow(g,r);return}
    const w=winnersOf(r),hand=isHand(r,w);
    h+=`<tr class="${over()?'':'editable'}" data-game="${g}"><td class="lbl">${g}. hra</td>${players.map(p=>{const v=r[p.id];const win=w.includes(p.id);return `<td class="c${v<0?' neg':''}${win?' win':''}${hand&&!win?' x2':''}">${fmt(v)}</td>`}).join('')}</tr>`;
  });
  if(!over()&&editing==null&&scorerSet())h+=inputRow(cur,{});
  else if(!over()&&editing==null)h+=`<tr class="empty"><td class="lbl">${cur}. hra</td>${players.map(()=>`<td class="c">·</td>`).join('')}</tr>`;
  h+=`<tr class="sum"><td class="lbl">SPOLU</td>${players.map(p=>`<td>${fmt(t[p.id])}</td>`).join('')}</tr></tbody>`;
  const act=document.activeElement?.dataset?.pid;
  $('sheet').innerHTML=h;
  if(act){const el=document.querySelector(`input[data-pid="${act}"]`);if(el)el.focus()}
  const sc=$('tscroll');sc.scrollTop=sc.scrollHeight;
  // actions
  let a='';
  if(over())a=`<span class="hint">Hra skončila – niekto dosiahol hranicu ${st.limit}.</span><button class="btn o" data-act="showend">Výsledok</button>`;
  else if(!scorerSet())a=`<span class="hint">Najprv vyber zapisovateľa prepínačom pri mene.</span>`;
  else{
    a=`<span class="hint${errMsg?' err':''}">${errMsg?esc(errMsg):`Zadaj body všetkých hráčov. Víťaza hry určí najnižšie číslo. Hra končí pri ${st.limit} bodoch.`}</span>`;
    if(editing)a+=`<button class="btn" data-act="cancel">Zrušiť opravu</button>`;
    a+=`<button class="btn" data-act="setup">Nastavenia</button><button class="btn g" data-act="save">Uložiť ${editRow}. hru</button>`;
  }
  if(st.friendlyId){a=a.replace('<button class="btn" data-act="setup">Nastavenia</button>','');if(errMsg&&!scorerSet())a='<span class="hint err">'+esc(errMsg)+'</span>'+a;}
  $('actions').innerHTML=a;
  // ranking
  const sd=standings();
  const maxT=Math.max(...sd.map(s=>s.total));
  $('ranking').innerHTML=sd.map((s,i)=>{const left=st.limit-s.total;const near=done&&s.total===maxT;const info=[s.wins?`${s.wins}× vyhral hru`:'',left<=0?'<b style="color:#ff8f88">dosiahol hranicu</b>':near?`najbližšie ku koncu · chýba ${left}`:''].filter(Boolean).join(' · ');return `<div class="rk${i===0&&done?' lead adv':''}" style="margin-bottom:8px"><span class="p">${i+1}.</span><span class="n">${esc(s.p.name)}</span><span class="v">${fmt(s.total)}</span>${info?`<small>${info}</small>`:''}</div>`}).join('');
  const lg=rows()[rows().length-1];
  if(lg){const w=winnersOf(lg),hand=isHand(lg,w);$('lastWin').hidden=false;$('lastWin').innerHTML=`Posledná hra (${rows().length}.): vyhral <b>${esc(w.map(id=>players.find(p=>p.id===id)?.name).join(', '))}</b> (${fmt(lg[w[0]])}${hand?', z ruky':''})`}else $('lastWin').hidden=true;
  // rules
  const cp=Number(R.close_points)||0,m=Number(R.hand_multiplier)||1;
  $('rulesSum').textContent=[GAME_NAMES[R.game],`zavretie ${fmt(cp)}`,m>1?`z ruky ×${m}`:'',`eso ${R.ace_value} b.`,`do ${st.limit}`].filter(Boolean).join(' · ');
  $('rulesGrid').innerHTML=`
    <div class="r"><h4>Bodovanie</h4><p>Víťaz hry (zavretie): <b>${fmt(cp)}</b>. Ostatní nahlásia súčet kariet v ruke, <b>min. ${R.min_points}</b>. Všetkých 14 kariet: <b>+${R.full_hand_points}</b>. Vyhráva <b>najnižší súčet</b>.</p></div>
    <div class="r"><h4>Zavretie z ruky</h4><p>Platí <b>${esc(R.hand_rule)}</b>. ${m>1?`Víťaz <b>${fmt(cp*m)}</b>, ostatným sa body <b>${m===2?'zdvojnásobia':'násobia ×'+m}</b>.`:'Bez násobku.'}</p></div>
    <div class="r"><h4>Koniec hry</h4><p>Hra končí, keď niekto dosiahne <b>${st.limit}</b> bodov. Vyhráva hráč s <b>najnižším súčtom</b>.</p></div>
    <div class="r"><h4>Hodnoty kariet</h4><p>2–10 podľa čísla, J/Q/K <b>10</b>, eso <b>${R.ace_value}</b>, žolík v ruke <b>${R.joker_value}</b>.</p></div>
    <div class="r"><h4>Rovnosť bodov</h4><p>Rozhoduje viac vyhratých hier, potom nižšie body v poslednej hre.</p></div>
    <div class="r"><h4>Zapisovateľ</h4><p>Body zapisuje jeden z hráčov alebo niekto mimo hry.</p></div>`;
  tick();
}
function inputRow(g,r){
  return `<tr class="cur"><td class="lbl">${g}. hra</td>${st.players.map(p=>{const v=draft[p.id]??(r[p.id]!=null?fmt(r[p.id]):'');return `<td><div class="cell"><button class="pm" type="button" data-pm="${p.id}" aria-label="Zmeniť znamienko">±</button><input inputmode="numeric" autocomplete="off" data-pid="${p.id}" value="${esc(v)}" placeholder="—"/></div></td>`}).join('')}</tr>`;
}
function parsePts(v){const s=String(v||'').replace(/\s/g,'').replace('−','-');if(!/^[+-]?\d+$/.test(s))return null;return parseInt(s,10)}
async function save(){
  if(friendlyBusy||over())return;
  const out={};let bad=null;
  document.querySelectorAll('input[data-pid]').forEach(i=>i.classList.remove('bad'));
  for(const p of st.players){const el=document.querySelector(`input[data-pid="${p.id}"]`);const n=parsePts(el?.value);
    if(n===null){el?.classList.add('bad');bad=bad||`Doplň body hráča ${p.name}.`;continue}
    if(n>=0&&n<Number(st.rules.min_points||0)){el?.classList.add('bad');bad=bad||`${p.name}: najmenej ${st.rules.min_points} body podľa pravidiel.`;continue}
    out[p.id]=n}
  if(!bad&&Object.values(out).filter(v=>v<0).length>1)bad='Zápornými bodmi môže hru vyhrať len jeden hráč.';
  if(bad){errMsg=bad;render();return}
  errMsg='';
  if(st.friendlyId){
    const next=structuredClone(st);
    if(editing)next.scores[editing-1]=out;else next.scores.push(out);
    if(await commitFriendly(next)){editing=null;draft={};render();if(over())showEnd();else document.querySelector('input[data-pid]')?.focus();}
    return;
  }
  if(editing){st.scores[editing-1]=out}else st.scores.push(out);
  editing=null;draft={};
  if(reached()){st.phase='over';st.finished_at=new Date().toISOString();persist();render();showEnd();return}
  if(st.phase==='over'){st.phase='play';st.finished_at=null}
  persist();render();document.querySelector('input[data-pid]')?.focus();
}
function showEnd(){
  const sd=standings(),w=sd[0];
  $('endWinner').textContent=w?.p.name||'—';
  $('endSub').textContent=`${GAME_NAMES[st.rules.game]||'Karty'} · ${rows().length} hier · hranica ${st.limit} · ${$('clock').textContent}`;
  $('endList').innerHTML=sd.map((s,i)=>`<div class="endrow${i===0?' p1':''}${s.total>=st.limit?' over':''}"><span class="pos">${i+1}.</span><span class="nm">${esc(s.p.name)}</span><span class="pt">${fmt(s.total)}</span></div>`).join('');
  $('endOv').classList.add('open');
  drawSaved();
  if(st.friendlyId){
    $('endFix').hidden=true;$('endNew').hidden=true;$('endSetup').textContent='Moje hry';
    $('endSaved').innerHTML='<div class="saved">Uložené v Mojich hrách'+(st.partyId?' aj v Partii':'')+'. <a href="/turnament/friendly/">História hier</a></div>';
  }else if(curParty()&&!st.savedGameId)saveToParty();
}

async function commitFriendly(next){
  if(friendlyBusy||!st.friendlyId||over())return false;
  friendlyBusy=true;
  const inputs=[...document.querySelectorAll('#app input,#app button')];inputs.forEach(el=>el.disabled=true);
  try{
    const r=await client.rpc('save_card_friendly_game',{p_id:st.friendlyId,p_revision:friendlyRevision,p_name:friendlyName,p_state:next});
    if(r.error||!r.data?.state)throw r.error||Error('Chýba potvrdenie uloženia.');
    st=r.data.state;friendlyRevision=r.data.revision;errMsg='';return true;
  }catch(e){
    const msg=String(e.message||e);
    errMsg=msg.includes('FRIENDLY_VERSION_CONFLICT')?'Hra bola zmenená v inom zariadení. Obnov stránku.':msg.includes('SERIES_NOT_ACTIVE')?'Séria už bola ukončená. Výsledok sa neuložil.':msg.includes('SERIES_ROUND_LIMIT_REACHED')?'Počet kôl série bol dosiahnutý. Zvýš ho v nastaveniach série.':'Uloženie sa nepodarilo. Skús znova. '+msg;
    render();return false;
  }finally{friendlyBusy=false;inputs.forEach(el=>el.disabled=false);}
}
async function setFriendlyScorer(scorer,referee){
  if(friendlyBusy||over())return;
  if(await commitFriendly({...st,scorer,referee})){render();document.querySelector('input[data-pid]')?.focus();}
}

document.addEventListener('change',e=>{const sw=e.target.closest('input[data-scorer]');if(!sw)return;if(!sw.checked){sw.checked=true;return}if(st.friendlyId){setFriendlyScorer(sw.dataset.scorer,false);return}st.scorer=sw.dataset.scorer;st.referee=false;st.started_at=st.started_at||new Date().toISOString();persist();render();document.querySelector('input[data-pid]')?.focus()});
document.addEventListener('input',e=>{const i=e.target.closest('input[data-pid]');if(i){draft[i.dataset.pid]=i.value;i.classList.remove('bad')}});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('input[data-pid]')){e.preventDefault();const all=[...document.querySelectorAll('input[data-pid]')];const i=all.indexOf(e.target);if(i<all.length-1)all[i+1].focus();else save()}});
document.addEventListener('click',e=>{
  const pm=e.target.closest('[data-pm]');
  if(pm){const el=document.querySelector(`input[data-pid="${pm.dataset.pm}"]`);if(el){const v=String(el.value||'').replace('−','-');el.value=v.startsWith('-')?v.slice(1):('-'+v);draft[pm.dataset.pm]=el.value;el.focus()}return}
  if(e.target.closest('[data-ref]')){if(st.friendlyId){setFriendlyScorer(null,true);return}st.scorer=null;st.referee=true;st.started_at=st.started_at||new Date().toISOString();persist();render();return}
  const act=e.target.closest('[data-act]')?.dataset.act;
  if(act==='save')save();
  if(act==='cancel'){editing=null;draft={};errMsg='';render()}
  if(act==='showend')showEnd();
  if(act==='retrysave')saveToParty();
  if(act==='setup'){if(st.friendlyId){location.href='/turnament/friendly/';return}if(rows().length&&!confirm('Vrátiť sa do nastavení? Po stlačení „Začať hru“ sa rozohraná hra vymaže.'))return;st.phase='setup';persist();render()}
  const tr=e.target.closest('tr.editable[data-game]');
  if(tr&&!friendlyBusy&&!over()&&e.target.closest('td.lbl')&&scorerSet()){editing=Number(tr.dataset.game);draft={};errMsg='';render()}
});
$('endFix').onclick=()=>{if(st.savedGameId&&!confirm('Hra je už uložená v partii. Oprava sa do rebríčka nepremietne, kým hru v partii nezmažeš. Pokračovať?'))return;$('endOv').classList.remove('open');st.phase='play';st.finished_at=null;editing=rows().length;draft={};persist();render()};
function canLeaveFinishedGame(){
  if(saveBusy){alert('Výsledok sa ešte ukladá.');return false}
  if(st.partyId&&!st.savedGameId){alert('Výsledok partie zatiaľ nie je uložený. Skús uloženie znova.');return false}
  return true;
}
$('endNew').onclick=()=>{if(!canLeaveFinishedGame())return;$('endOv').classList.remove('open');st.phase=st.partyId?'setup':'play';st.gameId=crypto.randomUUID();st.savedGameId=null;st.scores=[];st.scorer=null;st.referee=false;st.started_at=null;st.finished_at=null;editing=null;draft={};persist();render();if(st.partyId)loadParties()};
$('endSetup').onclick=()=>{if(st.friendlyId){location.href='/turnament/friendly/';return}if(!canLeaveFinishedGame())return;$('endOv').classList.remove('open');st.phase='setup';st.savedGameId=null;st.scores=[];st.started_at=null;st.finished_at=null;persist();render();loadParties()};


async function applyPlayHubLaunch(){
  if(new URLSearchParams(location.search).get("launch")!=="1")return false;
  let cfg=null;
  try{cfg=JSON.parse(sessionStorage.getItem("csp_play_launch_v1")||"null")}catch(_){}
  if(!cfg||cfg.kind!=="cards")return false;
  const clear=()=>{try{sessionStorage.removeItem("csp_play_launch_v1");const u=new URL(location.href);u.searchParams.delete("launch");history.replaceState(null,"",u.pathname+u.search+u.hash)}catch(_){}};
  const fail=msg=>{clear();alert(msg+" Pôvodné nastavenie zostáva zachované.");return false};
  if(st.phase==="over"&&st.partyId&&!st.savedGameId)return fail("Pred novou hrou ulož dokončenú hru partie.");
  const int=(v,min,max)=>Number.isInteger(Number(v))&&Number(v)>=min&&Number(v)<=max;
  if(!int(cfg.limit,1,1000000)||!Array.isArray(cfg.players)||cfg.players.length<2||cfg.players.length>5)return fail("Neplatné nastavenie hry.");
  const names=cfg.players.map(p=>String(p.name||"").trim().slice(0,40));
  if(names.some(n=>!n)||new Set(names.map(n=>n.toLowerCase())).size!==names.length)return fail("Skontroluj mená hráčov.");
  const rules=cfg.rules||{};
  if(!Object.hasOwn(GAME_NAMES,rules.game)||!int(rules.close_points,-10000,10000)||!int(rules.hand_multiplier,1,3)||![10,11].includes(Number(rules.ace_value))||!int(rules.joker_value,0,10000)||!int(rules.min_points,0,10000)||!int(rules.full_hand_points,0,10000)||!["bez dokladania","aj s dokladaním"].includes(rules.hand_rule))return fail("Neplatné pravidlá hry.");
  let members=cfg.players.map((p,i)=>({id:"p"+(i+1),name:names[i]}));
  let p=null,s=null;
  if(cfg.partyId){
    if(!client)return fail("Nie je dostupné spojenie s partiou.");
    try{
      const auth=await client.auth.getSession();session=auth?.data?.session||null;
      if(!session)return fail("Na hru partie sa musíš prihlásiť.");
      const rr=await client.rpc("get_my_card_parties");if(rr.error)throw rr.error;
      parties=Array.isArray(rr.data)?rr.data:[];p=parties.find(x=>x.id===cfg.partyId);
      if(!p)return fail("Partia už nie je dostupná.");
      members=cfg.players.map(x=>p.members.find(m=>m.id===x.id)).filter(Boolean);
      if(members.length!==cfg.players.length||new Set(members.map(m=>m.id)).size!==members.length)return fail("Zloženie partie sa zmenilo.");
      s=p.active_series||null;
      if((s?.id||null)!==(cfg.seriesId||null))return fail("Aktívna séria sa zmenila. Vyber hru znova.");
      if(s?.total_rounds!=null&&s.rounds_played>=s.total_rounds)return fail("Plánovaný počet kôl bol dosiahnutý.");
    }catch(_){return fail("Partiu sa nepodarilo overiť.")}
  }
  st={...blank(),phase:"play",players:members.map(m=>({id:m.id,name:m.name})),limit:Number(cfg.limit),rules:{...rules},
    partyId:p?.id||null,seriesId:s?.id||null,seriesName:s?.name||null,gameId:crypto.randomUUID(),newParty:false,savedGameId:null};
  partySel=new Set(st.players.map(x=>x.id));draft={};editing=null;errMsg="";
  persist();clear();render();return true;
}
async function bootCardGame(){
  if(friendlyRequested){
    $('setup').hidden=true;$('app').hidden=true;$('friendlyStatus').hidden=false;
    $('friendlyStatus').textContent='Načítavam FRIENDLY hru…';
    try{
      if(!client)throw Error('Pripojenie nie je dostupné.');
      const auth=await client.auth.getSession();session=auth?.data?.session||null;
      if(!session){location.href='/login/?returnTo='+encodeURIComponent(location.pathname+location.search);return;}
      const r=await client.rpc('get_card_friendly_game',{p_id:friendlyRequested});
      if(r.error||!r.data?.state)throw r.error||Error('Hra nie je dostupná.');
      st=r.data.state;friendlyRevision=r.data.revision;friendlyName=r.data.name;
      render();if(over())showEnd();
    }catch(e){$('friendlyStatus').textContent='Hru sa nepodarilo načítať. '+String(e.message||e);const a=document.createElement('a');a.href='/turnament/friendly/';a.textContent=' · Späť na Moje hry';a.style.color='var(--gold)';$('friendlyStatus').append(a);}
    return;
  }
  if(await applyPlayHubLaunch())return;
  if(st.phase==="setup")drawSetup();else render();
  if(st.phase==="over")showEnd();
  await loadParties();
}
bootCardGame();

})();
