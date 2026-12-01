import test from 'node:test';
import assert from 'node:assert/strict';
import {requestHasSchedule,isNativePublishRequest,scheduleResponseAccepted,submitNativeSchedule,type NativeScheduleIO} from './native-schedule.ts';
const at='2026-11-20T02:30:00.000Z';
function fixture(options:Partial<NativeScheduleIO>={}){
  let time=Date.parse('2026-11-18T00:00:00Z');const calls={submit:0,armed:0,disposed:0};
  const io:NativeScheduleIO={prepare:async()=>true,verify:async()=>true,arm:async()=>{calls.armed++},submitOnce:async()=>{calls.submit++;return true},receipt:async()=>({forwarded:true,accepted:true}),sleep:async ms=>{time+=ms},now:()=>time,dispose:async()=>{calls.disposed++},...options};
  return{io,calls};
}
test('native scheduling requires exact timing field, not a caption or arbitrary epoch',()=>{
  assert.equal(requestHasSchedule(JSON.stringify({publish_time:Date.parse(at)/1000}),at),true);
  assert.equal(requestHasSchedule(new URLSearchParams({data:JSON.stringify({schedule_time:Date.parse(at)})}).toString(),at),true);
  assert.equal(requestHasSchedule(JSON.stringify({description:'2026-11-20 10:30',id:Date.parse(at)/1000}),at),false);
  assert.equal(requestHasSchedule(JSON.stringify({publish_time:0}),at),false);
  assert.equal(requestHasSchedule(JSON.stringify({publish_time:Date.parse(at)/1000+60}),at),false);
});
test('only actual platform publisher endpoints and business success count',()=>{
  assert.equal(isNativePublishRequest('douyin','https://creator.douyin.com/web/api/media/aweme/create_v2/'),true);
  assert.equal(isNativePublishRequest('douyin','http://creator.douyin.com/web/api/media/aweme/create_v2/'),false);
  assert.equal(isNativePublishRequest('kuaishou','https://cp.kuaishou.com/rest/cp/works/v3/video/pc/submit'),true);
  assert.equal(isNativePublishRequest('kuaishou','https://cp.kuaishou.com/rest/cp/works/v3/video/pc/publishInfo/snapshot/save'),false);
  assert.equal(isNativePublishRequest('baijiahao','https://baijiahao.baidu.com/pcui/article/timerpublish'),true);
  assert.equal(isNativePublishRequest('xiaohongshu','https://edith.xiaohongshu.com/web_api/sns/v2/note'),true);
  assert.equal(isNativePublishRequest('xiaohongshu','https://other.test/web_api/sns/v2/note'),false);
  assert.equal(isNativePublishRequest('douyin','https://creator.douyin.com/aweme/v1/cover/gen/post/'),false);
  assert.equal(scheduleResponseAccepted('douyin',200,{status_code:0}),true);
  assert.equal(scheduleResponseAccepted('douyin',200,{status_code:1}),false);
  assert.equal(scheduleResponseAccepted('xiaohongshu',500,{success:true,code:0}),false);
});
test('successful native schedule submits exactly once and returns distinct scheduled status',async()=>{
  const {io,calls}=fixture();const r=await submitNativeSchedule(io,at);assert.equal(r.status,'scheduled');assert.equal(calls.submit,1);assert.equal(calls.disposed,1);
});
test('missing or changed timing blocks submission, never falls back to immediate',async()=>{
  for(const opts of [{prepare:async()=>false},{verify:async()=>false}]){
    const {io,calls}=fixture({...opts,receipt:async()=>({forwarded:false,accepted:false})});assert.equal((await submitNativeSchedule(io,at)).status,'manual_required');assert.equal(calls.submit,0);
  }
});
test('ambiguous forwarded submission is locked for reconciliation, never retried',async()=>{
  const {io,calls}=fixture({receipt:async()=>({forwarded:true,accepted:false})});assert.equal((await submitNativeSchedule(io,at)).status,'schedule_unconfirmed');assert.equal(calls.submit,1);
});
test('request guard rejection means not submitted; response without request is not success',async()=>{
  const f=fixture({receipt:async()=>({forwarded:false,accepted:false,blocked:true})});assert.equal((await submitNativeSchedule(f.io,at)).status,'manual_required');
  const g=fixture({receipt:async()=>({forwarded:false,accepted:true})});assert.equal((await submitNativeSchedule(g.io,at)).status,'manual_required');
});
