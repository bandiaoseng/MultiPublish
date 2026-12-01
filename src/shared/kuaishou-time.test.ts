import test from 'node:test';
import assert from 'node:assert/strict';
import {parseKuaishouAuthorTime,kuaishouTimeIsRecent} from './kuaishou-time.ts';
import {acceptObservations,freshTeamData,parseTeamData} from './team-stats.ts';
import type {Observation,TeamSource} from './team-stats';
import {mergeRefs,needsKuaishouDetailMigration} from './public-team.ts';
import {datedSource,mayCheckRef,publicationFields,publicationSortTime,recentPublicationRecord,recentRows} from './team-window.ts';
import {twoDayDue} from './team-milestones.ts';

const local=(s:string)=>Date.parse(s+'+08:00');
const now=local('2026-11-24T11:35:00');
test('verified Kuaishou author dates preserve actual precision and reject future, invalid or mixed text',()=>{
  const full=parseKuaishouAuthorTime('发布于 2026年11月20日 18:07',now)!;
  assert.equal(full.kind,'exact');
  assert.equal(full.published,local('2026-11-20T18:07:00'));
  assert.equal(full.latest,local('2026-11-20T18:07:59.999'));
  const date=parseKuaishouAuthorTime('作者\n2026-11-20',now)!;
  assert.equal(date.kind,'date');
  assert.equal(date.published,null);
  assert.equal(date.label,'2026-11-20');
  const leap=parseKuaishouAuthorTime('2024/2/29 09:10:34',now)!;
  assert.equal(leap.label,'2024-02-29 09:10:34');
  for(const raw of ['2025年2月29日','2026-13-04','2026-11-20 24:00','2026-11-24 20:00','2026-11-25','11-20','2026-11-23 已更新','视频作者\n标题\n3天前','客户说3天前'])
    assert.equal(parseKuaishouAuthorTime(raw,now),undefined,raw);
});
test('yesterday and the day before use the Shanghai calendar across midnight, a new year, and leap day',()=>{
  const newYear=local('2027-01-01T00:03:00');
  assert.equal(parseKuaishouAuthorTime('昨天',newYear)?.label,'2026-12-31');
  assert.equal(parseKuaishouAuthorTime('前天 09:10',newYear)?.published,local('2026-12-30T09:10:00'));
  assert.equal(parseKuaishouAuthorTime('昨天',local('2024-03-01T00:01:00'))?.label,'2024-02-29');
  assert.equal(parseKuaishouAuthorTime('今天',newYear)?.latest,newYear);
  for(const raw of ['刚刚','1分钟前','3小时前']){
    const value=parseKuaishouAuthorTime(raw,newYear)!;
    assert.equal(value.published,null);
    assert.ok(value.earliest<newYear&&value.latest<=newYear);
    assert.ok(kuaishouTimeIsRecent(value,newYear));
  }
});
test('day offsets cover both elapsed and calendar interpretations; an uncertain five-day boundary is excluded',()=>{
  const sample=parseKuaishouAuthorTime('示例创作者\n3天前',now)!;
  assert.equal(sample.label,'约 2026-11-20 至 2026-11-21');
  assert.ok(sample.earliest<=local('2026-11-20T15:00:00'));
  assert.ok(sample.latest>=local('2026-11-21T23:59:00'));
  assert.ok(kuaishouTimeIsRecent(sample,now));
  assert.ok(kuaishouTimeIsRecent(parseKuaishouAuthorTime('4天前',now)!,now));
  assert.ok(!kuaishouTimeIsRecent(parseKuaishouAuthorTime('5天前',now)!,now));
  assert.ok(!kuaishouTimeIsRecent(parseKuaishouAuthorTime('2026-11-19',now)!,now));
  assert.ok(kuaishouTimeIsRecent(parseKuaishouAuthorTime('2026-11-19 11:35',now)!,now));
  assert.ok(!kuaishouTimeIsRecent(sample,now+3*86_400_000));
});
test('a recent range survives production storage, listing and resampling without manufacturing milestone times',()=>{
  const owner:TeamSource={id:'a',platform:'kuaishou',name:'a',scope:'public',profile:'https://live.kuaishou.com/profile/xx',refs:[],status:'partial',note:'',skipped:0};
  const row:Observation={key:'k',title:'标题',published:null,preciseTime:false,publicationTime:parseKuaishouAuthorTime('3天前',now),counts:{likes:0,plays:12,comments:null},approximate:[]};
  const old={...row,key:'old',publicationTime:parseKuaishouAuthorTime('5天前',now)};
  const data=freshTeamData();data.sources=[owner];
  const rows=recentRows([row,old],[],now);
  assert.deepEqual(rows.map(r=>r.key),['k']);
  acceptObservations(data,owner,rows,[],now);
  const post=parseTeamData(JSON.parse(JSON.stringify(data))).posts[0];
  assert.equal(post.published,null);
  assert.equal(post.preciseTime,false);
  assert.equal(post.firstSample?.counts.likes,0);
  assert.equal(post.dayOne,undefined);
  assert.equal(post.dayTwo,undefined);
  assert.equal(twoDayDue(post),undefined);
  assert.ok(recentPublicationRecord(post,now));
  assert.ok(publicationSortTime(post)>0);
  let refs=mergeRefs([],[{key:'k',url:'https://www.kuaishou.com/short-video/k',publicationTime:row.publicationTime,detailCheckedAt:now}]);
  refs=mergeRefs(refs,[{key:'k',url:refs[0].url,attempted:now+1000}]);
  assert.equal(refs[0].detailCheckedAt,now);
  assert.equal(refs[0].publicationTime?.label,row.publicationTime?.label);
  assert.ok(mayCheckRef(refs[0],now));
  const precise=local('2026-11-20T19:14:00');
  acceptObservations(data,owner,[{...row,publicationTime:undefined,published:precise,preciseTime:true}],[],now+1000);
  acceptObservations(data,owner,[row],[],now+2000);
  assert.equal(data.posts[0].published,precise);
  assert.equal(data.posts[0].publicationTime,undefined);
  assert.equal(datedSource({...owner,refs},data.posts).refs?.[0].published,precise);
  const restored=recentRows([{...row,publicationTime:undefined}],[],now,refs)[0];
  assert.equal(restored.publicationTime?.label,row.publicationTime?.label);
  assert.equal(publicationFields(row,{published:precise,preciseTime:true}).published,precise);
});

test('only legacy registered Kuaishou homes with unresolved date evidence need immediate migration',()=>{
  const source:TeamSource={id:'a',platform:'kuaishou',name:'a',scope:'public',profile:'https://live.kuaishou.com/profile/3xabcd123',
    refs:[{key:'k',url:'u',attempted:now}],status:'partial',note:'',skipped:0};
  assert.ok(needsKuaishouDetailMigration(source));
  for(const pendingDetails of [false,true])assert.equal(needsKuaishouDetailMigration({...source,pendingDetails}),false);
  assert.equal(needsKuaishouDetailMigration({...source,refs:[{...source.refs![0],publicationTime:parseKuaishouAuthorTime('3天前',now)}]}),false);
  assert.equal(needsKuaishouDetailMigration({...source,refs:[{...source.refs![0],published:now}]}),false);
  assert.equal(needsKuaishouDetailMigration({...source,platform:'douyin'}),false);
  assert.equal(needsKuaishouDetailMigration({...source,profile:'https://www.kuaishou.com/short-video/3xabcd123'}),false);
});
