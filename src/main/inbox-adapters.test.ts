import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inboxFromResponses, matchesInboxReply, validInboxUrl, isInboxReadResponse } from './inbox-adapters.ts';
test('空评论响应与接口异常有明确区别',()=>{
  assert.deepEqual(inboxFromResponses('douyin','comment',[{path:'/web/api/comment/read/aweme/v1/comment/list/',at:1,data:{status_code:0,comments:null,total:0,has_more:0}}]),{recognized:true,items:[]});
  assert.equal(inboxFromResponses('douyin','comment',[{path:'/web/api/comment/read/aweme/v1/comment/list/',at:1,data:{status_code:8,comments:null,total:0,has_more:0}}]).recognized,false);
  assert.throws(()=>inboxFromResponses('baijiahao','comment',[{path:'/pcui/comment/list',at:1,data:{errno:0,data:{reply_list:[{unknown:'changed'}]}}}]),/字段已变化/);
});
test('小红书保留重名个人会话，忽略群聊接口和混合列表中的群聊',()=>{
  const result=inboxFromResponses('xiaohongshu','private',[
    {path:'/api/im/web/v3/chats',at:1,data:{success:true,data:{chats:[{chat_user_id:'1',group_id:'0',info:{nickname:'同名'},last_msg_content:'你好',last_msg_time:1700000000},{chat_user_id:'2',info:{nickname:'同名'},last_msg_content:'请问'},{chat_user_id:'3',group_id:'real-group',last_msg_content:'群聊'}]}}},
    {path:'/api/im/web/chats/group',at:2,data:{success:true,data:{chats:[{group_id:'1',info:{group_name:'同名'},last_msg_content:'群聊'}]}}},
  ]);
  assert.deepEqual(result.items.map(i=>i.remoteId),['user:1','user:2']);
  assert.equal(isInboxReadResponse('/api/im/web/chats/group'),false);
  assert.equal(inboxFromResponses('xiaohongshu','private',[{path:'/api/im/web/v3/chats',at:1,data:{success:true,data:{chats:[{group_id:'only-group',last_msg_content:'群聊'}]}}}]).recognized,true);
  assert.equal(result.items[0].timestamp,1700000000000);
});
test('百家号只保留单聊，零群组标记不误删个人消息',()=>{
  const result=inboxFromResponses('baijiahao','private',[{path:'/fetch_sessions_client',at:1,data:{error_code:0,sessions:[{contacter_uk:'person',contacter_group_id:'0',contacter_nick_name:'群友',last_content:'个人咨询'},{contacter_uk:'group',contacter_group_id:'99',last_content:'群内消息'}]}}]);
  assert.equal(result.recognized,true);assert.deepEqual(result.items.map(i=>i.remoteId),['person']);assert.equal(result.items[0].conversationType,'direct');
});
test('评论路由保留快手加密作品 ID 和长评论 ID',()=>{
  const result=inboxFromResponses('kuaishou','comment',[{path:'/rest/cp/creator/comment/commentList',query:{photoId:'encrypted-id'},at:1,data:{result:1,data:{list:[{commentId:'1234567890123456789',photoId:'987654321',authorName:'作者',content:'问题'}]}}}]);
  assert.equal(result.items[0].remoteId,'1234567890123456789');
  assert.equal(result.items[0].postId,'encrypted-id');
  assert.ok(result.items[0].sourceUrl.endsWith('?photoId=encrypted-id'));
});
test('发送确认必须匹配写请求、回复原文和目标 ID',()=>{
  const route='/api/sns/web/v1/comment/post',body=JSON.stringify({target_comment_id:'target',content:'您好'});
  assert.equal(matchesInboxReply(route,'POST',body,'您好',['target']),true);
  assert.equal(matchesInboxReply(route,'GET',body,'您好',['target']),false);
  assert.equal(matchesInboxReply(route,'POST',body,'不同内容',['target']),false);
  assert.equal(matchesInboxReply(route,'POST',body,'您好',['other']),false);
  assert.equal(matchesInboxReply('/api/comment/read/list/post','POST',body,'您好',['target']),false);
  assert.equal(matchesInboxReply('/comment/create_comment','POST',body,'您好',['target']),true);
  assert.equal(matchesInboxReply('/comment/get_create_info','POST',body,'您好',['target']),false);
  assert.equal(matchesInboxReply('/rest/4.0/im/send_msg','POST',new URLSearchParams({to_user:'target',content:JSON.stringify({text:'您好'})}).toString(),'您好',['target']),true);
});
test('平台窗口只接受本平台 HTTPS 入口',()=>{
  assert.equal(validInboxUrl('douyin','https://creator.douyin.com/creator-micro/data/following/chat'),true);
  for(const url of ['http://creator.douyin.com','https://creator.douyin.com.evil.test','https://www.xiaohongshu.com/chat','file:///F:/test.html'])assert.equal(validInboxUrl('douyin',url),false);
});

test('抖音旧接口评论字段保真，作者评论不提醒，回复保留根评论标识',()=>{
 const result=inboxFromResponses('douyin','comment',[{path:'/aweme/v1/creator/comment/reply/list',query:{item_id:'encrypted-work',comment_id:'root'},at:1,data:{status_code:0,comment_info_list:[{comment_id:'encrypted-comment',text:'咨询',create_time:'1795137901',is_author:false,user_info:{screen_name:'秀',user_id:'encrypted-user'}},{comment_id:'self',text:'作者说明',is_author:true,user_info:{screen_name:'本人'}}]}}]);
 assert.equal(result.recognized,true);assert.equal(result.items[0].author,'秀');assert.equal(result.items[0].threadId,'root');assert.equal(result.items[0].remoteId,'encrypted-comment');assert.equal(result.items[0].timestamp,1795137901000);assert.ok(result.items[0].sourceUrl.includes('item_id=encrypted-work'));assert.equal(result.items[1].direction,'outgoing');
});
