(function(){
'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>(n<0?'−'+Math.abs(n):String(n));
const KEY='csp_karty_volna_hra_v1';
const GAME_NAMES={zoliky:'Žolíky',gin_rummy:'Gin rummy',marias:'Mariáš',custom:'Vlastná hra'};

let st=load()||blank();
let draft={},editing=null,errMsg='',timerId=null;

function blank(){return{phase:'setup',players:['','','',''].map((n,i)=>({id:'p'+(i+1),name:n})),limit:1000,rules:{game:'zoliky',close_points:-10,hand_multiplier:2,hand_rule:'bez dokladania',ace_value:10,joker_value:50,min_points:2,full_hand_points:100},scores:[],scorer:null,referee:false,started_at:null,finished_at:null}}
function load(){try{const r=localStorage.getItem(KEY);return r?JSON.parse(r):null}catch(_){return null}}
function persist(){try{localStorage.setItem(KEY,JSON.stringify(st))}catch(_){}}

/* ---------- setup ---------- */
function drawSetup(){
  $('setup').hidden=false;$('app').hidden=true;$('pills').hidden=true;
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
$('addP').onclick=()=>{readSetup();if(st.players.length<5){st.players.push({id:'p'+Date.now(),name:''});persist();drawSetup();document.querySelector(`[data-pn="${st.players.length-1}"]`)?.focus()}};
$('plist').addEventListener('click',e=>{const b=e.target.closest('[data-prm]');if(!b)return;readSetup();st.players.splice(Number(b.dataset.prm),1);persist();drawSetup()});
$('qv').addEventListener('click',e=>{const b=e.target.closest('[data-v]');if(!b)return;$('limit').value=b.dataset.v;markQuick()});
$('limit').addEventListener('input',markQuick);
$('startBtn').onclick=()=>{
  readSetup();
  const names=st.players.map(p=>p.name);
  if(names.some(n=>!n)){$('setupErr').textContent='Doplň mená všetkých hráčov.';return}
  if(new Set(names.map(n=>n.toLowerCase())).size!==names.length){$('setupErr').textContent='Mená hráčov sa nesmú opakovať.';return}
  if(!(st.limit>0)){$('setupErr').textContent='Zadaj hranicu hry.';return}
  $('setupErr').textContent='';
  st.phase='play';st.scores=[];st.scorer=null;st.referee=false;st.started_at=null;st.finished_at=null;draft={};editing=null;errMsg='';
  persist();render();
};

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
  $('hSub').textContent=players.map(p=>p.name).join(' · ');
  $('gameChip').textContent=over()?`Koniec · ${done} hier`:`Hra ${cur}`;
  $('limChip').innerHTML=`Hranica <b>${st.limit}</b>`;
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
function save(){
  const out={};let bad=null;
  document.querySelectorAll('input[data-pid]').forEach(i=>i.classList.remove('bad'));
  for(const p of st.players){const el=document.querySelector(`input[data-pid="${p.id}"]`);const n=parsePts(el?.value);
    if(n===null){el?.classList.add('bad');bad=bad||`Doplň body hráča ${p.name}.`;continue}
    if(n>=0&&n<Number(st.rules.min_points||0)){el?.classList.add('bad');bad=bad||`${p.name}: najmenej ${st.rules.min_points} body podľa pravidiel.`;continue}
    out[p.id]=n}
  if(!bad&&Object.values(out).filter(v=>v<0).length>1)bad='Zápornými bodmi môže hru vyhrať len jeden hráč.';
  if(bad){errMsg=bad;render();return}
  errMsg='';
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
}

document.addEventListener('change',e=>{const sw=e.target.closest('input[data-scorer]');if(!sw)return;if(!sw.checked){sw.checked=true;return}st.scorer=sw.dataset.scorer;st.referee=false;st.started_at=st.started_at||new Date().toISOString();persist();render();document.querySelector('input[data-pid]')?.focus()});
document.addEventListener('input',e=>{const i=e.target.closest('input[data-pid]');if(i){draft[i.dataset.pid]=i.value;i.classList.remove('bad')}});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('input[data-pid]')){e.preventDefault();const all=[...document.querySelectorAll('input[data-pid]')];const i=all.indexOf(e.target);if(i<all.length-1)all[i+1].focus();else save()}});
document.addEventListener('click',e=>{
  const pm=e.target.closest('[data-pm]');
  if(pm){const el=document.querySelector(`input[data-pid="${pm.dataset.pm}"]`);if(el){const v=String(el.value||'').replace('−','-');el.value=v.startsWith('-')?v.slice(1):('-'+v);draft[pm.dataset.pm]=el.value;el.focus()}return}
  if(e.target.closest('[data-ref]')){st.scorer=null;st.referee=true;st.started_at=st.started_at||new Date().toISOString();persist();render();return}
  const act=e.target.closest('[data-act]')?.dataset.act;
  if(act==='save')save();
  if(act==='cancel'){editing=null;draft={};errMsg='';render()}
  if(act==='showend')showEnd();
  if(act==='setup'){if(rows().length&&!confirm('Vrátiť sa do nastavení? Po stlačení „Začať hru“ sa rozohraná hra vymaže.'))return;st.phase='setup';persist();render()}
  const tr=e.target.closest('tr.editable[data-game]');
  if(tr&&e.target.closest('td.lbl')&&scorerSet()){editing=Number(tr.dataset.game);draft={};errMsg='';render()}
});
$('endFix').onclick=()=>{$('endOv').classList.remove('open');st.phase='play';st.finished_at=null;editing=rows().length;draft={};persist();render()};
$('endNew').onclick=()=>{$('endOv').classList.remove('open');st.phase='play';st.scores=[];st.scorer=null;st.referee=false;st.started_at=null;st.finished_at=null;editing=null;draft={};persist();render()};
$('endSetup').onclick=()=>{$('endOv').classList.remove('open');st.phase='setup';st.scores=[];st.started_at=null;st.finished_at=null;persist();render()};

if(st.phase==='setup')drawSetup();else render();
if(st.phase==='over')showEnd();
})();
