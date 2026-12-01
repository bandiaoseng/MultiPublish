import type {Metric} from '../shared/team-stats';

export interface KuaishouDetail {
  status:'ready'|'blocked'|'unavailable';
  reason?:string;
  title?:string;
  rawDate?:string;
  author?:string;
  counts?:Partial<Record<Metric,number>>;
  approximate?:Metric[];
}

// Runs in the official, rendered work page. Keep this function standalone for executeJavaScript.
export function readKuaishouDetail(ownerKey:string,workKey:string):KuaishouDetail {
  const missing=(reason:string):KuaishouDetail=>({status:'unavailable',reason});
  if(location.origin!=='https://www.kuaishou.com'||location.pathname.replace(/\/$/,'')!=='/short-video/'+workKey)
    return missing('未打开已登记的作品');
  const visible=(el:Element)=>el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden';
  const text=(el:Element|null)=>(el as HTMLElement|null)?.innerText?.trim()||'';
  const lines=text(document.body).split(/\n/).map(s=>s.trim());
  if(lines.some(s=>/^(?:作品已删除|视频已删除|该作品.{0,6}(?:私密|无法查看)|该作品仅自己可见)/.test(s)))return missing('这条作品已删除或不可见');
  if(lines.some(s=>/^(?:扫码登录|验证码登录|请完成.{0,8}验证|安全验证|访问过于频繁|操作过于频繁|登录后(?:即可)?(?:观看|查看)(?:该|本|此)作品)/.test(s)))
    return {status:'blocked',reason:'作品页要求登录或验证'};
  if(lines.includes('目前浏览器版本过低，建议及时更新'))return missing('快手提示目前浏览器版本过低');
  const panels=[...document.querySelectorAll('.short-video-info-container')].filter(visible);
  const matches:{panel:Element;owner:HTMLAnchorElement}[]=[];
  for(const panel of panels){
    const links=[...panel.querySelectorAll<HTMLAnchorElement>('.profile-user a.profile-user-name[href]')].filter(visible);
    for(const owner of links){
      const dest=new URL(owner.href);
      if(dest.origin===location.origin&&dest.pathname.replace(/\/$/,'')==='/profile/'+ownerKey)
        matches.push({panel,owner});
    }
  }
  if(matches.length!==1)return missing('详情中未唯一核实登记的作者');
  const {panel,owner}=matches[0];
  const titles=[...panel.querySelectorAll('.short-video-info-container-detail .video-info-title')].filter(visible);
  const dates=[...owner.querySelectorAll('.photo-time')].filter(visible);
  if(titles.length!==1||dates.length!==1)return missing('作品的标题或作者旁的发布时间尚未显示');
  const title=text(titles[0]),rawDate=text(dates[0]),author=text(owner.querySelector('.profile-user-name-title'));
  if(!title||!rawDate||!author)return missing('作品信息不完整');
  const counts:Partial<Record<Metric,number>>={},approximate:Metric[]=[];
  const selectors:Partial<Record<Metric,string>>={likes:'.like-item',comments:'.comment-item',favorites:'.collect-item,.favorite-item',shares:'.share-item'};
  for(const [key,selector] of Object.entries(selectors)){
    const controls=[...panel.querySelectorAll(selector)].filter(el=>visible(el)&&el.classList.contains('interactive-item')&&!el.closest('.comment-container'));
    if(controls.length!==1)continue;
    const count=text(controls[0]).replace(/[,，]/g,'').match(/^(\d+(?:\.\d+)?)(万|亿)?(\+)?$/);
    if(!count)continue;
    const value=Math.round(Number(count[1])*(count[2]==='万'?10000:count[2]==='亿'?100000000:1));
    if(!Number.isSafeInteger(value))continue;
    counts[key as Metric]=value;
    if(count[2]||count[3])approximate.push(key as Metric);
  }
  return {status:'ready',title:title.slice(0,400),rawDate,author:author.slice(0,90),counts,approximate};
}
