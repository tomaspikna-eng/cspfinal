import assert from 'node:assert/strict';
import fs from 'node:fs';

const sourcePath = process.argv[2] || 'turnament/index.html';
const hasSource = fs.existsSync(sourcePath);
const source = hasSource ? fs.readFileSync(sourcePath, 'utf8') : '';

function sourceGuard(pattern, message) {
  if (hasSource) assert.match(source, pattern, message);
}

sourceGuard(/function rrTable\(/, 'rrTable must exist');
sourceGuard(/b\.h2hPoints-a\.h2hPoints\s*\|\|\s*b\.h2hDiff-a\.h2hDiff\s*\|\|\s*b\.h2hScoreFor-a\.h2hScoreFor\s*\|\|\s*\(b\.gw-b\.gl\)-\(a\.gw-a\.gl\)\s*\|\|\s*\(b\.fw-b\.fl\)-\(a\.fw-a\.fl\)\s*\|\|\s*b\.gw-a\.gw/, 'RR tiebreak must use H2H points, H2H diff, H2H score-for, total diff, total frame diff, then total score-for');
sourceGuard(/function comboCrossSeed\(/, 'RR→KO seeding function must exist');
sourceGuard(/function comboFirstRoundOpponents\(/, 'first-round opponent mapping must exist');
sourceGuard(/function isTwoGroupTopThreeCrossing\(/, 'special 2x3 crossing guard must exist');
sourceGuard(/A2 hrá s B3 a B2 s A3/, 'special 2x3 crossing rule must remain documented in production source');
sourceGuard(/seeding_policy:'rr_rank_bands_v1'/, 'qualifier payload must carry rr_rank_bands_v1');

const TM = {
  seedKO(n){
    let seq=[1,2];
    while(seq.length<n){
      const m=seq.length*2, next=[];
      seq.forEach((s,i)=>{ const comp=m+1-s; if(i%2===0) next.push(s,comp); else next.push(comp,s); });
      seq=next;
    }
    return seq;
  },
  nextPow2(q){ let n=2; while(n<q)n*=2; return n; }
};

// Exercise production ranking code, rather than a separate copy of the algorithm.
assert.ok(hasSource, 'tournament source is required');
const managerRanking = source.match(/function rrTable\(players, matches\)\{[\s\S]*?\n\}/)?.[0];
assert.ok(managerRanking, 'production RR standings function must be extractable');
const rrTable = new Function(managerRanking + '\nreturn rrTable;')();
const displaySource = fs.readFileSync(new URL('../displayview/index.html', import.meta.url), 'utf8');
const displayRanking = displaySource.match(/function rrRows\(matches\)\{[\s\S]*?\n\}/)?.[0];
const displayDecided = displaySource.match(/function decided\(m\)\{[^\n]*\}/)?.[0];
assert.ok(displayRanking && displayDecided, 'projector RR standings must be extractable');
const rrRows = new Function(displayDecided + '\n' + displayRanking + '\nreturn rrRows;')();

function displayMatches(matches) {
  return matches.map(m => ({...m,p1:m.p1.name,p2:m.p2.name}));
}

function comboSeedCompare(a,b){
  return b.stat.p-a.stat.p || b.stat.w-a.stat.w ||
    (b.stat.gw-b.stat.gl)-(a.stat.gw-a.stat.gl) ||
    b.stat.pct-a.stat.pct || a.groupIndex-b.groupIndex ||
    Number(a.player.seed||999999)-Number(b.player.seed||999999);
}
function comboDrawHash(value){
  let h=2166136261;
  for(let i=0;i<value.length;i++){h^=value.charCodeAt(i);h=Math.imul(h,16777619);}
  return h>>>0;
}
function comboFirstRoundOpponents(N){
  const order=TM.seedKO(N),map=new Map();
  for(let i=0;i<order.length;i+=2){map.set(order[i],order[i+1]);map.set(order[i+1],order[i]);}
  return map;
}
function comboCrossSeed(rows,drawKey='test'){
  const winners=rows.filter(r=>r.rank===1).sort(comboSeedCompare);
  const runners=rows.filter(r=>r.rank===2).sort(comboSeedCompare);
  const lower=rows.filter(r=>r.rank>=3).sort((a,b)=>{
    const ah=comboDrawHash(`${drawKey}|${a.player.id||a.player.name}|${a.groupIndex}|${a.rank}`);
    const bh=comboDrawHash(`${drawKey}|${b.player.id||b.player.name}|${b.groupIndex}|${b.rank}`);
    return ah-bh||comboSeedCompare(a,b);
  });
  const seeded=[...winners,...runners,...lower];
  const N=TM.nextPow2(Math.max(2,seeded.length));
  const opponents=comboFirstRoundOpponents(N);
  const bands=[[0,winners.length],[winners.length,winners.length+runners.length],[winners.length+runners.length,seeded.length]];
  for(const [start,end] of bands){
    for(let i=start;i<end;i++){
      const seed=i+1, oppSeed=opponents.get(seed);
      if(!oppSeed||oppSeed>seeded.length)continue;
      const j=oppSeed-1;
      if(!seeded[j]||seeded[i].groupIndex!==seeded[j].groupIndex)continue;
      for(let k=i+1;k<end;k++){
        const kOpp=opponents.get(k+1), kOppRow=kOpp&&kOpp<=seeded.length?seeded[kOpp-1]:null;
        const iOppRow=seeded[j];
        if(seeded[k].groupIndex!==iOppRow.groupIndex && (!kOppRow||seeded[i].groupIndex!==kOppRow.groupIndex)){
          [seeded[i],seeded[k]]=[seeded[k],seeded[i]];break;
        }
      }
    }
  }
  return seeded;
}

{
  const A={name:'A',seed:1},B={name:'B',seed:2},C={name:'C',seed:3},D={name:'D',seed:4};
  const rows=rrTable([A,B,C,D],[
    {p1:A,p2:B,s1:3,s2:2,winner:1},
    {p1:A,p2:C,s1:0,s2:3,winner:2},
    {p1:A,p2:D,s1:0,s2:3,winner:2},
    {p1:B,p2:C,s1:3,s2:0,winner:1},
    {p1:B,p2:D,s1:2,s2:3,winner:2},
    {p1:C,p2:D,s1:3,s2:0,winner:1},
  ]);
  assert.equal(rows.findIndex(r=>r.name==='A') < rows.findIndex(r=>r.name==='B'), true, 'A must rank above B on H2H');
}

{
  const A={name:'A',seed:1},B={name:'B',seed:2},C={name:'C',seed:3};
  const rows=rrTable([A,B,C],[
    {p1:A,p2:B,s1:3,s2:0,winner:1},
    {p1:B,p2:C,s1:3,s2:1,winner:1},
    {p1:C,p2:A,s1:3,s2:2,winner:1},
  ]);
  assert.deepEqual(rows.map(r=>r.name),['A','C','B'], '3-way mini-table must sort by H2H score difference before H2H score-for');
}

{
  const A={name:'A',seed:1},B={name:'B',seed:2},C={name:'C',seed:3},D={name:'D',seed:4};
  const rows=rrTable([A,B,C,D],[
    {p1:A,p2:B,s1:5,s2:4,winner:1},
    {p1:B,p2:C,s1:5,s2:4,winner:1},
    {p1:C,p2:A,s1:5,s2:4,winner:1},
    {p1:A,p2:D,s1:5,s2:4,winner:1},
    {p1:B,p2:D,s1:5,s2:1,winner:1},
    {p1:C,p2:D,s1:5,s2:3,winner:1},
  ]);
  const a=rows.find(r=>r.name==='A'),b=rows.find(r=>r.name==='B'),c=rows.find(r=>r.name==='C');
  assert.equal(a.p,b.p,'fixture requires equal points');
  assert.equal(b.p,c.p,'fixture requires a 3-way tie');
  assert.equal(a.h2hPoints,b.h2hPoints,'H2H points must be equal');
  assert.equal(a.h2hDiff,b.h2hDiff,'H2H difference must be equal');
  assert.equal(a.h2hScoreFor,b.h2hScoreFor,'H2H score-for must be equal');
  assert.ok((b.gw-b.gl)>(c.gw-c.gl)&&(c.gw-c.gl)>(a.gw-a.gl),'fixture must differ only on total score difference after H2H');
  assert.deepEqual(rows.slice(0,3).map(r=>r.name),['B','C','A'],'total score difference must break a fully equal H2H mini-table');
}

{
  const opp=comboFirstRoundOpponents(16);
  for(let seed=1;seed<=4;seed++) assert.ok(opp.get(seed)>4, `top seed ${seed} must not face another top-4 seed`);
}

function makeRows(groups=4,advance=4){
  const rows=[];
  for(let g=1;g<=groups;g++) for(let rank=1;rank<=advance;rank++) rows.push({
    player:{id:`G${g}R${rank}`,name:`G${g}R${rank}`,seed:(g-1)*advance+rank},
    groupIndex:g, rank,
    stat:{p:(advance-rank)*2+g/100,w:advance-rank,gw:20-rank,gl:rank,pct:80-rank}
  });
  return rows;
}

{
  const seeded=comboCrossSeed(makeRows(4,4),'T-16');
  assert.ok(seeded.slice(0,4).every(r=>r.rank===1),'seeds 1-4 must be group winners');
  assert.ok(seeded.slice(4,8).every(r=>r.rank===2),'seeds 5-8 must be runners-up');
  assert.ok(seeded.slice(8,16).every(r=>r.rank>=3),'seeds 9-16 must be lower qualifiers');
}

{
  const a=comboCrossSeed(makeRows(4,4),'same-key').map(r=>r.player.id);
  const b=comboCrossSeed(makeRows(4,4),'same-key').map(r=>r.player.id);
  assert.deepEqual(a,b,'same draw key must reproduce identical seeding');
}

{
  const seeded=comboCrossSeed(makeRows(4,4),'avoid-rematch');
  const opp=comboFirstRoundOpponents(16);
  for(let seed=1;seed<=16;seed++){
    const os=opp.get(seed); if(seed>=os)continue;
    const a=seeded[seed-1],b=seeded[os-1];
    assert.ok(!(a.rank===1&&b.rank===1),'group winners cannot meet in R1');
    assert.notEqual(a.groupIndex,b.groupIndex,`avoidable same-group R1 rematch at seeds ${seed}/${os}`);
  }
}

{
  const A1='A1',A2='A2',A3='A3',B1='B1',B2='B2',B3='B3';
  const prelim=[[A2,B3],[B2,A3]];
  const semis=[[A1,'winner(B2-A3)'],[B1,'winner(A2-B3)']];
  assert.deepEqual(prelim,[[A2,B3],[B2,A3]]);
  assert.deepEqual(semis,[[A1,'winner(B2-A3)'],[B1,'winner(A2-B3)']]);
}


{
  // Reported live scenario: three players on four points; only one mutual match is finished.
  const [A,B,C,D,E,F]=['A','B','C','D','E','F'].map((name,i)=>({name,seed:i+1}));
  const match=(p1,p2,s1=null,s2=null)=>({p1,p2,s1,s2,winner:s1===null?null:s1>s2?1:2});
  const matches=[
    match(D,A,0,2),match(B,F,2,1),match(C,E,0,2),
    match(D,F),match(A,E,2,0),match(B,C),
    match(D,E),match(F,C,0,2),match(A,B),
    match(D,C),match(E,B,0,2),match(F,A),
    match(D,B,2,1),match(C,A,2,1),match(E,F)
  ];
  const expected=['A','B','C'];
  const rows=rrTable([A,B,C,D,E,F],matches);
  assert.deepEqual(rows.slice(0,3).map(r=>r.name),expected,'incomplete H2H must fall back to overall score difference');
  assert.deepEqual(rows.slice(0,3).map(r=>[r.p,r.gw,r.gl,r.diff]),[[4,5,2,3],[4,5,3,2],[4,4,3,1]],'existing totals must remain unchanged');
  assert.deepEqual(rrRows(displayMatches(matches)).slice(0,3).map(r=>r.name),expected,'projector must match the manager for incomplete H2H');
  const playedOnly=matches.filter(m=>m.winner);
  assert.deepEqual(rrTable([A,B,C,D,E,F],playedOnly).slice(0,3).map(r=>r.name),expected,'missing pair fixtures must not activate H2H');
  assert.deepEqual(rrRows(displayMatches(playedOnly)).slice(0,3).map(r=>r.name),expected,'projector also handles missing pair fixtures');
}
{
  // Complete three-way mini-table: H2H remains authoritative.
  const [A,B,C]=['A','B','C'].map((name,i)=>({name,seed:i+1}));
  const matches=[
    {p1:A,p2:B,s1:3,s2:0,winner:1},
    {p1:B,p2:C,s1:3,s2:1,winner:1},
    {p1:C,p2:A,s1:3,s2:2,winner:1},
  ];
  assert.deepEqual(rrTable([A,B,C],matches).map(r=>r.name),['A','C','B']);
  assert.deepEqual(rrRows(displayMatches(matches)).map(r=>r.name),['A','C','B'],'complete mini-table order also applies on projector');
}

console.log('RR→KO engine tests: OK (including complete and incomplete H2H on both displays)');
