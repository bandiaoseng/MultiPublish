import {BrowserWindow} from 'electron';
import {setTimeout as pause} from 'node:timers/promises';
import {parseKuaishouAuthorTime} from '../shared/kuaishou-time';
import type {Metric} from '../shared/team-stats';
import type {KuaishouDetail} from './team-kuaishou-detail';

type Action='list'|'more'|'open'|'detail'|'share'|'close';
interface Card {index:number;title:string;likeLabel:string}
interface Surface {state:'ok'|'waiting'|'restricted';reason?:string;cards?:Card[];end?:boolean;detail?:KuaishouDetail;shareUrl?:string;emptyShare?:boolean}
export interface FoundCard {key:string;url:string;title:string;likes?:number;approximateLikes?:boolean;detail?:KuaishouDetail;observedAt?:number}
export interface KuaishouProfileScan {listed:boolean;blocked:boolean;note:string;cards:FoundCard[];visibleCount:number;complete?:boolean;unresolved?:{index:number;reason:string}[]}

// Runs only in an isolated application window on the ordinary signed-in public author page.
export async function kuaishouProfileSurface(ownerKey:string,viewerName:string,authorName:string,action:Action,index=-1,expectedTitle=''):Promise<Surface>{
  const text=(el:Element|null|undefined)=>(el as HTMLElement|null)?.innerText?.trim()||'';
  const normalized=(v:string)=>v.replace(/\s+/g,'').replace(/^@/,'');
  const visible=(el:Element)=>el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden';
  const visibleAll=(root:Element,selector:string)=>[...root.querySelectorAll<HTMLElement>(selector)].filter(visible);
  const wait=(reason:string):Surface=>({state:'waiting',reason});
  if(location.origin!=='https://www.kuaishou.com'||location.pathname.replace(/\/$/,'')!=='/profile/'+ownerKey)return wait('未打开登记的作者主页');
  const root=document.querySelector('.workbench.profile-view');
  if(!root)return wait('主页尚在载入');
  const lines=text(root).split(/\n/).map(s=>s.trim());
  if(lines.some(t=>/^(?:扫码登录|想看更多视频，快去登录吧|请完成.{0,8}验证|安全验证|操作过于频繁|访问过于频繁)/.test(t)))return {state:'restricted',reason:'快手主页要求登录或验证'};
  if(!viewerName||!visibleAll(root,'.wb-left .user.item .text-name').some(e=>normalized(text(e))===normalized(viewerName)))return wait('未核实本机查看账号');
  const owner=text(visibleAll(root,'.profile-top h1 .name')[0]||visibleAll(root,'.profile-top h1.user')[0]);
  if(!owner||(authorName&&normalized(owner)!==normalized(authorName)))return wait('登记的作者名称尚未显示');
  if(!visibleAll(root,'.tab-item-active').some(el=>text(el)==='作品'))return wait('当前不是作者的作品标签');
  const nodes=visibleAll(root,'.photo-tab .cards .card-container .photo-card');
  if(action==='list'||action==='more'||action==='open'){
    const cards=nodes.flatMap((el,i)=>{
      const name=text(el.querySelector('.user .name')),title=text(el.querySelector('.caption'));
      return title&&normalized(name)===normalized(owner)?[{index:i,title,likeLabel:text(el.querySelector('.like'))}]:[];
    });
    if(action==='more'){
      (visibleAll(root,'.photo-tab .loading-more')[0]||nodes.at(-1))?.scrollIntoView({block:'end',behavior:'instant'});
    }else if(action==='open'){
      if(!cards.some(c=>c.index===index&&normalized(c.title)===normalized(expectedTitle)))return wait('作品列表位置已变化');
      const card=nodes[index],target=card.querySelector<HTMLElement>('.cover')||card;
      target.scrollIntoView({block:'center',behavior:'instant'});
      const r=target.getBoundingClientRect();
      const points=[[0.5,0.5],[0.25,0.3],[0.75,0.3],[0.3,0.7],[0.7,0.7]];
      const hit=points.map(([x,y])=>document.elementFromPoint(r.x+r.width*x,r.y+r.height*y)).find(el=>el&&target.contains(el)) as HTMLElement|undefined;
      if(!hit)return wait('作品卡片尚未就绪');
      hit.click();
    }
    const end=visibleAll(root,'.photo-tab .loading-more,.photo-tab .no-more').some(e=>/^(?:没有更多(?:作品)?了?|没有更多数据了?|已加载全部|已经到底了)[~～！!。]?$/.test(text(e)));
    return {state:'ok',cards,end};
  }
  const popup=visibleAll(document.body,'.player-pop');
  if(popup.length!==1)return wait('作品详情尚未打开');
  const active=visibleAll(popup[0],'.swiper-slide-active');
  if(active.length!==1)return wait('作品详情正在切换');
  const slide=active[0],ownerLink=slide.querySelector<HTMLAnchorElement>('.video-interact-panel .line-1 a.name');
  const caption=text(slide.querySelector('.video-interact-panel .caption'));
  if(action==='close'){
    const close=visibleAll(slide,'.close.circle-btn')[0]||visibleAll(popup[0],'.close.circle-btn')[0];
    if(!close)return wait('作品详情关闭入口未就绪');
    close.click();
    for(let i=0;i<4&&visibleAll(document.body,'.player-pop').length;i++)await new Promise(done=>setTimeout(done,80));
    return visibleAll(document.body,'.player-pop').length?wait('作品弹层仍在显示'):{state:'ok'};
  }
  if(!ownerLink||!visible(ownerLink)||new URL(ownerLink.href).origin!==location.origin||new URL(ownerLink.href).pathname.replace(/\/$/,'')!=='/profile/'+ownerKey||
      normalized(text(ownerLink))!==normalized(owner)||!caption||normalized(caption)!==normalized(expectedTitle))return wait('详情仍在加载或作品归属不符');
  const rawDate=text(slide.querySelector('.video-interact-panel .timestamp')).replace(/^[·•\s]+/,'');
  if(!rawDate)return wait('发布时间尚未显示');
  const counts:Partial<Record<Metric,number>>={},approximate:Metric[]=[];
  const selectors:Partial<Record<Metric,string>>={likes:'.hover-tip.like',comments:'.hover-tip.commentPanel',favorites:'.hover-tip.favorite',shares:'.forward'};
  for(const [key,selector] of Object.entries(selectors)){
    const els=visibleAll(slide,'.photo-btns '+selector);
    if(els.length!==1)continue;
    const m=text(els[0]).replace(/[,，]/g,'').match(/^(\d+(?:\.\d+)?)(万|亿)?(\+)?$/);
    if(!m)continue;
    const n=Math.round(Number(m[1])*(m[2]==='万'?10000:m[2]==='亿'?100000000:1));
    if(Number.isSafeInteger(n)){counts[key as Metric]=n;if(m[2]||m[3])approximate.push(key as Metric);}
  }
  const detail:KuaishouDetail={status:'ready',title:caption.slice(0,400),author:owner,rawDate,counts,approximate};
  if(action==='detail')return {state:'ok',detail};

  // The only action on the platform's native share panel is obtaining this work's public link.
  const panel=slide.querySelector<HTMLElement>('.share-panel'),forward=slide.querySelector<HTMLElement>('.photo-btns .forward');
  const realButton=()=>{
    if(!panel||getComputedStyle(panel).visibility!=='visible'||Number(getComputedStyle(panel).opacity)<0.95)return;
    const buttons=visibleAll(panel,'.link-btn').filter(b=>text(b)==='复制链接');
    if(buttons.length!==1)return;
    const r=buttons[0].getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    if(hit&&buttons[0].contains(hit))return buttons[0];
  };
  if(!realButton()&&forward&&visible(forward))forward.click();
  for(let i=0;i<10&&!realButton();i++)await new Promise(done=>setTimeout(done,80));
  // The copy button can appear while the official share card is still generating an empty link.
  const qr=panel?.querySelector('.qr-code,.qrcode');
  if(qr){
    for(let i=0;i<20;i++){
      const image=qr.querySelector<HTMLImageElement>('img.qrcode-img');
      if(image?.complete&&image.naturalWidth>0)break;
      await new Promise(done=>setTimeout(done,100));
    }
  }
  const button=realButton();
  if(!button||!navigator.clipboard)return wait('未取得作品的公开分享入口');
  let shared='',emptyShare=false;
  const accept=(value:string)=>{
    if(!value.trim()){emptyShare=true;return;}
    const link=value.match(/https:\/\/(?:www|v)\.kuaishou\.com\/[A-Za-z0-9_\-/]+/)?.[0];
    if(!link)return;
    const u=new URL(link);
    if((u.hostname==='www.kuaishou.com'&&/^\/(?:f\/[\w-]+|short-video\/3x[\w-]+)\/?$/.test(u.pathname))||
       (u.hostname==='v.kuaishou.com'&&/^\/[\w-]+\/?$/.test(u.pathname)))shared=u.origin+u.pathname;
  };
  // This window is dedicated to this read. Neither Clipboard API nor legacy copy can write to the desktop.
  // Keep the guards until this document unloads, including when the site's asynchronous copy times out.
  try{
    Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async(value:string)=>{accept(String(value))}});
    Object.defineProperty(navigator.clipboard,'write',{configurable:true,value:async()=>{}});
    Object.defineProperty(document,'execCommand',{configurable:true,value:()=>false});
  }catch{return wait('未能隔离系统剪贴板')}
  button.click();
  for(let i=0;i<22&&!shared&&!emptyShare;i++)await new Promise(done=>setTimeout(done,100));
  if(emptyShare&&!shared)return {state:'waiting',emptyShare:true,reason:'快手复制链接返回空值，待下轮核实'};
  return shared?{state:'ok',detail,shareUrl:shared}:wait('作品未给出可核对的公开链接');
}

export async function scanKuaishouProfile(w:BrowserWindow,ownerKey:string,viewerName:string,authorName:string,onCard?:(card:FoundCard)=>Promise<void>):Promise<KuaishouProfileScan>{
  const output:KuaishouProfileScan={listed:false,blocked:false,cards:[],visibleCount:0,complete:false,note:'快手主站未提供可核实的作品列表'};
  if(!viewerName||!/^3x[\w-]{5,96}$/.test(ownerKey)||w.isDestroyed())return output;
  const home='https://www.kuaishou.com/profile/'+ownerKey;
  const run=(action:Action,index=-1,title='')=>w.webContents.executeJavaScript('('+kuaishouProfileSurface.toString()+')('+
    [ownerKey,viewerName,authorName,action,index,title].map(v=>JSON.stringify(v)).join(',')+')') as Promise<Surface>;
  const load=async(win:BrowserWindow,url:string,ms:number)=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{await Promise.race([win.loadURL(url),new Promise<void>((_,fail)=>{timer=setTimeout(()=>{if(!win.isDestroyed())win.webContents.stop();fail(Error('公开页面加载超时'));},ms)})]);}
    catch{/* The page may have reached its canonical address before resources finished loading. */}finally{clearTimeout(timer)}
  };
  let resolver:BrowserWindow|undefined;
  let shareRestricted=false;
  const resolveShare=async(url:string)=>{
    const work=(raw:string)=>{try{const u=new URL(raw);return u.origin==='https://www.kuaishou.com'?u.pathname.match(/^\/short-video\/(3x[\w-]{5,96})\/?$/)?.[1]:undefined;}catch{return undefined}};
    const direct=work(url);if(direct)return direct;
    if(!resolver){
      resolver=new BrowserWindow({parent:w,show:false,width:1280,height:840,webPreferences:{session:w.webContents.session,sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false,devTools:false}});
      const child=resolver;
      const closeChild=()=>{if(!child.isDestroyed())child.destroy()};
      w.once('closed',closeChild);child.once('closed',()=>w.removeListener('closed',closeChild));
      resolver.webContents.setAudioMuted(true);resolver.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      const official=(href:string)=>{try{const u=new URL(href);return u.protocol==='https:'&&!u.port&&['kuaishou.com','gifshow.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h));}catch{return false}};
      resolver.webContents.on('will-navigate',(e,href)=>{if(!official(href))e.preventDefault()});resolver.webContents.on('will-redirect',(e,href,_inPage,main)=>{if(main&&!official(href))e.preventDefault()});
      resolver.webContents.on('will-attach-webview',e=>e.preventDefault());
    }
    const tab=resolver;
    // Clear the previous work before resolving a different short link.
    await load(tab,'about:blank',1400);
    if(tab.isDestroyed()||tab.webContents.getURL()!=='about:blank')return;
    let observed:string|undefined;
    const observe=(href:string)=>{
      try{
        const target=new URL(href);
        if(/^(?:passport|captcha)\.kuaishou\.com$/.test(target.hostname)||/\/(?:captcha|security\/verify)(?:\/|$)/.test(target.pathname))shareRestricted=true;
        const key=work(href);
        if(key&&(!observed||observed===key))observed=key;else if(key)shareRestricted=true;
      }catch{/* An intermediate address may not yet have a public URL. */}
    };
    // A first-party /f/ link normally redirects in the main frame. Observe the actual destination
    // even when the player loads slowly. Never use iframe, analytics or media URLs as work IDs.
    const redirect=(_e:Electron.Event,href:string,_inPage:boolean,mainFrame:boolean)=>{if(mainFrame)observe(href)};
    const committed=(_e:Electron.Event,href:string)=>observe(href);
    tab.webContents.on('will-redirect',redirect);tab.webContents.on('did-navigate',committed);
    try{
      void tab.loadURL(url).catch(()=>{});
      for(let i=0;i<50&&!tab.isDestroyed()&&!shareRestricted;i++){
        await pause(160);const current=tab.webContents.getURL();observe(current);
        if(observed&&!shareRestricted)return observed;
      }
    }finally{
      if(!tab.isDestroyed()){tab.webContents.removeListener('will-redirect',redirect);tab.webContents.removeListener('did-navigate',committed);tab.webContents.stop();}
    }
  };
  try{
    await load(w,home,12000);
    let list=await run('list');
    for(let i=0;i<20&&list.state!=='restricted'&&!list.cards?.length;i++){await pause(350);list=await run('list');}
    if(list.state==='restricted'){output.blocked=true;output.note=list.reason||output.note;return output;}
    if(!list.cards?.length){output.note=list.reason||output.note;return output;}
    for(let depth=0;depth<5&&!list.end;depth++){
      const count=list.cards?.length||0;await run('more');await pause(600);
      const next=await run('list');if(next.state!=='ok')break;
      list=next;if((list.cards?.length||0)<=count)break;
    }
    const all=list.cards||[];output.listed=true;output.visibleCount=all.length;
    const budget=56,lead=Math.min(8,all.length),tail=all.slice(lead);
    const offset=all.length>budget?(Math.floor(Date.now()/(30*60000))*(budget-lead))%tail.length:0;
    const batch=all.slice(0,lead).concat(tail.slice(offset),tail.slice(0,offset)).slice(0,budget);
    let complete=!!list.end&&batch.length===all.length,older=0,unknown=0;
    const markMissing=(at:number,reason:string)=>{complete=false;unknown++;(output.unresolved??=[]).push({index:at,reason});};
    const seen=new Set<string>();
    for(const card of batch){
      if(w.isDestroyed())break;
      let opened=await run('open',card.index,card.title);
      if(opened.state==='waiting'){await pause(300);opened=await run('open',card.index,card.title);}
      if(opened.state==='restricted'){output.blocked=true;complete=false;break;}
      if(opened.state!=='ok'){markMissing(card.index,opened.reason||'卡片未能打开');continue;}
      try{
        let result=await run('detail',card.index,card.title);
        for(let i=0;i<14&&result.state==='waiting';i++){await pause(180);result=await run('detail',card.index,card.title);}
        if(result.state==='restricted'){output.blocked=true;complete=false;break;}
        const detail=result.detail,observedAt=Date.now();
        if(!detail?.rawDate){markMissing(card.index,result.reason||'作品时间未显示');continue;}
        const evidence=parseKuaishouAuthorTime(detail.rawDate,observedAt);
        if(!evidence){if(/^\d+\s*(?:年|个?月|周)前$/.test(detail.rawDate)){older++;continue;}markMissing(card.index,'无法确认平台显示的日期');continue;}
        if(evidence.latest<observedAt-5*86400000){older++;continue;}
        if(evidence.earliest<observedAt-5*86400000)complete=false;
        let shared=await run('share',card.index,card.title);
        if(shared.emptyShare){
          const closed=await run('close');
          if(closed.state==='ok'){
            await pause(220);
            const reopened=await run('open',card.index,card.title);
            if(reopened.state==='restricted'){output.blocked=true;complete=false;break;}
            if(reopened.state==='ok'){
              let reopenedDetail=await run('detail',card.index,card.title);
              for(let i=0;i<10&&reopenedDetail.state==='waiting';i++){await pause(160);reopenedDetail=await run('detail',card.index,card.title);}
              if(reopenedDetail.state==='restricted'){output.blocked=true;complete=false;break;}
              if(reopenedDetail.detail)shared=await run('share',card.index,card.title);
            }
          }else if(closed.state==='restricted'){output.blocked=true;complete=false;break;}
        }
        if(shared.state==='restricted'){output.blocked=true;complete=false;break;}
        const key=shared.shareUrl?await resolveShare(shared.shareUrl):undefined;
        if(shareRestricted){output.blocked=true;markMissing(card.index,'公开分享页要求验证');break;}
        if(!key){markMissing(card.index,shared.reason||'分享链接未导向规范作品页');continue;}
        if(!seen.has(key)){seen.add(key);output.cards.push({key,url:'https://www.kuaishou.com/short-video/'+key,title:detail.title!,likes:detail.counts?.likes,approximateLikes:detail.approximate?.includes('likes'),detail,observedAt});await onCard?.(output.cards[output.cards.length-1]);}
      }finally{
        const closed=await run('close').catch(()=>undefined);
        if(closed?.state!=='ok'&&!w.isDestroyed()){await load(w,home,9000);await pause(450);}
        else await pause(150);
      }
    }
    output.complete=complete&&!output.blocked&&!w.isDestroyed();
    output.note='本机快手账号的作品页展示 '+all.length+' 张卡片，核实 '+output.cards.length+' 条候选'+(older?'，'+older+' 条早于五天':'')+(unknown?'，'+unknown+' 条待核实':'');
    return output;
  }catch{return {...output,complete:false,note:'快手作品页读取中断，已保留核实的作品'};}
  finally{if(resolver&&!resolver.isDestroyed())resolver.destroy();}
}
