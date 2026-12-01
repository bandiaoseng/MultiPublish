import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptObservations, freshTeamData, parseTeamData} from './team-stats.ts';
import type {Observation,TeamData,TeamSource} from './team-stats';
import {assignPost,blankProduction,cleanProduction,matchProduction,productionIndex,removeProduction,saveProduction} from './team-production.ts';
import {dueCaptureKeys, twoDayDue, twoDays} from './team-milestones.ts';
import {publicPublishTime, selectPublicBatch} from './public-team.ts';
import {datedSource,mayCheckRef,recentPublication,recentRows,teamLookback} from './team-window.ts';

const date=Date.parse('2026-11-20T17:00:00+08:00');
test('the report uses a rolling inclusive five-day publishing interval',()=>{
  const cutoff=date-teamLookback;
  assert.ok(recentPublication(cutoff,date));
  assert.ok(recentPublication(date,date));
  for(const t of [cutoff-1,date+1,undefined,null,NaN])assert.equal(recentPublication(t,date),false);
  assert.equal(recentPublication(cutoff,date+1),false);
});
test('a late discovery can verify a date but never qualifies metrics by discovery time',()=>{
  const ref={key:'k',url:'u',firstSeen:date};
  assert.equal(mayCheckRef(ref,date),true);
  assert.equal(mayCheckRef(ref,date+teamLookback+1),false);
  assert.equal(mayCheckRef({...ref,published:date-teamLookback-1},date),false);
  const incoming:Observation={key:'k',published:null,preciseTime:false,title:'同名',counts:{likes:0,comments:0,plays:null},approximate:[]};
  assert.deepEqual(recentRows([incoming],[],date,[ref]),[]);
  const previous={...incoming,published:date-1,sourceId:'correct',observed:date,preciseTime:true};
  const legacy={...owner('correct'),refs:[ref]};
  assert.equal(datedSource(legacy,[{...previous,sourceId:'other'}]).refs?.[0].published,undefined);
  assert.equal(datedSource(legacy,[previous]).refs?.[0].published,date-1);
  assert.deepEqual(recentRows([incoming],[previous],date).map(r=>[r.published,r.preciseTime,r.counts.likes]),[[date-1,true,0]]);
  assert.deepEqual(recentRows([incoming],[previous],date+teamLookback),[]);
  assert.deepEqual(recentRows([incoming],[],date,[{...ref,published:date-2}]).map(r=>[r.published,r.preciseTime]),[[date-2,false]]);
});
const input={...blankProduction,title:'草莓灰霉病',reference:'https://example.com/reference',madeOn:'2026-11-19',model:'测试模型',duration:'02:48',publishTitles:'先看花瓣再看果'};
const row:Observation={key:'post',title:'草莓灰霉病 #花期',published:date,preciseTime:true,counts:{likes:4,comments:0,favorites:null,shares:12,plays:null},approximate:['shares']};
const owner=(id:string):TeamSource=>({id,scope:'public',platform:'douyin',profile:'https://www.douyin.com/user/colleague'+id,refs:[],name:id,status:'ready',note:'',skipped:0});
function take(d:TeamData,src:string,o:Observation,at:number) {
  const source=d.sources.find(s=>s.id===src)??owner(src);
  if(!d.sources.includes(source))d.sources.push(source);
  acceptObservations(d,source,[o],[],at);
  return d.posts.find(p=>p.key===o.key&&p.sourceId===src)!;
}
test('an existing team store loads intact with no invented productions or historical snapshots',()=>{
  const d=freshTeamData();take(d,'a',row,date);
  const {productions,...legacy}=d;
  const next=parseTeamData(JSON.parse(JSON.stringify({...legacy,folder:'F:/videos',viewerAccountId:'self'})));
  assert.deepEqual(next.productions,[]);assert.equal(next.posts[0].dayTwo,undefined);
  assert.equal(next.folder,'F:/videos');assert.equal(next.viewerAccountId,'self');assert.deepEqual(next.sources,d.sources);
});
test('one production matches two colleagues; each exact platform publication time starts its own clock',()=>{
  const d=freshTeamData();
  const a=take(d,'a',row,date+twoDays);
  const b=take(d,'b',{...row,title:'先看花瓣再看果 #草莓',published:date+86400000},date+twoDays);
  assert.ok(a.dayTwo);assert.equal(b.dayTwo,undefined);
  saveProduction(d,{fields:input},'p',date);
  for(const p of d.posts)assert.equal(matchProduction(p,productionIndex(d.productions)),'p');
  const second=take(d,'b',{...row,published:date+86400000},date+twoDays+86400000);
  assert.equal(d.productions.length,1);assert.equal(d.posts.length,2);assert.equal(second.dayTwo?.at,date+twoDays+86400000);
});
test('capture times come from each read, never the end of a slow batch',()=>{
  const d=freshTeamData(), due=date+twoDays;
  const p=take(d,'a',{...row,sampledAt:due-1},due+90000);
  assert.equal(p.dayTwo,undefined);
  take(d,'a',{...row,sampledAt:due+550,counts:{...row.counts,likes:0,shares:null},approximate:[]},due+5*60000);
  assert.deepEqual(p.dayTwo,{dueAt:due,at:due+550,counts:{...row.counts,likes:0,shares:null},approximate:[]});
  assert.equal(p.counts.shares,12);
  const saved=structuredClone(p.dayTwo);
  take(d,'a',{...row,counts:{...row.counts,likes:300}},due+86400000);
  assert.equal(p.counts.likes,300);assert.deepEqual(p.dayTwo,saved);
  assert.deepEqual(parseTeamData(JSON.parse(JSON.stringify(d))).posts[0].dayTwo,saved);
});
test('offline catch-up records the real observation time and never invents a count',()=>{
  const d=freshTeamData();const due=date+twoDays;
  take(d,'a',row,date+1000);
  const p=take(d,'a',{...row,published:null,preciseTime:false,counts:{likes:null,comments:null,plays:null}},due+5*3600000);
  assert.equal(twoDayDue(p),due);assert.equal(p.dayTwo,undefined);
  const caughtUp=take(d,'a',{...row,counts:{plays:null,likes:null,comments:0}},due+6*3600000);
  assert.equal(caughtUp.dayTwo?.at,due+6*3600000);assert.equal(caughtUp.dayTwo?.dueAt,due);
  assert.equal(caughtUp.dayTwo?.counts.likes,null);assert.equal(caughtUp.dayTwo?.counts.comments,0);
});
test('a date-only or unknown post never starts a pretend midnight timer',()=>{
  const d=freshTeamData();const p=take(d,'a',{...row,preciseTime:false},date+3*twoDays);
  assert.equal(twoDayDue(p),undefined);assert.equal(p.dayTwo,undefined);
  take(d,'a',row,date+3*twoDays);assert.ok(p.dayTwo);
});
test('current deadlines precede backlog and failed attempts back off per post',()=>{
  const d=freshTeamData(), now=date+twoDays;
  const rows=[['old',date-86400000],['live',date],['future',date+10000],['retry',date-10000],['done',date-10000]] as const;
  for(const [key,published] of rows)take(d,'a',{...row,key,published},key==='done'?now:date);
  const refs=rows.map(([key])=>({key,url:'u/'+key,attempted:key==='retry'?now-1000:date}));
  assert.deepEqual(dueCaptureKeys(d.posts,refs,now),['live','old']);
  const batch=selectPublicBatch([...refs,{key:'fresh',url:'u/fresh'}],['live','old'],true,3);
  assert.deepEqual(batch.map(x=>x.key),['live','old','fresh']);
  assert.ok(dueCaptureKeys(d.posts,refs,now+11*60000).includes('retry'));
});
test('ambiguous titles stay unmatched; an explicit link survives resampling and editing and is reversible',()=>{
  const d=freshTeamData();saveProduction(d,{fields:input},'A',date);saveProduction(d,{fields:input},'B',date);
  const p=take(d,'a',row,date+twoDays);
  assert.equal(matchProduction(p,productionIndex(d.productions)),undefined);
  assignPost(d,p,'B');
  const refreshed=take(d,'a',{...row,title:'同事换了标题'},date+twoDays+10000);
  saveProduction(d,{id:'B',fields:{...input,title:'新标题',notes:'本条已核实'}},'unused',date+10000);
  assert.equal(matchProduction(refreshed,productionIndex(d.productions)),'B');
  const snapshot=structuredClone(p.dayTwo);
  removeProduction(d,'B');assert.equal(d.posts.length,1);assert.deepEqual(p.dayTwo,snapshot);assert.equal(p.manualProductionId,undefined);
});
test('matches can use material titles without attaching an unrelated reference URL or substring',()=>{
  const d=freshTeamData();saveProduction(d,{fields:input},'A',date);
  const index=productionIndex(d.productions);
  assert.equal(matchProduction({title:'别的标题',materialTitle:'草莓灰霉病'},index),'A');
  assert.equal(matchProduction({title:'草莓灰霉病 草莓灰霉病 #种植'},index),'A');
  assert.equal(matchProduction({title:'草莓灰霉病害的区别'},index),undefined);
  assert.equal(matchProduction({title:input.reference},index),undefined);
  assert.throws(()=>assignPost(d,{sourceId:'a',key:'missing'},'A'));
});
test('creation from a discovered work binds only that post; form roundtrip retains all fields',()=>{
  const d=freshTeamData(),p=take(d,'a',row,date),q=take(d,'b',row,date);
  saveProduction(d,{fields:input,post:p},'p',date);
  assert.equal(p.manualProductionId,'p');assert.equal(q.manualProductionId,undefined);
  const restored=parseTeamData(JSON.parse(JSON.stringify(d)));
  assert.equal(restored.productions[0].model,input.model);assert.equal(restored.productions[0].reference,input.reference);
  assert.throws(()=>cleanProduction({...input,title:' '}));assert.throws(()=>cleanProduction({...input,madeOn:'2026-02-31'}));
  assert.throws(()=>cleanProduction({...input,reference:'file:///etc/hosts'}));
});
test('timestamps on public pages accept exact local and ISO times and distinguish date-only values',()=>{
  assert.deepEqual(publicPublishTime('发布时间：2026年11月20日 17:00'),{published:date,preciseTime:true});
  assert.equal(publicPublishTime('2026-11-20T09:00:00Z').published,date);
  assert.equal(publicPublishTime('11 小时前').published,null);
  assert.equal(publicPublishTime('2026-11-20').preciseTime,false);
  assert.equal(publicPublishTime('2026-02-31 17:00').published,null);
});
