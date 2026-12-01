import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectInbox } from './inbox-collect.ts';

test('视频号读取历史之外的增量私信，并正确区分自己发出的消息',async()=>{
  const originalWindow=(globalThis as any).window,originalLocation=(globalThis as any).location,originalFetch=globalThis.fetch;
  const calls:Array<{path:string;body:any}>=[];
  try{
    (globalThis as any).window={};(globalThis as any).location={origin:'https://channels.weixin.qq.com',pathname:'/platform/private_msg'};
    globalThis.fetch=(async(input:any,init:any)=>{
      const route=new URL(input).pathname,body=JSON.parse(init.body);calls.push({path:route,body});
      let data:any;
      if(route.endsWith('/get-history-msg'))data={msg:[],cookie:'history-end',isContinue:false};
      else if(route.endsWith('/get-new-msg'))data={msg:[{sessionId:'peer-thread',seq:'12345678901234567890',ts:1700000000,textMsg:{content:'新咨询'},fromUsername:'peer',toUsername:'self'},{sessionId:'own-thread',seq:'12345678901234567891',ts:1700000010,textMsg:{content:'我的回答'},fromUsername:'self',toUsername:'peer2'},{sessionId:'group-thread',seq:'12345678901234567892',ts:1700000020,textMsg:{content:'群消息'}}],cookie:'new-end',isContinue:false};
      else if(route.endsWith('/get-finder-username'))data={finderUsername:'self'};
      else if(route.endsWith('/get-session-info'))data={sessionInfo:[{sessionId:'peer-thread',username:'peer',nickname:'用户一'},{sessionId:'own-thread',username:'peer2',nickname:'用户二'},{sessionId:'group-thread',groupId:'group-id',nickname:'群聊'}]};
      else throw new Error('Unexpected route '+route);
      return new Response(JSON.stringify({errCode:0,data}),{status:200});
    }) as typeof fetch;
    const result=await collectInbox('weixin','private');
    assert.equal(result.recognized,true);assert.equal(result.items.length,2);
    assert.equal(result.items.find(e=>e.remoteId==='peer-thread')?.direction,'incoming');
    assert.equal(result.items.find(e=>e.remoteId==='own-thread')?.direction,'outgoing');
    assert.ok(result.items.every(e=>e.conversationType==='direct'));
    assert.equal(calls.find(c=>c.path.endsWith('/get-new-msg'))?.body.cookie,'history-end');
    assert.ok(calls.every(c=>!/send|publish|reply/.test(c.path)));
  }finally{(globalThis as any).window=originalWindow;(globalThis as any).location=originalLocation;globalThis.fetch=originalFetch;}
});

test('视频号评论包含楼中楼和后续回复页，作者自己的评论标记为发出方向',async()=>{
  const before={window:(globalThis as any).window,location:(globalThis as any).location,fetch:globalThis.fetch};const requested:any[]=[];
  try{
    (globalThis as any).window={};(globalThis as any).location={origin:'https://channels.weixin.qq.com',pathname:'/platform/interaction/comment'};
    globalThis.fetch=(async(input:any,init:any)=>{
      const route=new URL(input).pathname,body=JSON.parse(init.body);requested.push({route,body});let data:any;
      if(route.endsWith('/get-finder-username'))data={finderUsername:'self'};
      else if(route.endsWith('/post_list'))data={list:[{exportId:'work-id',desc:{description:'作品标题'}}]};
      else if(route.endsWith('/comment_list')&&!body.rootCommentId)data={comment:[{commentId:'root',username:'self',commentNickname:'作者',commentContent:'置顶说明',commentCreatetime:1700000000,downContinueFlag:1,lastBuff:'more-replies',levelTwoComment:[{commentId:'child',username:'peer',commentNickname:'用户',commentContent:'问题',commentCreatetime:1700000001}]}],downContinueFlag:0,lastBuff:''};
      else if(route.endsWith('/comment_list')&&body.rootCommentId==='root')data={comment:[{commentId:'next-child',username:'peer2',commentNickname:'另一位用户',commentContent:'另一个问题',commentCreatetime:1700000002}],downContinueFlag:0,lastBuff:''};
      else throw new Error('Unexpected read');return new Response(JSON.stringify({errCode:0,data}));
    }) as typeof fetch;
    const result=await collectInbox('weixin','comment');assert.equal(result.items.length,3);
    assert.equal(result.items.find(e=>e.remoteId==='root')?.direction,'outgoing');
    for(const id of ['child','next-child'])assert.equal(result.items.find(e=>e.remoteId===id)?.threadId,'root');
    assert.ok(requested.some(r=>r.body.rootCommentId==='root'&&r.body.lastBuff==='more-replies'));
  }finally{(globalThis as any).window=before.window;(globalThis as any).location=before.location;globalThis.fetch=before.fetch;}
});
