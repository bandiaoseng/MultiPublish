import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beginReply, finishReply, mergeInbox, newInbox, recoverReplies, parseInbox, removeGroupMessages } from './inbox-core.ts';
const account = { id: 'one', platform: 'douyin' as const, name: 'test', createdAt: '', loginStatus: 'logged_in' as const };
const candidate = { remoteId: '1234567890123456789', threadId: 't', authorId: 'u', author: '用户', text: '你好', context: '视频', sourceUrl: 'https://creator.douyin.com/', direction: 'incoming' as const };
test('首次导入不通知，重复同步不重复提醒，账号隔离', () => {
  const data = newInbox();
  assert.deepEqual(mergeInbox(data, account, 'comment', [candidate], 1), []);
  assert.deepEqual(mergeInbox(data, account, 'comment', [candidate], 2), []);
  assert.equal(data.entries.length, 1);
  mergeInbox(data, { ...account, id: 'two' }, 'comment', [candidate], 3);
  assert.equal(data.entries.length, 2);
  assert.notEqual(data.entries[0].id, data.entries[1].id);
  assert.equal(mergeInbox(data, account, 'comment', [{ ...candidate, remoteId: 'new' }], 4).length, 1);
  assert.equal(data.entries[2].unread, true);
});
test('私信新内容重新变为未读，自己发送的更新不弹提醒，相对时间不重复提示', () => {
  const data = newInbox(); mergeInbox(data, account, 'private', [candidate], 1);
  assert.equal(mergeInbox(data, account, 'private', [{ ...candidate, timeLabel: '2分钟前' }], 2).length, 0);
  assert.equal(mergeInbox(data, account, 'private', [{ ...candidate, text: '新问题' }], 3).length, 1);
  data.entries[0].unread = false;
  assert.equal(mergeInbox(data, account, 'private', [{ ...candidate, text: '我的回答', direction: 'outgoing' }], 4).length, 0);
  assert.equal(data.entries[0].unread, false);
});
test('局部或空同步不会抹掉历史和回复草稿', () => {
  const data = newInbox(); mergeInbox(data, account, 'comment', [candidate], 1);
  data.entries[0].replyDraft = '稍后回复';
  mergeInbox(data, account, 'comment', [], 2);
  assert.equal(data.entries[0].replyDraft, '稍后回复');
});
test('回复并发、结果不确定和崩溃恢复防止重复发送', () => {
  const data = newInbox(); mergeInbox(data, account, 'comment', [candidate]);
  const id = data.entries[0].id;
  beginReply(data, id, '收到'); assert.throws(() => beginReply(data, id, '重复'), /正在发送/);
  recoverReplies(data); assert.equal(data.entries[0].replyStatus, 'uncertain');
  assert.throws(() => beginReply(data, id, '重复'), /待核对/);
  finishReply(data, id, '收到', 'sent');
  assert.equal(data.entries[0].replies.length, 1); assert.equal(data.entries[0].unread, false);
});
test('设置解析限制轮询频率，损坏记录不静默接受', () => {
  const data = newInbox(); data.settings.intervalSeconds = 1;
  assert.equal(parseInbox(data).settings.intervalSeconds, 60);
  assert.throws(() => parseInbox({ schema: 1 }), /无效/);
});
test('未提供方向的私信更新会提醒，近期本机回复回显不重复提醒', () => {
  const data=newInbox();mergeInbox(data,account,'private',[{...candidate,direction:'unknown'}],1000);
  assert.equal(mergeInbox(data,account,'private',[{...candidate,text:'新咨询',direction:'unknown'}],2000).length,1);
  const entry=data.entries[0];finishReply(data,entry.id,'明天回复您','sent',3000);
  assert.equal(mergeInbox(data,account,'private',[{...candidate,text:'明天回复您',direction:'unknown',timestamp:3100}],4000).length,0);
  assert.equal(entry.unread,false);
  finishReply(data,entry.id,'第二条','uncertain',5000);
  mergeInbox(data,account,'private',[{...candidate,text:'对方又有问题',direction:'incoming',timestamp:6000}],6000);
  assert.equal(entry.replyStatus,'uncertain');
  assert.throws(()=>beginReply(data,entry.id,'重复第二条'),/待核对/);
});
test('私信历史稍后加载不当成新消息提醒，离线期间的新私信正常提醒',()=>{
  const data=newInbox();mergeInbox(data,account,'private',[],100000);
  const old={...candidate,timestamp:10000};
  assert.equal(mergeInbox(data,account,'private',[old],101000).length,0);
  assert.equal(data.entries[0].unread,false);
  assert.equal(mergeInbox(data,account,'private',[{...old,remoteId:'fresh',timestamp:120000}],130000).length,1);
  assert.equal(data.entries[1].unread,true);
});
test('作者自己发出或修改的评论不产生未读提醒',()=>{
  const data=newInbox();mergeInbox(data,account,'comment',[candidate],1);data.entries[0].unread=false;
  assert.equal(mergeInbox(data,account,'comment',[{...candidate,direction:'outgoing',text:'自己的补充'}],2).length,0);
  assert.equal(data.entries[0].unread,false);
});
test('历史群聊迁移只移除群私信，保留个人消息、评论和草稿',()=>{
  const data=newInbox();mergeInbox(data,account,'private',[{...candidate,author:'交流群咨询人',text:'群聊里看到的产品怎么用？'}],1);
  mergeInbox(data,account,'comment',[{...candidate,context:'群聊'}],2);
  data.entries[0].replyDraft='给个人的草稿';data.entries[0].replies=[{text:'已回答',at:1,status:'sent'}];
  const before=structuredClone(data.entries);
  data.entries.push({...before[0],id:'old-group',remoteId:'old-group',context:'群聊'},{...before[0],id:'prefixed-group',remoteId:'group:1',context:'私信'},{...before[0],id:'typed-group',remoteId:'typed-group',conversationType:'group'});
  removeGroupMessages(data);assert.deepEqual(data.entries,before);
  removeGroupMessages(data);assert.deepEqual(data.entries,before);
});
test('新群消息不入库不提醒，残留群消息无法发送回复',()=>{
  const data=newInbox();mergeInbox(data,account,'private',[],1);
  assert.deepEqual(mergeInbox(data,account,'private',[{...candidate,conversationType:'group',sourceUnread:true}],2),[]);
  assert.equal(data.entries.length,0);
  mergeInbox(data,account,'private',[candidate],3);data.entries[0].context='群聊';
  assert.throws(()=>beginReply(data,data.entries[0].id,'不应发送'),/群聊/);
});

test('漏抓两小时的首次发现评论补为未读并只提醒一次，已读不会被重复轮询重新点亮',()=>{
 const data=newInbox();mergeInbox(data,account,'comment',[],10000000);
 const old={...candidate,timestamp:1000};
 assert.equal(mergeInbox(data,account,'comment',[old],10001000).length,1);
 assert.equal(data.entries[0].unread,true);data.entries[0].unread=false;
 assert.deepEqual(mergeInbox(data,account,'comment',[old],10002000),[]);
 assert.equal(data.entries[0].unread,false);
});
test('补回作者自己的旧评论不提醒，部分同步不推进完整成功时间',()=>{
 const data=newInbox();mergeInbox(data,account,'comment',[],10000);
 assert.deepEqual(mergeInbox(data,account,'comment',[{...candidate,direction:'outgoing',timestamp:1}],20000,false),[]);
 assert.equal(data.entries[0].unread,false);assert.equal(data.channels[0].lastSuccess,10000);
});

test('发送进度只在处理中显示，结束或软件重启后保留正确草稿',()=>{
  for (const outcome of ['sent','uncertain','restart'] as const) {
    const data = newInbox();
    mergeInbox(data, account, 'comment', [candidate]);
    const item = data.entries[0];
    item.replyDetail = '上次未发送';
    beginReply(data, item.id, '仅测试草稿');
    assert.equal(item.replyDetail, '正在准备回复');
    if (outcome === 'restart') recoverReplies(data);
    else finishReply(data, item.id, '仅测试草稿', outcome);
    assert.equal(item.replyDetail, undefined);
    assert.equal(item.replyStatus, outcome === 'sent' ? 'sent' : 'uncertain');
    assert.equal(item.replyDraft, outcome === 'sent' ? '' : '仅测试草稿');
  }
});
