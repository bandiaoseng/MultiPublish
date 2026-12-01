import assert from 'node:assert/strict';
import test from 'node:test';
import {dueWorks,mergeRefs,parsePublicInput,publicLink,samePublicWork,verifiedPreviewTime,visibleCount} from './public-team.ts';
import {acceptObservations,freshTeamData,makeMaterials,parseTeamData} from './team-stats.ts';
import type {TeamSource,Observation} from './team-stats';
import {kuaishouProfileCards} from './kuaishou-public.ts';
test('public registration strips tracking and accepts a single URL in phone share text',()=>{
  assert.equal(parsePublicInput('关注她 https://v.douyin.com/AnyCode/ 8pm').kind,'share');
  assert.deepEqual(publicLink('https://www.iesdouyin.com/share/user/Test_123/?from=share'),publicLink('https://www.douyin.com/user/Test_123'));
  assert.equal(publicLink('https://v.m.chenzhongtech.com/fw/user/3xTest1/?origin=share')?.url,'https://www.kuaishou.com/profile/3xTest1');
  assert.equal(publicLink('https://channels.weixin.qq.com/web/pages/home?finderUserName=abc%40finder&ticket=secret')?.url,'https://channels.weixin.qq.com/web/pages/home?finderUserName=abc%40finder');
  assert.equal(publicLink('https://weixin.qq.com/sph/OnePublicKey')?.kind,'share');
});
test('only supported official HTTPS public routes are accepted',()=>{
  for(const url of ['http://www.douyin.com/user/Test','https://www.douyin.com.evil.example/user/Test','https://evil:secret@www.douyin.com/user/Test','https://www.douyin.com:88/user/Test','file:///F:/x','https://open.kuaishou.com/oauth2/authorize','https://www.douyin.com/user/X%2FY','https://www.douyin.com/','https://v.douyin.com/a/b'])assert.equal(publicLink(url),undefined,url);
});
test('keeps the public Kuaishou profile landing site and discards share tracking parameters',()=>{
  const url='https://live.kuaishou.com/profile/3xExample123';
  assert.deepEqual(parsePublicInput('主页 '+url+'?shareId=sample&shareToken=discard'),{platform:'kuaishou',kind:'profile',key:'3xExample123',url});
  assert.equal(publicLink('https://www.kuaishou.com/short-video/3xExample123')?.kind,'work');
});
test('a WeChat single-work preview must resolve to the registered share code',()=>{
  const share=parsePublicInput('https://weixin.qq.com/sph/Test987');
  const url='https://channels.weixin.qq.com/finder-preview/pages/sph?id=Test987';
  const landed=parsePublicInput(url+'&from=example');
  assert.deepEqual(landed,{platform:'weixin',kind:'work',key:'sph_Test987',url});
  assert.equal(samePublicWork(share,landed),true);
  assert.equal(samePublicWork(landed,landed),true);
  assert.equal(samePublicWork(parsePublicInput('https://weixin.qq.com/sph/Other123'),landed),false);
  assert.equal(samePublicWork(parsePublicInput('https://v.kuaishou.com/Other123'),landed),false);
  for(const invalid of [url+'&id=Other123',url.replace('Test987','%2F%2Fevil'),url.replace('channels.weixin.qq.com','weixin.qq.com')])assert.equal(publicLink(invalid),undefined);
});
test('public Kuaishou profile cards require the exact owner and distinguish zero, hidden data and approximate counts',()=>{
  const at=Date.UTC(2026,10,23);
  const card={id:'3xAbcd123',author:{id:'owner-a',name:'同事',timestamp:at},counts:{like:0,displayView:'3.1w',displayComment:'4'}};
  const input={data:{result:1,list:[card,{...card,id:'3xWrong001',author:{id:'owner-b'}},{...card,id:'3xPrivate1',author:{id:'owner-a',privacy:true}},{...card,id:'3xHidden99'}]}};
  const result=kuaishouProfileCards(input,'owner-a',3,at);
  assert.equal(result.length,1);assert.equal(result[0].row.key,card.id);
  assert.deepEqual(result[0].row.counts,{likes:0,plays:31000,comments:4,shares:null,favorites:null});
  assert.deepEqual(result[0].row.approximate,['plays']);
  assert.equal(result[0].row.published,null);assert.equal(result[0].row.preciseTime,false);
  assert.deepEqual(kuaishouProfileCards(input,'owner-a',0,at),[]);
  assert.deepEqual(kuaishouProfileCards({data:{result:2,list:[card]}},'owner-a',1,at),[]);
});
test('only uses an exact WeChat publication time when its date, author and title agree with the public preview',()=>{
  const time=Date.parse('2025-01-02T17:41:00+08:00');
  const payload={errCode:0,data:{authorInfo:{nickname:'同事'},feedInfo:{description:'公开作品',createtime:time/1000}}};
  assert.equal(verifiedPreviewTime(payload,'同事','公开作品','2025年1月2日'),new Date(time).toISOString());
  assert.equal(verifiedPreviewTime(payload,'其他人','公开作品','2025年1月2日'),undefined);
  assert.equal(verifiedPreviewTime(payload,'同事','其他作品','2025年1月2日'),undefined);
  assert.equal(verifiedPreviewTime(payload,'同事','公开作品','2025年1月3日'),undefined);
});
test('visible metrics distinguish zero, rounding and unavailable values',()=>{
  assert.deepEqual(visibleCount('0'),{value:0,approx:false});assert.deepEqual(visibleCount('1.2万'),{value:12000,approx:true});assert.deepEqual(visibleCount('1,201'),{value:1201,approx:false});assert.deepEqual(visibleCount('99+'),{value:99,approx:true});
  for(const v of ['收藏','—','1.5','关注2.6万','3/5','-1'])assert.equal(visibleCount(v),undefined);
});
test('works and latest counts survive an unavailable list and include visible unmatched public videos',()=>{
  const source:TeamSource={id:'a',name:'同事',platform:'douyin',scope:'public',profile:'https://www.douyin.com/user/Test_123',refs:[],status:'waiting',note:'',skipped:0};
  const d=freshTeamData();d.sources.push(source);
  const sample:Observation={key:'x',title:'温室排湿 #大棚',counts:{plays:null,likes:3,comments:0,favorites:2,shares:null},published:null,preciseTime:false,approximate:[]};
  acceptObservations(d,source,[sample],[],100);acceptObservations(d,source,[],[],200);
  assert.equal(d.posts.length,1);assert.equal(d.posts[0].observed,100);assert.equal(d.posts[0].counts.comments,0);
  acceptObservations(d,source,[{...sample,counts:{...sample.counts,likes:4}}],makeMaterials([],['F:/视频/温室排湿.mp4']),300);
  assert.equal(d.posts.length,1);assert.equal(d.posts[0].materialTitle,'温室排湿');assert.equal(d.posts[0].counts.likes,4);
  assert.equal(parseTeamData(JSON.parse(JSON.stringify(d))).sources[0].scope,'public');
  assert.equal(parseTeamData({schema:1,folder:'',sources:[{...source,scope:'materials',profile:undefined,refs:undefined}],posts:[]}).sources.length,1);
});
test('deduplication and fair scheduling preserve older works during continuous uploads',()=>{
  const ref=(key:string,attempted?:number)=>({key,url:'https://www.douyin.com/video/'+key,attempted});
  const old=[ref('older',10),ref('recent',500)];
  const queue=mergeRefs(old,[ref('older'),...Array.from({length:9},(_,i)=>ref('new'+i))]);
  assert.equal(queue.length,11);assert.equal(queue[0].attempted,10);
  assert.deepEqual(dueWorks(queue,4).map(v=>v.key),['new0','new1','older','recent']);
});
