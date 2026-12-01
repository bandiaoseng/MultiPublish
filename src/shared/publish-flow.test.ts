import assert from 'node:assert/strict';
import test from 'node:test';
import {accountPublishFlow,publicationIssues,restorePublication,samePublication} from './publish-flow.ts';
import {PublishFlowDispatcher} from '../main/publish-flow-dispatch.ts';
import type {Account,AppData,PublishDraft,PublishTask} from './types';

const accounts:Account[]=['douyin','kuaishou','xiaohongshu','weixin','baijiahao'].map(p=>({id:p,platform:p as Account['platform'],name:p,createdAt:'',loginStatus:'logged_in'}));
const draft:PublishDraft={id:'video',type:'video',title:'草莓灰霉病',description:'',topics:[],mediaPaths:['F:\\Videos\\example.mp4'],accountIds:accounts.map(a=>a.id),createdAt:'2026-11-19T07:00:00Z'};
const task=(platform:Account['platform'],status:PublishTask['status'],extra:Partial<PublishTask>={}):PublishTask=>({id:platform,draftId:draft.id,platform,accountId:platform,title:draft.title,status,message:'fixture',createdAt:draft.createdAt,updatedAt:draft.createdAt,...extra});
const data=(tasks:PublishTask[]):AppData=>({accounts,drafts:[draft],tasks,accountSelections:{video:draft.accountIds}});

test('mixed real-world batch exposes all states and only Weixin is ready',()=>{
 const d=data([task('douyin','awaiting_review'),task('kuaishou','success'),task('xiaohongshu','success')]);
 const flows=accounts.map(a=>accountPublishFlow(d,draft,a));
 assert.deepEqual(flows.map(f=>f.state),['editing','submitted','submitted','ready','needs_input']);
 assert.deepEqual(flows.filter(f=>f.action).map(f=>f.accountId),['weixin']);
 assert.equal(flows[4].issues.length,2);
 assert.match(flows[4].issues.join(),/当前5字/);assert.match(flows[4].issues.join(),/创作声明/);
});
test('correcting Baijiahao only unlocks it and does not alter other account statuses',()=>{
 const fixed={...draft,platformOptions:{baijiahao:{title:'草莓灰霉病识别与防治方法',baijiahaoDeclaration:'none' as const}}};
 const d=data([task('douyin','awaiting_review'),task('kuaishou','success')]);
 assert.equal(accountPublishFlow(d,fixed,accounts[4]).action,'create');
 assert.equal(accountPublishFlow(d,fixed,accounts[1]).state,'submitted');
 assert.equal(accountPublishFlow(d,fixed,accounts[0]).state,'editing');
});
test('changed title, cover and path separator never bypass successful video protection',()=>{
 const changed={...draft,title:'完全改名',coverPath:'F:/new.jpg',mediaPaths:['f:/videos/./example.mp4'],platformOptions:{kuaishou:{title:'平台改名'}}};
 assert.equal(samePublication(draft,changed),true);
 assert.equal(accountPublishFlow(data([task('kuaishou','success')]),changed,accounts[1]).state,'submitted');
 assert.equal(samePublication(draft,{...changed,mediaPaths:['f:/videos/other.mp4']}),false);
});
test('approved reviews are actionable despite another pending review or invalid form fields',()=>{
 const d=data([task('douyin','awaiting_review'),task('weixin','review_ready')]);
 assert.equal(accountPublishFlow(d,{...draft,title:'',publishAt:'invalid'},accounts[3]).action,'resume');
 assert.equal(accountPublishFlow(d,draft,accounts[0]).action,undefined);
});
test('a busy account for another video blocks only that account',()=>{
 const d=data([task('douyin','uploading')]);
 const other={...draft,mediaPaths:['F:/new.mp4']};
 assert.equal(accountPublishFlow(d,other,accounts[0]).state,'blocked');
 assert.equal(accountPublishFlow(d,other,accounts[3]).action,'create');
});
test('uncertain submissions and ordinary failures are not automatically retried',()=>{
 for(const status of ['schedule_unconfirmed','submission_unconfirmed','failed','manual_required'] as const){
   assert.equal(accountPublishFlow(data([task('kuaishou',status)]),draft,accounts[1]).action,undefined);
 }
});
test('a later failed record cannot hide an earlier successful submission',()=>{
 const d=data([task('kuaishou','failed',{id:'newer',createdAt:'2099'}),task('kuaishou','success')]);
 assert.equal(accountPublishFlow(d,draft,accounts[1]).state,'submitted');
});
test('cancelled editing can be prepared again while expired editing requires explicit recovery',()=>{
 assert.equal(accountPublishFlow(data([task('douyin','failed',{message:'已取消高级编辑，未提交视频。'})]),draft,accounts[0]).action,'create');
 assert.equal(accountPublishFlow(data([task('douyin','review_expired')]),draft,accounts[0]).action,'reprepare');
});
test('missing timing or login issues cannot fall through to immediate publishing',()=>{
 assert.match(publicationIssues({...draft,publishAt:'请选择统一发布时间'},accounts[3]).join(),/定时发布时间/);
 assert.match(publicationIssues(draft,{...accounts[3],loginStatus:'logged_out'}).join(),/登录/);
});
test('restore merges platform snapshots only for this media, including explicit false',()=>{
 const d=data([]);d.drafts=[{...draft,id:'a',platformOptions:{douyin:{advancedFeatures:['cover']}}},{...draft,id:'b',createdAt:'2026-11-19T07:01:00Z',platformOptions:{xiaohongshu:{declareOriginal:false}}},{...draft,id:'other',mediaPaths:['F:/other.mp4'],platformOptions:{baijiahao:{baijiahaoDeclaration:'ai'}}}];
 const restored=restorePublication(d,draft);
 assert.deepEqual(restored.platformOptions?.douyin?.advancedFeatures,['cover']);
 assert.equal(restored.platformOptions?.xiaohongshu?.declareOriginal,false);
 assert.equal(restored.platformOptions?.baijiahao,undefined);
});
test('one account failing preparation does not stop other accounts from starting',async()=>{
 const dispatcher=new PublishFlowDispatcher(),seen:string[]=[];
 const outcomes=await dispatcher.dispatch(['douyin','weixin'],id=>accountPublishFlow(data([]),draft,accounts.find(a=>a.id===id)!),async flow=>{if(flow.accountId==='douyin')throw Error('test upload error');seen.push(flow.accountId)});
 assert.deepEqual(seen,['weixin']);assert.equal(outcomes[0].started,false);assert.equal(outcomes[1].started,true);
});
test('concurrent batch and account clicks cannot prepare the same account twice',async()=>{
 const dispatcher=new PublishFlowDispatcher();let release!:()=>void,calls=0;
 const wait=new Promise<void>(r=>{release=r});
 const plan=()=>accountPublishFlow(data([]),draft,accounts[3]);
 const first=dispatcher.dispatch(['weixin','weixin'],plan,async()=>{calls++;await wait});
 const second=await dispatcher.dispatch(['weixin'],plan,async()=>{calls++});
 assert.equal(second[0].started,false);release();await first;assert.equal(calls,1);
});
