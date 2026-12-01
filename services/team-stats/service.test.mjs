import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {openGrants} from './grants.mjs';
import {kuaishouProvider,videoScope,GrantError,ExpiredAccess} from './kuaishou.mjs';
import {teamService} from './service.mjs';

const body=(extra={})=>({result:1,open_id:'test-subject',access_token:'fixture-access',refresh_token:'fixture-refresh',scopes:[videoScope],expires_in:120,refresh_token_expires_in:86400,...extra});
const fake=(fn)=>async (url,opts)=>{
  const u=new URL(url);
  assert.equal(u.origin,'https://open.kuaishou.com');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');
  return Response.json(await fn(u));
};
test('official OAuth and works endpoints request only the expected data and project away video URLs',async()=>{
  const calls=[];
  const p=kuaishouProvider('app','secret',fake(u=>{
    calls.push(u.pathname);
    if(u.pathname.includes('token'))return body();
    const video={photo_id:'kk',caption:'work',create_time:1600000000000,like_count:0,view_count:3,cover:'private-cover',play_url:'private-video'};
    return {result:1,video_list:[video,{...video,create_time:1500000000000,photo_id:'old',pending:true}]};
  }));
  const g=await p.exchange('once'),updated=await p.refresh(g),page=await p.page(updated,'');
  assert.deepEqual(calls,['/oauth2/access_token','/oauth2/refresh_token','/openapi/photo/list']);
  assert.equal(page.next,'old');assert.deepEqual(page.rows[0].counts,{plays:3,likes:0,comments:null});
  assert.equal(page.rows.length,1);assert.doesNotMatch(JSON.stringify(page),/private-video|private-cover/);
});
test('additional, absent, changed-account and revoked grants stop reads',async()=>{
  for(const scopes of [[],['user_info'],[videoScope,'user_video_publish'],null]){
    const p=kuaishouProvider('a','b',fake(()=>body({scopes})));
    await assert.rejects(p.exchange('code'),GrantError);
  }
  const p=kuaishouProvider('a','b',fake(()=>body({open_id:'other'})));
  await assert.rejects(p.refresh({subject:'test-subject',refresh:'t'}),GrantError);
  for (const [result,kind] of [[100200109,GrantError],[100200108,ExpiredAccess]]) {
    const expired=kuaishouProvider('a','b',fake(()=>({result})));
    await assert.rejects(expired.page({access:'t'},''),kind);
  }
});
async function fixture(t,provider,clock=Date.now){
  const grants=openGrants(':memory:',randomBytes(32)),key=randomBytes(32).toString('base64url');
  const s=teamService({publicOrigin:'https://team.example.test',adminKey:key,appId:'fixture-app',provider,grants,now:clock});
  s.listen(0,'127.0.0.1');await once(s,'listening');
  t.after(async()=>{await new Promise(done=>s.close(done));grants.close()});
  const base='http://127.0.0.1:'+s.address().port;
  const api=(route,method='GET')=>fetch(base+'/team/api/'+route,{method,headers:{Authorization:'Bearer '+key}});
  const cb=(state,code='fixture-code')=>fetch(base+'/team/oauth/kuaishou/callback?'+new URLSearchParams({state,code}));
  const invite=async id=>{
    const data=await (await api('sources/'+id+'/invite','POST')).json();
    const mobile=new URL(data.mobile),qr=new URL(data.qr);
    assert.equal(mobile.pathname,'/oauth2/authorize');assert.equal(qr.pathname,'/oauth2/connect');assert.equal(mobile.searchParams.get('scope'),videoScope);
    assert.equal(mobile.searchParams.get('redirect_uri'),'https://team.example.test/team/oauth/kuaishou/callback');
    assert.equal(qr.searchParams.get('state'),mobile.searchParams.get('state'));
    return mobile.searchParams.get('state');
  };
  return {api,cb,base,invite,grants};
}
const grant=()=>({subject:'fixture-person',refresh:'fixture-refresh',access:'fixture-access',accessUntil:Date.now()+3600000,refreshUntil:Date.now()+86400000});
test('phone invitation, closed admin API, one-time callback, per-account matching and disconnection',async t=>{
  let exchanges=0;
  const f=await fixture(t,{exchange:async()=>{exchanges++;return grant()},page:async()=>({rows:[],next:null})});
  const id=randomUUID(),route='sources/'+id;
  assert.equal((await fetch(f.base+'/team/api/status')).status,401);
  assert.equal((await f.cb('wrong')).status,400);
  const state=await f.invite(id);
  assert.equal((await f.cb(state)).status,200);assert.equal((await f.cb(state)).status,400);assert.equal(exchanges,1);
  assert.deepEqual(await(await f.api(route+'/status')).json(),{active:true,note:''});
  assert.deepEqual(await(await f.api(route+'/works')).json(),{rows:[],next:null});
  const duplicate=randomUUID();assert.equal((await f.cb(await f.invite(duplicate))).status,400);
  assert.deepEqual(await(await f.api(route,'DELETE')).json(),{removed:true});assert.equal(f.grants.read(id),undefined);
  assert.equal((await f.api(route+'/works')).status,412);
});
test('expired or replaced invitations cannot activate a connection',async t=>{
  let now=Date.now(),exchanges=0;
  const f=await fixture(t,{exchange:async()=>{exchanges++;return grant()}},()=>now);
  const id=randomUUID(),first=await f.invite(id),second=await f.invite(id);
  assert.equal((await f.cb(first)).status,400);now+=600001;assert.equal((await f.cb(second)).status,400);
  assert.equal(exchanges,0);assert.equal(f.grants.status(id).active,false);
});
test('disconnecting a source during authorization cannot restore its grant',async t=>{
  let signal,finish;
  const entered=new Promise(r=>signal=r), delayed=new Promise(r=>finish=r);
  const f=await fixture(t,{exchange:async()=>{signal();await delayed;return grant()}});
  const id=randomUUID(),reply=f.cb(await f.invite(id));await entered;
  await f.api('sources/'+id,'DELETE');finish();assert.equal((await reply).status,410);assert.equal(f.grants.read(id),undefined);
});
test('an in-flight refresh cannot replace a newer phone authorization',async t=>{
  let entered,finish,exchanges=0;
  const mark=new Promise(r=>entered=r),delay=new Promise(r=>finish=r);
  const f=await fixture(t,{
    exchange:async()=>++exchanges===1?{...grant(),accessUntil:Date.now()-1}:{...grant(),access:'new-consent'},
    refresh:async()=>{entered();await delay;return {...grant(),access:'old-refresh'}},
    page:async()=>({rows:[],next:null})
  });
  const id=randomUUID();
  assert.equal((await f.cb(await f.invite(id))).status,200);
  const second=await f.invite(id),pending=f.api('sources/'+id+'/works');await mark;
  assert.equal((await f.cb(second)).status,200);finish();
  assert.equal((await pending).status,503);assert.equal(f.grants.read(id).access,'new-consent');
});
test('refresh rotates credentials, handles revoked consent and does not return tokens in API errors',async t=>{
  let invalid=false,renewals=0;
  const f=await fixture(t,{exchange:async()=>({...grant(),accessUntil:Date.now()-1}),
    refresh:async()=>{renewals++;return {...grant(),access:'rotated'}},
    page:async g=>{assert.equal(g.access,'rotated');if(invalid)throw new GrantError('fixture-refresh');return {rows:[],next:null}}});
  const id=randomUUID();await f.cb(await f.invite(id));
  assert.equal((await f.api('sources/'+id+'/works')).status,200);assert.equal(renewals,1);
  invalid=true;const res=await f.api('sources/'+id+'/works');assert.equal(res.status,412);assert.doesNotMatch(await res.text(),/fixture-refresh|rotated/);
  assert.equal(f.grants.status(id).active,false);
});
