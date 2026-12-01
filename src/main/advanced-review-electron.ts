import {screen} from 'electron';
import type {BrowserWindow} from 'electron';
import type {Platform,PublishDraft} from '../shared/types';
import type {ReviewHandle} from './review-sessions';
import {isNativePublishRequest} from './native-schedule';
import {createElectronCoverIO} from './video-cover-electron';
import {validatePublishAt} from '../shared/publish-schedule';
import {nativeScheduleDom} from './native-schedule-dom';

export function isReviewPublishRequest(platform:Platform,url:string){
  if(isNativePublishRequest(platform,url))return true;
  try{const u=new URL(url);return /(^|\.)(douyin\.com|kuaishou\.com|xiaohongshu\.com|rednote\.com|weixin\.qq\.com|baidu\.com)$/.test(u.hostname)&&/(?:\/(?:publish|timerpublish|post_create|create_v2|submit)\/?$|\/sns\/v\d+\/note$)/i.test(u.pathname)}catch{return false}
}

/** Freeze final submission only; cover generation/uploads and read-only polling keep working. */
export async function createAdvancedReview(window:BrowserWindow,platform:Platform,draft:PublishDraft):Promise<ReviewHandle>{
  const wc=window.webContents,debuggerRef=wc.debugger;
  if(!debuggerRef.isAttached())debuggerRef.attach('1.3');
  const listener=(_event:unknown,method:string,p:any)=>{
    if(method!=='Fetch.requestPaused')return;
    const blocked=!['GET','HEAD','OPTIONS'].includes(p.request.method)&&isReviewPublishRequest(platform,String(p.request.url));
    void debuggerRef.sendCommand(blocked?'Fetch.failRequest':'Fetch.continueRequest',blocked?{requestId:p.requestId,errorReason:'BlockedByClient'}:{requestId:p.requestId}).catch(()=>{});
  };
  debuggerRef.on('message',listener);
  await debuggerRef.sendCommand('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  const pageUrl=wc.getURL();
  const preventNavigation=(event:Electron.Event)=>event.preventDefault();
  wc.on('will-navigate',preventNavigation);
  const onClose=(event:Electron.Event)=>{event.preventDefault();window.hide()};
  window.on('close',onClose);
  // Keep the platform's own final buttons disabled; confirmation belongs to the app.
  const hideSubmit=()=>{
    const walk=(root:Document|ShadowRoot)=>{for(const e of root.querySelectorAll<HTMLElement>('*')){
      if(e.shadowRoot)walk(e.shadowRoot);
      if((e.matches('button,[role="button"],xhs-publish-btn')&&/^(发布|发表|立即发布|确认发布|定时发布|保存草稿|存草稿|暂存离开)$/.test((e.innerText||e.textContent||'').trim()))||e.matches('[data-testid="publish-btn"]')){
        e.setAttribute('data-mp-review-hidden','1');e.style.setProperty('display','none','important');
      }
    }};
    const root=document.body as HTMLBodyElement&{__mpReviewObserver?:MutationObserver};
    if(root.__mpReviewObserver)return;
    const observer=new MutationObserver(()=>walk(document));observer.observe(root,{childList:true,subtree:true});walk(document);root.__mpReviewObserver=observer;
  };
  const frames=()=>[...new Set([wc.mainFrame,...wc.mainFrame.framesInSubtree])];
  for(const f of frames())await f.executeJavaScript(`(${hideSubmit.toString()})()`).catch(()=>{});
  const bannerText='平台高级编辑：保存封面、章节等结果后，关闭此窗口返回助手，点击“确认设置”，再统一发布。标题、简介及统一发布时间请在助手修改。';
  await wc.executeJavaScript(`(()=>{const b=document.createElement('div');b.id='mp-review-banner';b.textContent=${JSON.stringify(bannerText)};b.style.cssText='position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#e6f4ff;color:#0958d9;padding:12px 20px;font:14px/22px sans-serif;border-bottom:1px solid #91caff;pointer-events:none';document.body.append(b)})()`);
  const identity=async()=>{
    const values=[];
    for(const f of frames())values.push(await f.executeJavaScript(`(()=>{
      const visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
      return [...document.querySelectorAll('input[placeholder*="标题"],textarea[placeholder*="标题"],textarea[placeholder*="简介"],textarea[placeholder*="描述"],[contenteditable="true"]')].filter(visible).map(e=>e.value===undefined?e.innerText:e.value);
    })()`).catch(()=>[]));
    return JSON.stringify(values);
  };
  const originalIdentity=await identity();
  const fingerprint=async()=>{
    if(wc.isDestroyed()||wc.getURL()!==pageUrl)throw Error('发布编辑页已离开，请重新准备');
    if(await identity()!==originalIdentity)throw Error('标题或简介已在平台页改变。请恢复原内容，或取消任务后在助手修改并重新准备，避免发布记录与内容不一致');
    for(const f of frames()){
      const pending=await f.executeJavaScript(`(()=>{const visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';return [...document.querySelectorAll('[role="dialog"],.dy-creator-content-modal,.semi-modal-content,.d-modal,.ant-modal,.weui-desktop-dialog,.cheetah-modal-wrap')].some(visible)||[...document.querySelectorAll('span,p')].some(e=>visible(e)&&e.textContent.length<100&&/正在生成|生成中|上传中|正在上传/.test(e.textContent))})()`).catch(()=>true);
      if(pending)throw Error('请先保存章节或封面，关闭编辑弹窗，并等待生成、上传完成');
      if(!draft.publishAt){const timing=await f.executeJavaScript(`(${nativeScheduleDom.toString()})(${JSON.stringify(platform)},'read','')`).catch(()=>({enabled:false})) as {enabled:boolean};if(timing.enabled)throw Error('该任务选择立即发布，请关闭平台页的定时选项；定时请在助手中统一设置后重新准备');}
    }
    const adapter=createElectronCoverIO(wc,platform as 'douyin');
    try{const states=await Promise.all([adapter.io.read('portrait'),adapter.io.read('landscape')]);if(states.some(s=>s.login||s.busy||s.entryBusy||s.dialogs||s.error||!s.preview.length))throw Error('请先保存封面或章节编辑、关闭弹窗，并等待平台处理完成');
      return JSON.stringify(states.map(s=>s.preview));
    }finally{adapter.dispose()}
  };
  let approved:string|undefined;
  return {
    async show(){approved=undefined;const area=screen.getPrimaryDisplay().workArea;window.setBounds({x:area.x+30,y:area.y+30,width:Math.min(1300,area.width-60),height:Math.min(900,area.height-60)});window.setOpacity(1);window.setSkipTaskbar(false);window.setTitle('MultiPublish 高级编辑 · 保存编辑结果后返回助手确认设置');window.show();window.focus()},
    async confirm(){if(draft.publishAt)validatePublishAt(draft.publishAt,[platform],draft.type,Date.now(),2);const current=await fingerprint();if(approved&&approved!==current)throw Error('封面在确认后发生变化，请重新打开高级编辑并确认设置');approved=current;window.hide()},
    async release(){
      if(!approved||await fingerprint()!==approved)throw Error('高级编辑确认已失效，请重新检查');
      // Resume in the same editor; never refill the old fields or reapply the old cover.
      for(const f of frames())await f.executeJavaScript(`(()=>{document.body.__mpReviewObserver?.disconnect();delete document.body.__mpReviewObserver;const walk=r=>{for(const e of r.querySelectorAll('*')){if(e.shadowRoot)walk(e.shadowRoot);if(e.hasAttribute('data-mp-review-hidden')){e.removeAttribute('data-mp-review-hidden');e.style.removeProperty('display')}}};walk(document)})()`).catch(()=>{});
      await wc.executeJavaScript(`document.getElementById('mp-review-banner')?.remove()`);
      await debuggerRef.sendCommand('Fetch.disable');debuggerRef.removeListener('message',listener);wc.removeListener('will-navigate',preventNavigation);window.removeListener('close',onClose);
      window.setOpacity(0.01);window.setSkipTaskbar(true);window.setPosition(-10000,-10000);window.showInactive();
    },
    close(){debuggerRef.removeListener('message',listener);if(!window.isDestroyed())window.destroy()},
  };
}
