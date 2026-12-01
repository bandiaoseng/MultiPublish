import assert from 'node:assert/strict';
import test from 'node:test';
import {acceptObservations,earliestFirstSample,findMaterial,freshTeamData,makeMaterials,materialIndex,metricSample,parseTeamData,showCount} from './team-stats.ts';
import type {Observation,TeamSource} from './team-stats';
import type {PublishDraft} from './types';

const draft:PublishDraft={id:'original',type:'video',title:'温室浇水',description:'温室里如何判断浇水时机',accountIds:[],topics:[],mediaPaths:['F:/工作/大棚水分管理_最终版.mp4'],createdAt:'2026-01-01',platformOptions:{kuaishou:{description:'什么时候给大棚浇水 #水分管理'},douyin:{title:'大棚浇水时间'}}};
const source=(id:string):TeamSource=>({id,scope:'materials',platform:'kuaishou',name:id,status:'ready',note:'',skipped:0});
const row:Observation={key:'video-1',title:'什么时候给大棚浇水 #水分管理',published:1600000000000,preciseTime:true,counts:{plays:0,comments:2,likes:null},approximate:[]};
const materials=makeMaterials([draft],[]);

test('camera roll filename, platform caption and saved titles point to the same original',()=>{
  const index=materialIndex(materials);
  for(const title of ['温室浇水','大棚水分管理','什么时候给大棚浇水 #水分管理','大棚浇水时间','大棚水分管理\n随片说明'])
    assert.equal(findMaterial(title,index)?.id,materials[0].id);
  assert.equal(findMaterial('大棚水分管理 今天的家庭照片',index),undefined);
});
test('overlapping aliases and personal works are excluded, including a newly ambiguous older match',()=>{
  const d=freshTeamData(),s=source('a'),now=Date.now();
  acceptObservations(d,s,[row,{...row,key:'other',title:'一家人旅行'}],materials,now);
  assert.equal(d.posts.length,1);assert.equal(s.skipped,1);assert.doesNotMatch(JSON.stringify(d),/一家人旅行/);
  const ambiguous=makeMaterials([draft,{...draft,mediaPaths:['F:/工作/另一个版本.mp4']}],[]);
  acceptObservations(d,s,[row],ambiguous,now+1);
  assert.equal(d.posts.length,0);assert.equal(s.skipped,1);
});
test('repeated fetches update one work per person and persist missing fields as missing',()=>{
  const d=freshTeamData(),s=source('a');
  acceptObservations(d,s,[row,row],materials,1);
  acceptObservations(d,s,[{...row,counts:{plays:70,likes:null,comments:4}}],materials,2);
  acceptObservations(d,source('b'),[row],materials,3);
  assert.equal(d.posts.length,2);assert.equal(d.posts[0].counts.plays,70);assert.equal(d.posts[1].counts.plays,0);
  assert.equal(showCount(d.posts[0].counts.likes),'—');assert.equal(showCount(0),'0');
});
test('first-day comparisons use only an observed 24 to 25 hour sample',()=>{
  const d=freshTeamData(),s=source('a'),at=row.published!;
  const ingest=(hours:number,plays:number)=>acceptObservations(d,s,[{...row,counts:{...row.counts,plays}}],materials,at+hours*3600000);
  ingest(23.9,9);assert.equal(Boolean(d.posts[0].dayOne),false);
  ingest(24.2,12);ingest(36,37);
  assert.deepEqual(d.posts[0].dayOne?.counts,{...row.counts,plays:12});assert.equal(d.posts[0].counts.plays,37);
  const old=freshTeamData();acceptObservations(old,s,[row],materials,at+8*86400000);assert.equal(old.posts[0].dayOne,undefined);
});

test('new releases record their first available numbers immediately and preserve them across later reads',()=>{
  const data=freshTeamData(),owner:TeamSource={...source('a'),scope:'public',profile:'https://www.douyin.com/user/a',refs:[]};
  const discovered=row.published!+60000;
  const missing={likes:null,comments:null,plays:null,shares:null,favorites:null};
  acceptObservations(data,owner,[{...row,counts:missing}],[],discovered);
  const post=data.posts[0];
  assert.equal(post.firstSample,undefined);
  assert.equal(metricSample(post,'latest'),undefined);

  const sampledAt=discovered+3000;
  const firstCounts={...missing,likes:0,shares:10000};
  acceptObservations(data,owner,[{...row,sampledAt,counts:firstCounts,approximate:['shares']}],[],sampledAt+15000);
  assert.deepEqual(post.firstSample,{at:sampledAt,counts:firstCounts,approximate:['shares']});
  assert.deepEqual(metricSample(post,'first'),metricSample(post,'latest'));

  const latest=sampledAt+30000;
  acceptObservations(data,owner,[{...row,counts:{...missing,likes:14,comments:3}}],[],latest);
  const restored=parseTeamData(JSON.parse(JSON.stringify(data))).posts[0];
  assert.deepEqual(restored.firstSample,{at:sampledAt,counts:firstCounts,approximate:['shares']});
  assert.equal(metricSample(restored,'latest')?.at,latest);
  assert.deepEqual(restored.counts,{...missing,likes:14,comments:3,shares:10000});
  assert.equal(restored.metricAt?.shares,sampledAt);

  acceptObservations(data,owner,[{...row,sampledAt:sampledAt+1,counts:{...missing,likes:2}}],[],latest+1);
  assert.equal(post.observed,latest);
  assert.equal(post.counts.likes,14);
});

test('upgrading preserves old evidence and labels the first newly measured sample without mixing cached values',()=>{
  const data=freshTeamData(),owner:TeamSource={...source('a'),scope:'public',profile:'https://www.douyin.com/user/a',refs:[]};
  const at=row.published!;
  const historic={at:at+2*86400000,dueAt:at+2*86400000,counts:{...row.counts},approximate:[]};
  data.posts.push({...row,observed:historic.at,sourceId:owner.id,dayTwo:historic,manualProductionId:'kept'});
  const post=parseTeamData(JSON.parse(JSON.stringify(data))).posts[0];
  assert.equal(post.firstSample,undefined);
  assert.deepEqual(post.dayTwo,historic);
  const fresh={likes:7,comments:null,plays:null};
  const now=historic.at+3600000;
  acceptObservations(data,owner,[{...row,counts:fresh}],[],now);
  assert.deepEqual(data.posts[0].firstSample,{at:now,counts:fresh,approximate:[],afterUpgrade:true});
  assert.equal(data.posts[0].counts.comments,2);
  assert.equal(data.posts[0].manualProductionId,'kept');
  assert.deepEqual(data.posts[0].dayTwo,historic);
});

test('merging duplicate sources keeps the earliest actual sample and its original numbers',()=>{
  const first={at:100,counts:row.counts,approximate:[]};
  const later={at:200,counts:{plays:200,likes:2,comments:null},approximate:[]};
  const marked={...first,afterUpgrade:true as const};
  assert.equal(earliestFirstSample(undefined,undefined),undefined);
  assert.equal(earliestFirstSample(first,undefined),first);
  assert.equal(earliestFirstSample(undefined,marked),marked);
  assert.equal(earliestFirstSample(later,marked),marked);
  assert.equal(earliestFirstSample(marked,later),marked);
  assert.equal(earliestFirstSample(marked,first),first);
  assert.equal(earliestFirstSample(first,marked),first);
});
