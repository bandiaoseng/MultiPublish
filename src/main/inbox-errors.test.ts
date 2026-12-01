import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inboxFailure, recordInboxFailure } from './inbox-errors.ts';
import { mergeInbox, newInbox } from './inbox-core.ts';
const account={id:'kw',name:'测试账号',platform:'kuaishou' as const,createdAt:'',loginStatus:'logged_in' as const};
const candidate={remoteId:'comment',threadId:'comment',authorId:'peer',author:'用户',text:'问题',context:'视频',sourceUrl:'https://cp.kuaishou.com/article/comment'};
const rejected=[{path:'/rest/cp/creator/comment/commentList',at:1,data:{result:119110,error_msg:'操作失败，请稍后再试'}}];
test('119110 保留实际错误，不把平台拒绝推断为退出登录',()=>{
  const failure=inboxFailure('kuaishou','comment',new Error('操作失败，请稍后再试'),rejected);
  assert.equal(failure.login,false);assert.equal(failure.slowRetry,true);assert.match(failure.detail,/119110/);
  assert.equal(inboxFailure('kuaishou','comment',new Error('LOGIN_REQUIRED'),rejected).login,true);
});
test('失败后的部分读取不推进上次成功时间，评论与回复草稿保留',()=>{
  const data=newInbox();mergeInbox(data,account,'comment',[candidate],1000);data.entries[0].replyDraft='保留草稿';
  mergeInbox(data,account,'comment',[],2000,false);recordInboxFailure(data,account,'comment',inboxFailure('kuaishou','comment','失败',rejected),2000);
  assert.equal(data.channels[0].lastSuccess,1000);assert.equal(data.entries[0].replyDraft,'保留草稿');assert.equal(data.channels[0].status,'error');
  const fresh=newInbox();mergeInbox(fresh,account,'comment',[],1,false);assert.equal(fresh.channels[0].initialized,undefined);assert.equal(fresh.channels[0].lastSuccess,undefined);
});
test('持续失败逐步延长重试间隔，成功后恢复正常检查',()=>{
  const data=newInbox(),failure=inboxFailure('kuaishou','comment','失败',rejected);
  assert.equal(recordInboxFailure(data,account,'comment',failure,1000),301000);
  assert.equal(recordInboxFailure(data,account,'comment',failure,2000),602000);
  for(let n=0;n<8;n++)recordInboxFailure(data,account,'comment',failure,3000);
  assert.equal(data.channels[0].retryAt,1803000);
  mergeInbox(data,account,'comment',[candidate],4000);assert.equal(data.channels[0].status,'ready');assert.equal(data.channels[0].retryAt,undefined);assert.equal(data.channels[0].failureCount,undefined);
});
