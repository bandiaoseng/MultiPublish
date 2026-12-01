import type {TeamPlatform,TeamSource} from './team-stats';
import type {KuaishouPublishTime} from './kuaishou-time';
import {publicationFields} from './team-window.ts';

export interface PublicLink { platform:TeamPlatform; kind:'profile'|'work'|'share'; url:string; key:string }
const idPattern = /^[A-Za-z0-9_-]{2,160}$/;
const official:Record<TeamPlatform,string[]>={
  douyin:['www.douyin.com','douyin.com','v.douyin.com','www.iesdouyin.com','iesdouyin.com'],
  kuaishou:['www.kuaishou.com','kuaishou.com','live.kuaishou.com','v.kuaishou.com','v.m.chenzhongtech.com','v.m.gifshow.com'],
  weixin:['weixin.qq.com','channels.weixin.qq.com','www.weixin.qq.com'],
};
export function publicSite(raw:string):TeamPlatform|undefined {
  try {const u=new URL(raw);if(u.protocol!=='https:'||u.port||u.username||u.password)return;
    return (Object.keys(official) as TeamPlatform[]).find(p=>official[p].includes(u.hostname));
  }catch{return}
}
export function publicLink(raw:string):PublicLink|undefined{
  const platform=publicSite(raw);if(!platform)return;
  const u=new URL(raw), parts=u.pathname.split('/').filter(Boolean);
  const make=(kind:PublicLink['kind'],key:string,url:string):PublicLink|undefined=>idPattern.test(key)?{platform,kind,key,url}:undefined;
  if(platform==='douyin'){
    if(u.hostname==='v.douyin.com'&&parts.length===1)return make('share',parts[0],u.origin+'/'+parts[0]+'/');
    const q=parts[0]==='share'?parts.slice(1):parts;
    if(q.length!==2)return;
    if(q[0]==='user')return make('profile',q[1],'https://www.douyin.com/user/'+q[1]);
    if(q[0]==='video'&&/^\d{8,24}$/.test(q[1]))return make('work',q[1],'https://www.douyin.com/'+q[0]+'/'+q[1]);
  }else if(platform==='kuaishou'){
    if(u.hostname==='v.kuaishou.com'&&parts.length===1)return make('share',parts[0],u.origin+'/'+parts[0]);
    const q=parts[0]==='fw'?parts.slice(1):parts;
    if(q.length!==2||['undefined','null'].includes(q[1]))return;
    if(q[0]==='profile'&&u.hostname==='live.kuaishou.com')return make('profile',q[1],u.origin+'/profile/'+q[1]);
    if(q[0]==='profile'||q[0]==='user')return make('profile',q[1],'https://www.kuaishou.com/profile/'+q[1]);
    if(q[0]==='short-video'||q[0]==='photo')return make('work',q[1],'https://www.kuaishou.com/short-video/'+q[1]);
  }else{
    if(u.hostname==='channels.weixin.qq.com'&&/^\/finder-preview\/pages\/sph\/?$/.test(u.pathname)){
      const values=u.searchParams.getAll('id');
      if(values.length===1&&idPattern.test(values[0]))return {platform,kind:'work',key:'sph_'+values[0],url:u.origin+'/finder-preview/pages/sph?id='+values[0]};
    }
    if(u.hostname==='channels.weixin.qq.com'&&/^\/web\/pages\/(?:profile|home)\/?$/.test(u.pathname)){
      for(const name of ['finderUserName','username','userName']){
        const who=u.searchParams.get(name);
        if(who&&/^[\w.@-]{3,200}$/.test(who))return {platform,kind:'profile',key:who,url:u.origin+u.pathname.replace(/\/$/,'')+'?'+new URLSearchParams({[name]:who})};
      }
    }
    if(u.hostname==='channels.weixin.qq.com'&&/^\/web\/pages\/feed\/?$/.test(u.pathname)){
      for(const name of ['objectId','finderFeedExportId','feedId']){const id=u.searchParams.get(name);if(id&&/^[A-Za-z0-9._-]{3,240}$/.test(id))return {platform,kind:'work',key:id,url:u.origin+'/web/pages/feed?'+new URLSearchParams({[name]:id})};}
    }
    if(u.hostname==='channels.weixin.qq.com'&&parts.length===2&&parts[0]==='profile')return make('profile',parts[1],u.origin+'/profile/'+parts[1]);
    if(u.hostname.endsWith('weixin.qq.com')&&parts[0]==='sph'&&parts.length===2)return make('share',parts[1],u.origin+'/sph/'+parts[1]);
  }
}
export function parsePublicInput(text:unknown):PublicLink {
  if(typeof text!=='string'||text.length>4096)throw Error('请粘贴同事的公开主页链接或平台分享文字');
  const token=text.match(/https:\/\/[^\s<>"'，。；、）】]+/i)?.[0].replace(/[),.;!?]+$/,'');
  const link=token&&publicLink(token);
  if(!link)throw Error('请粘贴抖音、快手或视频号可在浏览器打开的官方主页链接');
  return link;
}
export function samePublicWork(input:PublicLink, landed:PublicLink):boolean {
  if(input.platform!==landed.platform||landed.kind!=='work')return false;
  if(input.kind==='work')return input.key===landed.key;
  if(input.kind!=='share')return false;
  if(input.platform==='weixin'&&landed.url.startsWith('https://channels.weixin.qq.com/finder-preview/pages/sph?'))return landed.key==='sph_'+input.key;
  return true;
}
export function visibleCount(raw:string):{value:number;approx:boolean}|undefined {
  const match=raw.trim().replace(/[,，\s]/g,'').match(/^(\d+(?:\.\d+)?)(万|亿|[wWkK])?(\+)?$/);
  if(!match||(!match[2]&&match[1].includes('.')))return;
  const scale=({万:10000,亿:100000000,w:10000,k:1000} as Record<string,number>)[(match[2]||'').toLowerCase()]||1;
  const value=Math.round(Number(match[1])*scale);
  return Number.isSafeInteger(value)&&value>=0?{value,approx:!!match[2]||!!match[3]}:undefined;
}
export const publicInterval=30*60_000;
export function publicPublishTime(raw:string):{published:number|null;preciseTime:boolean} {
  const unavailable={published:null,preciseTime:false};
  const iso=raw.trim();
  if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(iso)){
    const published=Date.parse(iso);
    return Number.isFinite(published)?{published,preciseTime:true}:unavailable;
  }
  const match=raw.match(/(20\d\d)[年/.-](\d{1,2})[月/.-](\d{1,2})日?(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if(!match)return unavailable;
  const [,year,month,day,hour,minute,second]=match;
  const date=year+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0');
  const stamp=Date.parse(date+'T'+(hour||'00').padStart(2,'0')+':'+(minute||'00')+':'+(second||'00')+'+08:00');
  if(!Number.isFinite(stamp)||new Date(stamp+8*3600000).toISOString().slice(0,10)!==date)return unavailable;
  return {published:stamp,preciseTime:hour!==undefined};
}
export function verifiedPreviewTime(payload:unknown,name:string,title:string,shownDate:string):string|undefined{
  const data=(payload as {errCode?:number;data?:{authorInfo?:{nickname?:string};feedInfo?:{description?:string;createtime?:number}}}|null);
  const feed=data?.data?.feedInfo;
  if(data?.errCode!==0||data.data?.authorInfo?.nickname!==name||typeof feed?.description!=='string'||feed.description.trim().slice(0,400)!==title)return;
  const seconds=feed.createtime,day=publicPublishTime(shownDate).published;
  if(typeof seconds!=='number'||!Number.isSafeInteger(seconds)||seconds<1262304000||seconds*1000>Date.now()||day===null)return;
  const ms=seconds*1000;
  if(ms<day||ms>=day+86400000)return;
  return new Date(ms).toISOString();
}
export interface PublicRef {key:string;url:string;title?:string;shareUrl?:string;published?:number;preciseTime?:boolean;publicationTime?:KuaishouPublishTime;attempted?:number;detailCheckedAt?:number;firstSeen?:number;priority?:boolean;explicit?:boolean}
export function needsKuaishouDetailMigration(source:TeamSource){
  if(source.platform!=='kuaishou'||source.scope!=='public'||source.pendingDetails!==undefined)return false;
  const profile=publicLink(source.profile??'');
  return profile?.kind==='profile'&&new URL(profile.url).hostname==='live.kuaishou.com'&&
    !!source.refs?.some(ref=>ref.published==null&&!ref.publicationTime);
}
export function mergeRefs(previous:PublicRef[],incoming:PublicRef[]):PublicRef[]{
  const map=new Map(previous.map(v=>[v.key,{...v}]));
  for(const v of incoming){
    const prev=map.get(v.key);
    const title=prev?.title&&(!v.title||v.title==='快手作品 '+v.key)?prev.title:v.title;
    const date=publicationFields(v,prev);
    map.set(v.key,{...prev,...v,title,...date,published:date.published??undefined,firstSeen:prev?.firstSeen??v.firstSeen,
      detailCheckedAt:Math.max(prev?.detailCheckedAt||0,v.detailCheckedAt||0)||undefined,attempted:Math.max(prev?.attempted||0,v.attempted||0)||undefined});
  }
  return [...map.values()];
}
export function dueWorks(refs:PublicRef[],limit=6):PublicRef[] {
  // Split the budget so a busy colleague's earlier works still get a turn.
  const chosen=refs.filter(r=>r.priority).slice(0,limit);
  const extra=limit-chosen.length;
  const fresh=refs.filter(r=>!r.priority&&!r.attempted).sort((a,b)=>(b.firstSeen||0)-(a.firstSeen||0));
  const known=refs.filter(r=>!r.priority&&r.attempted).sort((a,b)=>a.attempted!-b.attempted!);
  const reserve=Math.min(known.length,Math.floor(extra/2));
  const first=fresh.slice(0,extra-reserve);
  return chosen.concat(first,known.slice(0,extra-first.length));
}

export function selectPublicBatch(refs:PublicRef[],captureKeys:string[],backfill:boolean,limit=6) {
  const byKey=new Map(refs.map(ref=>[ref.key,ref]));
  const priority:PublicRef[]=[];
  for(const key of captureKeys){
    const ref=byKey.get(key);
    if(ref){priority.push(ref);byKey.delete(key)}
    if(priority.length===limit)return priority;
  }
  const ordinary=[...byKey.values()].filter(ref=>!backfill||!ref.attempted);
  return priority.concat(dueWorks(ordinary,limit-priority.length));
}
