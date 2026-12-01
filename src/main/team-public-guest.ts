import type {BrowserWindow} from 'electron';
import {setTimeout as pause} from 'node:timers/promises';
import {kuaishouProfileCards} from '../shared/kuaishou-public';
import {recentPublicationRecord,teamLookback} from '../shared/team-window';
import {parseKuaishouAuthorTime} from '../shared/kuaishou-time';
import type {readKuaishouDetail} from './team-kuaishou-detail';
import {publicLink,samePublicWork} from '../shared/public-team';
import type {PublicLink,PublicRef} from '../shared/public-team';
import type {TeamRead,TeamSource} from '../shared/team-stats';

// Observe only public data loaded by the guest page itself, scoped to the registered author or share.
export function watchPublicPageData(w:BrowserWindow,profile:PublicLink){
  const weixin=profile.platform==='weixin';
  const route=weixin?'https://channels.weixin.qq.com/finder-preview/api/feed/get_feed_info':'https://live.kuaishou.com/live_api/profile/public';
  const client=w.webContents.debugger;
  const pending=new Set<string>();
  let finish:(value:unknown)=>void=()=>{},attached=false,closed=false;
  const list=new Promise<unknown>(resolve=>{finish=resolve});
  const onProfile=()=>{
    if(closed||w.isDestroyed())return false;
    try{
      const u=new URL(w.webContents.getURL());
      if(!weixin)return profile.platform==='kuaishou'&&u.origin==='https://live.kuaishou.com'&&u.pathname.replace(/\/$/,'')==='/profile/'+profile.key;
      const link=publicLink(u.href);
      return !!link&&samePublicWork(profile,link)&&u.origin==='https://channels.weixin.qq.com'&&u.pathname==='/finder-preview/pages/sph';
    }catch{return false}
  };
  const handler=(_e:Electron.Event,method:string,params:Record<string,any>)=>{
    if(method==='Network.responseReceived'&&onProfile()){
      const response=params.response;
      if(response?.status>=200&&response.status<300&&['XHR','Fetch'].includes(params.type)&&typeof response.url==='string'&&
        response.url.split('?')[0]===route)pending.add(params.requestId);
    }else if(method==='Network.loadingFailed')pending.delete(params.requestId);
    else if(method==='Network.loadingFinished'&&pending.delete(params.requestId)&&onProfile()&&params.encodedDataLength<=2_000_000){
      void client.sendCommand('Network.getResponseBody',{requestId:params.requestId}).then(bytes=>{
        if(!onProfile()||typeof bytes.body!=='string'||bytes.body.length>4_000_000)return;
        const value=JSON.parse(bytes.base64Encoded?Buffer.from(bytes.body,'base64').toString('utf8'):bytes.body);
        if(weixin?value?.errCode===0&&value?.data?.feedInfo:value?.data?.result===1&&Array.isArray(value.data.list))finish(value);
      }).catch(()=>{});
    }
  };
  try{
    client.attach('1.3');attached=true;client.on('message',handler);
    // A new BrowserWindow gets its renderer during the first navigation.
    void client.sendCommand('Network.enable').catch(()=>finish(undefined));
  }catch{finish(undefined)}
  return {
    result:()=>Promise.race([list,pause(2600).then(()=>undefined)]),
    close(){closed=true;finish(undefined);pending.clear();client.removeListener('message',handler);if(attached&&client.isAttached())client.detach()}
  };
}

export type RecordObservation=(row:TeamRead['rows'][number],ref:PublicRef)=>Promise<void>;
type ReadDetail=(owner:string,work:string)=>Promise<ReturnType<typeof readKuaishouDetail>>;
type ProfileCard=ReturnType<typeof kuaishouProfileCards>[number] & {detail?:ReturnType<typeof readKuaishouDetail>};
function applyKuaishouDetail(row:ProfileCard['row'],detail:ReturnType<typeof readKuaishouDetail>,observedAt:number){
  if(detail.title)row.title=detail.title;
  const when=detail.rawDate&&parseKuaishouAuthorTime(detail.rawDate,observedAt);
  if(when){row.publicationTime=when;row.published=when.published;row.preciseTime=when.kind==='exact'}
  if(detail.counts)for(const [key,value] of Object.entries(detail.counts)){
    const metric=key as keyof typeof row.counts;
    if(row.counts[metric]==null&&typeof value==='number'&&Number.isFinite(value)){
      row.counts[metric]=value;
      if(detail.approximate?.includes(metric))row.approximate.push(metric);
    }
  }
}
export async function readKuaishouList(source:TeamSource,profile:PublicLink,payload:unknown,visibleCards:number,limited:boolean,captureKeys:string[],at:number,
  readDetail?:ReadDetail,record?:RecordObservation):Promise<TeamRead|undefined>{
  const cards=kuaishouProfileCards(payload,profile.key,visibleCards,at);
  if(!cards.length)return;
  return collectKuaishouCards(source,profile,cards,limited||cards.length<visibleCards,captureKeys,at,readDetail,{record});
}

export async function readKnownKuaishouWorks(source:TeamSource,profile:PublicLink,at:number,readDetail:ReadDetail,record?:RecordObservation){
  if(!source.listedAt)return;
  const cards:ReturnType<typeof kuaishouProfileCards>=[];
  for(const ref of source.refs||[]){
    const link=publicLink(ref.url);
    if(link?.platform!=='kuaishou'||link.kind!=='work'||link.key!==ref.key)continue;
    cards.push({caption:'',name:'',row:{key:ref.key,title:ref.title||'快手作品 '+ref.key,published:null,preciseTime:false,
      sampledAt:at,counts:{likes:null,comments:null,plays:null,favorites:null,shares:null},approximate:[]}});
  }
  if(!cards.length)return;
  return collectKuaishouCards(source,profile,cards,true,[],at,readDetail,{cachedOnly:true,record});
}

export async function collectKuaishouCards(source:TeamSource,profile:PublicLink,input:ProfileCard[],
  limited:boolean,captureKeys:string[],at:number,readDetail?:ReadDetail,options:{cachedOnly?:boolean;refreshRecent?:boolean;record?:RecordObservation}={}):Promise<TeamRead>{
  const {cachedOnly,refreshRecent}=options;
  const byKey=new Map<string,ProfileCard>();
  for(const card of input){
    const previous=byKey.get(card.row.key);
    if(!previous||(card.row.sampledAt??at)>=(previous.row.sampledAt??at))byKey.set(card.row.key,card);
  }
  const cards=[...byKey.values()];
  const refs:PublicRef[]=[],seen=new Set<string>(),names=new Set<string>();
  const prior=new Map((source.refs||[]).map(r=>[r.key,r]));
  const checked=new Map<string,number>(),verified=new Set<string>();
  for(const {row,detail} of cards)if(detail?.status==='ready'){
    const observed=row.sampledAt??at;
    checked.set(row.key,observed);
    verified.add(row.key);
    applyKuaishouDetail(row,detail,observed);
  }
  const record=async(row:ProfileCard['row'])=>{
    if(!options.record)return;
    const previous=prior.get(row.key);
    const sample={...row,publicationTime:row.publicationTime??previous?.publicationTime,published:row.published??previous?.published??null};
    if(recentPublicationRecord(sample,Date.now()))await options.record(sample,{key:row.key,url:'https://www.kuaishou.com/short-video/'+row.key,title:row.title,published:sample.published??undefined,publicationTime:sample.publicationTime,firstSeen:previous?.firstSeen??at,detailCheckedAt:checked.get(row.key)});
  };
  for(const {row} of cards)if(!cachedOnly||verified.has(row.key))await record(row);
  const needsDate=cards.filter(({row})=>{
    if(verified.has(row.key))return false;
    const previous=prior.get(row.key);
    if((cachedOnly||refreshRecent)&&previous&&recentPublicationRecord(previous,at))return !previous.detailCheckedAt||at-previous.detailCheckedAt>=30*60000;
    return row.published==null && previous?.published==null && !previous?.publicationTime &&
      (previous?.firstSeen??at)>=at-teamLookback && (!previous?.detailCheckedAt||at-previous.detailCheckedAt>=2*3600000);
  });
  // Newly appearing cards get the first batch, including after upgrading a source with undated older cards.
  needsDate.sort((a,b)=>Number(prior.has(a.row.key))-Number(prior.has(b.row.key)));
  let blocked=false;
  let attemptedDetails=0;
  if(readDetail)for(const {row} of needsDate.slice(0,6)){
    const detail=await readDetail(profile.key,row.key);
    const checkedAt=Date.now();
    checked.set(row.key,checkedAt);
    attemptedDetails++;
    if(detail.status==='blocked'){blocked=true;break}
    if(detail.status!=='ready')continue;
    verified.add(row.key);
    applyKuaishouDetail(row,detail,checkedAt);
    row.sampledAt=checkedAt;
    await record(row);
  }
  for(const {row,caption,name} of cards){
    seen.add(row.key);if(name)names.add(name);
    const previous=prior.get(row.key);
    if(!caption&&row.title==='快手作品 '+row.key&&previous?.title)row.title=previous.title;
    if(!row.publicationTime&&row.published==null)row.publicationTime=previous?.publicationTime;
    row.published??=previous?.published??null;
    refs.push({key:row.key,url:'https://www.kuaishou.com/short-video/'+row.key,title:row.title,published:row.published??undefined,
      publicationTime:row.publicationTime,detailCheckedAt:checked.get(row.key)??previous?.detailCheckedAt,
      firstSeen:previous?.firstSeen??previous?.attempted??at,attempted:cachedOnly&&!verified.has(row.key)?previous?.attempted:at,priority:false});
  }
  for(const key of captureKeys){
    const ref=prior.get(key);
    if(ref&&!seen.has(key))refs.push({...ref,attempted:at});
  }
  const undated=cards.filter(({row})=>row.published==null&&!row.publicationTime).length;
  const pendingDetails=!!readDetail&&!blocked&&needsDate.length>attemptedDetails;
  const recent=cards.map(card=>card.row).filter(row=>(!cachedOnly||verified.has(row.key))&&recentPublicationRecord(row,Date.now()));
  let note=cachedOnly?'本批核实 '+recent.length+' 条已记录作品属于近 5 天':'近 5 天可核实 '+recent.length+' 条作品';
  if(undated)note+='。另有 '+undated+' 条未核实发布时间';
  if(blocked)note+='。快手要求登录或验证，已暂停本轮详情检查';
  return {rows:recent,status:limited||undated||blocked?'partial':'ready',note,
    publicCheck:{listed:!cachedOnly,limited,listedKeys:cachedOnly?[]:[...seen],refs,nickname:names.size===1?[...names][0]:undefined,pendingDetails,blocked,
      listNote:cachedOnly?'本轮主页未列出可核实的作品，暂无法发现新作；已转查以前记录的公开作品页':
        '已识别作者主页，本轮发现 '+seen.size+' 条作品'+(limited?'。快手仅向访客展示部分作品':'')}};
}
