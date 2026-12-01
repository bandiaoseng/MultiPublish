import type {WebContents} from 'electron';
import {setTimeout as delay} from 'node:timers/promises';

/** Clicks only the registered author's visible date control or a recent range in its open menu. */
export function recentDateControl(profileUrl:string,viewerName:string,authorName:string,phase:'open'|'choose'){
  const expected=new URL(profileUrl);
  if(location.origin!=='https://www.douyin.com'||expected.origin!==location.origin||
    !/^\/user\/[^/]+\/?$/.test(location.pathname)||location.pathname.replace(/\/$/,'')!==expected.pathname.replace(/\/$/,''))return 'unavailable';
  const visible=(e:Element)=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const normalized=(s:string)=>s.trim().replace(/^@/,'');
  const lines=(document.body?.innerText||'').split(/\n/).map(s=>s.trim());
  if(lines.some(t=>/^(扫码登录|验证码登录|密码登录|手机扫码登录|立即登录|安全验证|请完成.{0,8}验证|登录后(?:即可)?(?:查看|浏览|搜索).{0,12}作品|拖动滑块|访问过于频繁)/.test(t)))return 'restricted';
  const heading=[...document.querySelectorAll<HTMLElement>('h1,[data-e2e="user-info-name"]')].filter(visible);
  if(!heading.some(e=>e.innerText.trim()&&(!authorName||normalized(e.innerText)===normalized(authorName))))return 'unavailable';
  const viewer=normalized(viewerName);
  const identity=[...document.querySelectorAll<HTMLElement>('header,nav,[role=navigation],a[href*="/user/self"]')].filter(visible);
  const nameShown=identity.some(el=>[el.title,el.getAttribute('aria-label'),...el.innerText.split(/\n/)].some(t=>t&&normalized(t)===viewer));
  if(!viewer||!nameShown)return 'unavailable';
  if(![...document.querySelectorAll('[data-e2e="user-post-list"],.user-post-list')].some(visible))return 'unavailable';

  const menu='[role="listbox"],[role="menu"],[role="dialog"],[class*="popover" i],[class*="popup" i],[class*="dropdown" i]';
  const labels=phase==='open'?['日期筛选']:['近5天','最近5天','近7天','最近7天','近一周','最近一周','一周内'];
  const controls=[...document.querySelectorAll<HTMLElement>('button,span,label,li,div,[role=option],[role=menuitem]')]
    .filter(e=>visible(e)&&!e.closest('aside,[disabled],[aria-disabled="true"]')&&(phase==='open'||!!e.closest(menu)));
  for(const label of labels){
    const matches=controls.filter(e=>e.innerText.trim().replace(/\s+/g,'')===label);
    const leaves=matches.filter(e=>!matches.some(other=>other!==e&&e.contains(other)));
    if(leaves.length!==1)continue;
    const el=leaves[0];
    if(phase==='open')el.scrollIntoView({block:'nearest',behavior:'instant'});
    const rect=el.getBoundingClientRect(),hit=document.elementFromPoint((rect.left+rect.right)/2,(rect.top+rect.bottom)/2);
    if(hit&&el.contains(hit)&&getComputedStyle(el).pointerEvents!=='none'){
      el.click();
      return label;
    }
  }
  return 'unavailable';
}

export async function selectRecentProfileDate(wc:WebContents,url:string,viewerName:string,authorName:string){
  const press=async(phase:'open'|'choose')=>{
    const input=[url,viewerName,authorName,phase].map(v=>JSON.stringify(v)).join(',');
    return wc.executeJavaScript('('+recentDateControl.toString()+')('+input+')') as Promise<string>;
  };
  if(await press('open')!=='日期筛选')return;
  for(let attempt=0;attempt<6&&!wc.isDestroyed();attempt++){
    await delay(200);
    const result=await press('choose');
    if(result==='restricted')return;
    if(result!=='unavailable')return result;
  }
}
