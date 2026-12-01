import {isNativePublishRequest,scheduleResponseAccepted} from './native-schedule';
import type {Platform} from '../shared/types';

/** Only the POST started by this editor after arming can acknowledge this submission. */
export async function observePublicationReceipt(wc:Electron.WebContents,platform:Platform){
  const c=wc.debugger, pending=new Map<string,number>();
  let accepted=false,closed=false;
  const event=(_e:Electron.Event,method:string,p:any)=>{
    const id=String(p.requestId);
    if(method==='Network.requestWillBeSent'){
      pending.delete(id);
      if(p.request.method==='POST'&&isNativePublishRequest(platform,p.request.url))pending.set(id,0);
    }else if(pending.has(id)){
      if(method==='Network.responseReceived')pending.set(id,p.response.status);
      if(method==='Network.loadingFailed')pending.delete(id);
      if(method==='Network.loadingFinished'){
        const status=pending.get(id)!;pending.delete(id);
        if(status>=200&&status<300)void c.sendCommand('Network.getResponseBody',{requestId:id}).then(r=>{
          const body=r.base64Encoded?Buffer.from(r.body,'base64').toString('utf8'):r.body;
          if(!closed&&scheduleResponseAccepted(platform,status,JSON.parse(body)))accepted=true;
        }).catch(()=>{});
      }
    }
  };
  try{
    if(!c.isAttached())c.attach('1.3');
    await c.sendCommand('Network.enable');
    c.on('message',event);
  }catch{/* The management list can also confirm a new publication. */}
  return {accepted:()=>accepted,close(){closed=true;c.removeListener('message',event);pending.clear()}};
}

/** Executed inside the official management page. Keep each title, identity and publication time in the same item. */
export function managerSnapshot(title:string,since:number){
  const clean=(s:string)=>s.normalize('NFC').trim().replace(/\s+/g,' ');
  const roots:(Document|ShadowRoot)[]=[document];
  for(const root of roots)for(const el of root.querySelectorAll('*'))if(el.shadowRoot)roots.push(el.shadowRoot);
  const text=document.body?.innerText||'';
  const login=/扫码登录|手机号登录|验证码登录|短信登录|密码登录|立即登录/.test(text)||/\/(login|auth)\b/.test(location.pathname);
  const selector='tr,[role="row"],li,article,[data-work-id],[data-note-id],[data-item-id],[data-row-key],[class*="video-card"],[class*="videoCard"],[class*="content-card"],[class*="note-card"],[class*="note-item"],[class*="video-item"],[class*="work-item"],[class*="content-item"]';
  for(const root of roots)for(const row of root.querySelectorAll<HTMLElement>(selector)){
    if(!row.getClientRects().length)continue;
    const fields=Array.from(row.querySelectorAll<HTMLElement>('a,[title],h2,h3,h4,span,p,div'));
    const exact=fields.some(el=>el.closest(selector)===row&&el.getClientRects().length&&
      [el.title,el.innerText].some(s=>s&&clean(s)===clean(title)));
    if(!exact)continue;
    if(since===0)return {url:location.href,text:'',login,matched:true};
    const id=['data-work-id','data-note-id','data-item-id','data-row-key'].some(k=>!!row.getAttribute(k))||
      fields.some(el=>el.tagName==='A'&&el.closest(selector)===row&&/\/(?:video|note|edit|explore|article|detail)\/[\w-]{5,}|[?&](?:id|item_id|noteId|aweme_id|photoId|vid)=[\w-]{5,}/i.test(el.getAttribute('href')||''));
    if(!id)continue;
    for(const el of row.querySelectorAll<HTMLElement>('time,[class*="publish-time"],[class*="publishTime"],[data-publish-time]')){
      if(el.closest(selector)!==row)continue;
      const time=el.getAttribute('datetime')||el.dataset.publishTime||el.innerText;
      // A bare date or a minute that started before submission cannot prove freshness.
      if(!time||!/\d{4}[-/年]\d{1,2}[-/月]\d{1,2}.*\d{1,2}:\d{2}/.test(time))continue;
      const stamp=Date.parse(time.trim().replace(/[年月]/g,'-').replace(/日/g,''));
      if(stamp>=since&&stamp<=Date.now())return {url:location.href,text:'',login,matched:true};
    }
  }
  return {url:location.href,text:text.slice(0,1600),login,matched:false};
}
