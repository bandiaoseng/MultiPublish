import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';
import {consentLinks,GrantError,ExpiredAccess} from './kuaishou.mjs';

const callbackPath='/team/oauth/kuaishou/callback';
const adminPath='/team/api';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest=text=>createHash('sha256').update(text).digest();
export function teamService({publicOrigin,adminKey,appId,provider,grants,now=Date.now}) {
  const base=new URL(publicOrigin);
  if (base.protocol!=='https:' || base.origin!==publicOrigin || adminKey.length<32) throw Error('需要 HTTPS 域名和独立管理配对密钥');
  const adminDigest=digest('Bearer '+adminKey);
  const invites=new Map(), activeReads=new Set(), revisions=new Map();
  function invalidate(id) {
    revisions.set(id,(revisions.get(id)||0)+1);
    for(const [key,v] of invites)if(v.id===id)invites.delete(key);
  }
  function sweep() {for(const [key,v] of invites)if(v.expires<=now())invites.delete(key);}
  function json(res,status,value) {res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));}
  function phone(res,status,text) {
    res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'});
    res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>团队作品数据授权</title><h2>团队作品数据</h2><p>'+text+'</p></html>');
  }
  async function callback(url,res) {
    const state=url.searchParams.get('state');
    const invite=invites.get(state);
    if(!invite || url.searchParams.getAll('state').length!==1) return phone(res,400,'此邀请已失效。请联系团队负责人重新生成。');
    invites.delete(state);
    const code=url.searchParams.get('code');
    if(!code || code.length>4096 || url.searchParams.getAll('code').length!==1 || url.searchParams.has('error')) return phone(res,400,'本次授权未完成。');
    try {
      const grant=await provider.exchange(code);
      if(revisions.get(invite.id)!==invite.rev || invite.expires<=now()) return phone(res,410,'邀请已过期或被撤回。');
      grants.save(invite.id,grant);
      invalidate(invite.id); // Discard overlapping reads/refreshes of the previous grant.
      return phone(res,200,'快手作品数据已授权。以后照常用手机发布即可。');
    } catch(error) {
      if(revisions.get(invite.id)===invite.rev && !grants.status(invite.id).active) grants.expire(invite.id,'授权未完成，请核对账号及作品数据权限');
      return phone(res,400,'授权未完成。请核对应用是否获批、账号是否已绑定以及手机端的作品数据权限。');
    }
  }
  async function readPage(id,cursor,res) {
    if(activeReads.has(id)) return json(res,409,{error:'busy'});
    activeReads.add(id);
    const version=revisions.get(id);
    try {
      let current=grants.read(id);
      if(!current)throw new GrantError();
      async function renew() {
        if(current.refreshUntil<=now())throw new GrantError();
        const updated=await provider.refresh(current);
        if(version!==revisions.get(id))throw Error('连接已变更');
        grants.save(id,updated);current=updated;
      }
      if(current.accessUntil-now()<60000)await renew();
      let page;
      try{page=await provider.page(current,cursor);}
      catch(error){if(!(error instanceof ExpiredAccess))throw error;await renew();page=await provider.page(current,cursor);}
      if(version!==revisions.get(id))return json(res,410,{error:'disconnected'});
      return json(res,200,page);
    } catch(error) {
      if(error instanceof GrantError) {
        if(version===revisions.get(id))grants.expire(id,'作品数据授权已到期或撤回');
        return json(res,412,{error:'grant_required'});
      }
      return json(res,503,{error:'temporarily_unavailable'});
    } finally {activeReads.delete(id);}
  }
  return createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('X-Content-Type-Options','nosniff');
    try{
      const url=new URL(req.url,publicOrigin);
      if(url.origin!==publicOrigin)return json(res,400,{error:'bad_request'});
      sweep();
      if(req.method==='GET' && url.pathname===callbackPath)return await callback(url,res);
      if(!url.pathname.startsWith(adminPath+'/'))return json(res,404,{error:'not_found'});
      if(!timingSafeEqual(adminDigest,digest(req.headers.authorization||'')))return json(res,401,{error:'unauthorized'});
      if(req.method==='GET' && url.pathname===adminPath+'/status')return json(res,200,{protocol:1,instance:grants.instance,platforms:{kuaishou:true}});
      const [id,action,...other]=url.pathname.slice((adminPath+'/sources/').length).split('/');
      if(!url.pathname.startsWith(adminPath+'/sources/')||!uuid.test(id)||other.length)return json(res,404,{error:'not_found'});
      if(req.method==='POST' && action==='invite'){
        invalidate(id);grants.reserve(id);
        const state=randomBytes(32).toString('base64url'),expires=now()+10*60000;
        invites.set(state,{id,expires,rev:revisions.get(id)});
        return json(res,200,{...consentLinks(appId,publicOrigin+callbackPath,state),expires});
      }
      if(req.method==='GET' && action==='status')return json(res,200,grants.status(id));
      if(req.method==='GET' && action==='works'){
        const cursor=url.searchParams.get('cursor')||'';
        if(cursor.length>256)return json(res,400,{error:'invalid_cursor'});
        return await readPage(id,cursor,res);
      }
      if(req.method==='DELETE' && !action){invalidate(id);grants.remove(id);return json(res,200,{removed:true});}
      return json(res,404,{error:'not_found'});
    }catch{return json(res,500,{error:'service_unavailable'});}
  });
}
