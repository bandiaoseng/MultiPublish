import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collectInbox} from './inbox-collect.ts';

const oldWork={item_id:'encrypted-work',item_id_plain:'1234567800000000001',title:'示例作品标题',comment_count:1};
const oldComment={comment_id:'encrypted-comment',text:'这是测试评论',create_time:'1700000001',user_info:{screen_name:'示例用户',user_id:'encrypted-user'},reply_count:'0',is_author:false};
async function fixture(run:(calls:URL[])=>Promise<void>,response:(u:URL)=>any){
  const before={window:(globalThis as any).window,location:(globalThis as any).location,fetch:globalThis.fetch};const calls:URL[]=[];
  try{(globalThis as any).window={};(globalThis as any).location={origin:'https://creator.douyin.com',pathname:'/creator-micro/interactive/comment'};
    globalThis.fetch=(async(input:any,init:any)=>{const u=new URL(input);calls.push(u);assert.equal(init.method,'GET');assert.ok(/\/list(?:\/select\/|\/reply\/|\/|$)/.test(u.pathname));return new Response(JSON.stringify(await response(u)))}) as typeof fetch;
    await run(calls);
  }finally{Object.assign(globalThis,{window:before.window,location:before.location,fetch:before.fetch});}
}
const works=(list:any[])=>({status_code:0,item_info_list:list,has_more:false});
const empty={status_code:0,comments:null,total:0,has_more:0};
const legacy=(list:any[])=>({status_code:0,comment_info_list:list,total_count:list.length,has_more:false});

test('旧视频新版假空时读取旧接口，保留原文昵称时间及准确目标，后续轮询记住可用接口',async()=>{
 await fixture(async calls=>{const first=await collectInbox('douyin','comment');assert.equal(first.error,'');assert.equal(first.items.length,1);const c=first.items[0];assert.equal(c.author,'示例用户');assert.equal(c.timestamp,1700000001000);assert.equal(c.postId,oldWork.item_id_plain);assert.equal(c.remoteId,'encrypted-comment');assert.equal(c.direction,'incoming');assert.ok(c.sourceUrl.includes('item_id=encrypted-work'));
 const count=calls.length;const next=await collectInbox('douyin','comment',[c.remoteId],first.collectionState);assert.equal(next.items.length,1);assert.equal(calls.slice(count).filter(u=>u.pathname.includes('/list/select/')).length,0);
 },u=>u.pathname.endsWith('/creator/item/list')?works([oldWork]):u.pathname.includes('/list/select/')?empty:legacy([oldComment]));
});
test('两种接口均空会报告不一致，其他作品继续同步',async()=>{
 await fixture(async()=>{const result=await collectInbox('douyin','comment');assert.match(result.error,/两种读取方式均返回空/);assert.equal(result.items.length,1);assert.equal(result.items[0].postId,'new');},u=>{
 if(u.pathname.endsWith('/creator/item/list'))return works([oldWork,{...oldWork,item_id:'new',item_id_plain:'new'}]);
 if(u.searchParams.get('aweme_id')==='new')return {status_code:0,comments:[{cid:'new-comment',text:'新评论',user:{nickname:'新用户'}}],has_more:0};
 return u.pathname.includes('/select/')?empty:legacy([]);
 });
});
test('旧评论和回复完整分页，作者自己的评论不标作客户新消息',async()=>{
 await fixture(async calls=>{const r=await collectInbox('douyin','comment',['root']);assert.equal(r.error,'');assert.equal(r.items.length,4);assert.equal(r.items.find(c=>c.remoteId==='root')?.direction,'outgoing');assert.equal(r.items.find(c=>c.remoteId==='child2')?.threadId,'root');assert.ok(calls.some(u=>u.pathname.endsWith('/reply/list')&&u.searchParams.get('cursor')==='1'));},u=>{
 if(u.pathname.endsWith('/creator/item/list'))return works([oldWork]);
 if(u.pathname.includes('/select/'))return empty;
 if(u.pathname.endsWith('/reply/list'))return {...legacy([{...oldComment,comment_id:u.searchParams.get('cursor')==='1'?'child2':'child'}]),has_more:u.searchParams.get('cursor')!=='1',cursor:'1'};
 if(u.searchParams.get('cursor')==='1')return legacy([{...oldComment,comment_id:'second-root'}]);
 return {...legacy([{...oldComment,comment_id:'root',is_author:true,reply_count:2}]),has_more:true,cursor:'1'};
 });
});
test('未知字段或两种接口都失败不能误认为空评论成功',async()=>{
 await fixture(async()=>{const r=await collectInbox('douyin','comment');assert.equal(r.items.length,0);assert.match(r.error,/未读完整/);},u=>u.pathname.endsWith('/creator/item/list')?works([oldWork]):{status_code:0,unexpected_rows:[]});
});
test('用时达到上限后下一轮从下一作品开始，防止旧视频持续饥饿',async()=>{
 const now=Date.now;let clock=100000;Date.now=()=>clock;
 try{await fixture(async calls=>{const r=await collectInbox('douyin','comment');assert.equal(r.limited,true);assert.equal(r.collectionState.nextWorkId,'next');clock=200000;const count=calls.length;await collectInbox('douyin','comment',[],r.collectionState);const request=calls.slice(count).find(u=>u.pathname.includes('/select/'));assert.equal(request?.searchParams.get('aweme_id'),'next');},u=>{
 if(u.pathname.endsWith('/creator/item/list'))return works([oldWork,{...oldWork,item_id:'next',item_id_plain:'next'}]);
 clock+=56000;return {status_code:0,comments:[{cid:u.searchParams.get('aweme_id'),text:'问题'}],has_more:0};
 });}finally{Date.now=now;}
});

test('某条旧评论的回复读取失败，仍继续读取同作品后续评论',async()=>{
 await fixture(async()=>{const r=await collectInbox('douyin','comment');assert.match(r.error,/评论回复/);assert.deepEqual(r.items.map(x=>x.remoteId),['with-reply','later-root']);},u=>{
 if(u.pathname.endsWith('/creator/item/list'))return works([oldWork]);
 if(u.pathname.includes('/select/'))return empty;
 if(u.pathname.endsWith('/reply/list'))return {status_code:1,status_msg:'服务器暂时错误'};
 return legacy([{...oldComment,comment_id:'with-reply',reply_count:1},{...oldComment,comment_id:'later-root'}]);
 });
});
