import {BrowserWindow,session} from 'electron';
import {setTimeout as pause} from 'node:timers/promises';
import {mergeRefs,parsePublicInput,publicLink,publicPublishTime,publicSite,samePublicWork,selectPublicBatch,visibleCount} from '../shared/public-team';
import type {PublicLink,PublicRef} from '../shared/public-team';
import type {Metric,Observation,TeamPlatform,TeamRead,TeamSource} from '../shared/team-stats';
import {readTeamPage,scrollTeamGrid} from './team-public-page';
import {selectRecentProfileDate} from './team-profile-date';
import {watchPublicPageData,readKnownKuaishouWorks,readKuaishouList,collectKuaishouCards} from './team-public-guest';
import {scanKuaishouProfile} from './team-kuaishou-profile';
import {readKuaishouDetail} from './team-kuaishou-detail';
import {verifiedPreviewTime} from '../shared/public-team';
import {mayCheckRef,recentPublication,teamLookback} from '../shared/team-window';
type Page=ReturnType<typeof readTeamPage>;
export interface ResolvedPublic {profile:PublicLink;seed?:PublicRef;nickname?:string;single?:TeamRead}
class PublicPageIssue extends Error {
  constructor(message:string,readonly workKey?:string){super(message)}
}
export const issueWorkKey=(e:unknown)=>e instanceof PublicPageIssue?e.workKey:undefined;
export function publicIssueText(error:unknown){
  return error instanceof PublicPageIssue?error.message:'公开页面暂时无法打开，助手会在下轮重新检查';
}
const noteFor=(p:TeamPlatform)=>p==='weixin'?'此视频号链接未展示可在电脑浏览的公开作品列表':'主页未展示可核实的作品列表';
function ownerOf(page:Page,platform:TeamPlatform){
  const ids=new Map<string,PublicLink>();
  for(const href of page.ownerUrls){const p=publicLink(href);if(p?.platform===platform&&p.kind==='profile')ids.set(p.key,p)}
  return ids.size===1?[...ids.values()][0]:undefined;
}
function rowsFromPage(page:Page,profile:PublicLink,ref:PublicRef):Observation|undefined{
  const actual=publicLink(page.canon),owner=ownerOf(page,profile.platform);
  if(!actual||actual.kind!=='work'||actual.platform!==profile.platform||actual.key!==ref.key||owner?.key!==profile.key||!page.title)return;
  return observation(page,ref);
}
function observation(page:Page,ref:PublicRef):Observation|undefined{
  if(!page.title)return;
  const counts:Observation['counts']={likes:null,comments:null,favorites:null,shares:null,plays:null};
  const approximate:Metric[]=[];
  for(const [key,raw] of Object.entries(page.measured)){
    const point=visibleCount(raw);if(!point)continue;
    counts[key as Metric]=point.value;if(point.approx)approximate.push(key as Metric);
  }
  const time=publicPublishTime(page.time);
  if(time.published===null&&!Object.values(counts).some(v=>typeof v==='number'))return;
  return {key:ref.key,title:page.title,...time,sampledAt:Date.now(),counts,approximate};
}
function makeVisitor(platform:TeamPlatform,viewerId?:string){
  if(viewerId&&platform!=='douyin'&&platform!=='kuaishou')throw Error('此平台尚未接入公开主页查看账号');
  const se=viewerId?session.fromPartition('persist:account-'+viewerId):session.fromPartition('team-public-'+platform,{cache:false});
  if(!viewerId){
  se.setPermissionRequestHandler((_wc,_permission,done)=>done(false));
  se.setPermissionCheckHandler(()=>false);
  se.webRequest.onBeforeRequest((details,done)=>done({cancel:details.resourceType==='mainFrame'&&publicSite(details.url)!==platform}));
  if(se.listenerCount('will-download')===0)se.on('will-download',event=>event.preventDefault());
  }
  const w=new BrowserWindow({show:false,width:1440,height:940,webPreferences:{session:se,sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false,devTools:false}});
  w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  w.webContents.on('will-attach-webview',event=>event.preventDefault());
  w.webContents.on('will-navigate',(event,url)=>{if(publicSite(url)!==platform)event.preventDefault()});
  w.webContents.on('will-redirect',(event,url,_inPlace,main)=>{if(main&&publicSite(url)!==platform)event.preventDefault()});
  w.webContents.setAudioMuted(true);
  return w;
}
async function read(w:BrowserWindow,p:TeamPlatform){
  return await w.webContents.executeJavaScript('('+readTeamPage.toString()+')('+JSON.stringify(p)+')') as Page;
}
function profileNotice(page:Page){
  return page.challenge || (!!page.notice && !/评论|私信/.test(page.notice));
}
async function loadPage(w:BrowserWindow,url:string){
  let timeout:ReturnType<typeof setTimeout>|undefined;
  try{
    await Promise.race([w.loadURL(url),new Promise<never>((_,reject)=>{timeout=setTimeout(()=>{if(!w.isDestroyed())w.webContents.stop();reject(Error('公开页面加载超时'))},15000)})]);
  }finally{clearTimeout(timeout)}
}
async function inspectKuaishouWork(w:BrowserWindow,owner:string,key:string):Promise<ReturnType<typeof readKuaishouDetail>>{
  const url=publicLink('https://www.kuaishou.com/short-video/'+key);
  if(url?.kind!=='work'||url.key!==key)return {status:'unavailable'};
  try{
    await loadPage(w,url.url);
    const script='('+readKuaishouDetail.toString()+')('+JSON.stringify(owner)+','+JSON.stringify(key)+')';
    for(let attempt=0;attempt<10&&!w.isDestroyed();attempt++){
      const detail=await w.webContents.executeJavaScript(script) as ReturnType<typeof readKuaishouDetail>;
      if(detail.status!=='unavailable')return detail;
      await pause(350);
    }
  }catch(error){if(w.isDestroyed())throw error}
  return {status:'unavailable'};
}
async function navigate(w:BrowserWindow,link:PublicLink){
  await loadPage(w,link.url);
  const started=Date.now(),until=started+10500;
  let page:Page;
  do{
    page=await read(w,link.platform);
    if(publicSite(page.canon)!==link.platform)throw Error('链接没有打开同一平台的公开页面');
    const actual=publicLink(page.canon);
    if(page.challenge)break;
    if(actual?.kind==='profile'){
      if(page.zero||page.liveCards||page.cards.length)break;
    }else if(page.title&&(page.ownerUrls.length||page.ownerName)&&Object.keys(page.measured).length)break;
    // A footer asking viewers to log in to comment may render before the public counters.
    if(profileNotice(page)&&Date.now()-started>=1500)break;
    await pause(350);
  }while(Date.now()<until&&!w.isDestroyed());
  return page;
}
async function readHomepage(w:BrowserWindow,profile:PublicLink,known:PublicRef[],viewerName?:string,authorName=''){
  let listed=false,listNote=noteFor(profile.platform),nickname='',blocked=false,total:number|null=null;
  const found=new Map<string,PublicRef>();
  const dates=new Map(known.map(ref=>[ref.key,ref.published]));
  function addCards(page:Page){
    const added:PublicRef[]=[];
    const owner=publicLink(page.canon);
    if(owner?.kind!=='profile'||owner.platform!==profile.platform||owner.key!==profile.key)return added;
    for(const card of page.cards){
      const work=publicLink(card.url);
      if(work?.kind!=='work'||work.platform!==profile.platform)continue;
      const previous=found.get(work.key);
      const ref={key:work.key,url:work.url,title:card.title||previous?.title,
        published:publicPublishTime(card.time||'').published??previous?.published??dates.get(work.key)};
      if(!previous)added.push(ref);
      found.set(work.key,ref);
    }
    return added;
  }
      try{
        let page=await navigate(w,profile);
        const actual=publicLink(page.canon);
        if(actual?.kind==='profile'&&actual.platform===profile.platform&&actual.key===profile.key){
          nickname=page.heading;total=page.total;
          for(let depth=0;depth<5;depth++){
            const added=addCards(page);
            if(depth>0&&added.length&&added.every(ref=>ref.published!=null&&ref.published<Date.now()-teamLookback))break;
            if(profileNotice(page)||!page.urls.length||depth===4)break;
            const prev=page.urls.join('\n');
            await w.webContents.executeJavaScript('('+scrollTeamGrid.toString()+')('+JSON.stringify(profile.platform)+')');
            for(let i=0;i<4;i++){await pause(500);page=await read(w,profile.platform);if(page.urls.join('\n')!==prev||profileNotice(page))break;}
            if(page.urls.join('\n')===prev)break;
          }
          const originalSize=found.size;
          let range:string|undefined;
          if(profile.platform==='douyin'&&viewerName&&!profileNotice(page)&&!w.isDestroyed()){
            try{
              range=await selectRecentProfileDate(w.webContents,profile.url,viewerName,authorName||nickname);
              if(range){
                let last='',stable=0;
                for(let pass=0;pass<8&&!w.isDestroyed();pass++){
                  await pause(500);
                  const current=await read(w,profile.platform);
                  if(profileNotice(current)){page=current;break}
                  if(current.heading!==nickname)continue;
                  const before=found.size;
                  addCards(current);
                  const signature=current.urls.join('\n');
                  stable=signature&&signature===last?stable+1:0;
                  last=signature;
                  if(found.size>before||stable>=2&&found.size>originalSize)page=current;
                  if(stable>=2&&found.size>originalSize)break;
                }
              }
            }catch{/* A missing or changing date control leaves the original list available. */}
          }
          listed=found.size>0||page.zero;
          listNote=found.size?'主页本轮发现 '+found.size+' 条公开作品':page.zero?'主页显示暂无公开作品':(page.notice||listNote);
          if(range&&found.size>originalSize)listNote+='。日期筛选「'+range+'」另列出 '+(found.size-originalSize)+' 条';
          if(found.size&&profileNotice(page))listNote+='。'+page.notice;
          blocked=page.challenge;
        }
      }catch{listNote='主页暂未加载成功，将在下轮重试'}
  return {listed,listNote,nickname,blocked,total,refs:[...found.values()]};
}
export class PublicTeamReader {
  private jobs=new Map<BrowserWindow,string>();
  private profiles=new Map<string,BrowserWindow>();
  private stopped=false;
  private async visit<T>(id:string,p:TeamPlatform,run:(w:BrowserWindow)=>Promise<T>,viewerId?:string){
    if(this.stopped)throw Error('助手正在退出');
    const w=makeVisitor(p,viewerId);this.jobs.set(w,id);
    const wc=w.webContents;
    let rejectPage!:(error:Error)=>void;
    const ended=new Promise<never>((_,reject)=>{rejectPage=reject});
    const stop=()=>rejectPage(new Error('公开页面已关闭或停止响应'));
    wc.once('render-process-gone',stop);w.once('closed',stop);w.once('unresponsive',stop);
    const timer=setTimeout(stop,6*60000);
    try{return await Promise.race([run(w),ended])}finally{
      clearTimeout(timer);wc.removeListener('render-process-gone',stop);w.removeListener('closed',stop);w.removeListener('unresponsive',stop);
      this.jobs.delete(w);if(!w.isDestroyed())w.destroy();
    }
  }
  async openProfile(source:TeamSource,viewerId:string,onClosed:()=>void){
    const profile=publicLink(source.profile||'');
    if(this.stopped||!viewerId||source.scope!=='public'||profile?.kind!=='profile'||source.platform!==profile.platform||
      (profile.platform!=='douyin'&&profile.platform!=='kuaishou'))throw Error('请选择已登记的公开主页和同平台查看账号');
    const prior=this.profiles.get(source.id);
    if(prior&&!prior.isDestroyed()){prior.show();prior.focus();return}
    const win=makeVisitor(profile.platform,viewerId);
    this.profiles.set(source.id,win);
    win.on('closed',()=>{
      if(this.profiles.get(source.id)!==win)return;
      this.profiles.delete(source.id);
      if(!this.stopped)onClosed();
    });
    win.show();
    try{await win.loadURL(profile.platform==='kuaishou'?'https://www.kuaishou.com/profile/'+profile.key:profile.url)}
    catch(error){
      if(this.profiles.get(source.id)===win){this.profiles.delete(source.id);if(!win.isDestroyed())win.destroy();throw error}
    }
  }
  closeProfile(id:string){
    const win=this.profiles.get(id);
    this.profiles.delete(id);
    if(win&&!win.isDestroyed())win.destroy();
  }
  cancel(id:string,includeProfile=true){if(includeProfile)this.closeProfile(id);for(const [w,owner] of this.jobs)if(owner===id&&!w.isDestroyed())w.destroy()}
  stop(){this.stopped=true;for(const id of this.profiles.keys())this.closeProfile(id);for(const w of this.jobs.keys())if(!w.isDestroyed())w.destroy()}
  async resolve(raw:string,jobId='enroll'):Promise<ResolvedPublic>{
    const input=parsePublicInput(raw);
    if(input.kind==='profile')return {profile:input};
    return this.visit(jobId,input.platform,async w=>{
      const watch=input.platform==='weixin'?watchPublicPageData(w,input):undefined;
      let data:Page;
      try{
        data=await navigate(w,input);
        if(watch&&data.title&&data.ownerName){
          data.time=verifiedPreviewTime(await watch.result(),data.ownerName,data.title,data.time)??data.time;
        }
      }finally{watch?.close()}
      const actual=publicLink(data.canon);
      const authorHome=(p:PublicLink)=>p.platform==='kuaishou'?parsePublicInput('https://live.kuaishou.com/profile/'+p.key):p;
      if(actual?.kind==='profile'&&actual.platform===input.platform)return {profile:authorHome(actual),nickname:data.heading};
      const landedWork=actual&&samePublicWork(input,actual)?actual.key:undefined;
      if(data.notice&&!data.title)throw new PublicPageIssue(data.notice,landedWork);
      const owner=ownerOf(data,input.platform);
      if(actual&&samePublicWork(input,actual)){
        const ref:PublicRef={key:actual.key,url:actual.url,title:data.title||undefined,explicit:true,published:publicPublishTime(data.time).published??undefined,firstSeen:Date.now()};
        if(owner&&data.title)return {profile:authorHome(owner),seed:{...ref,priority:true,...(input.kind==='share'?{shareUrl:input.url}:{})},nickname:data.ownerName};
        // A public work preview identifies this work only. Nicknames are never an account key.
        if(input.platform==='weixin'&&actual.url.startsWith('https://channels.weixin.qq.com/finder-preview/pages/sph?')&&data.ownerName&&!data.challenge&&!data.notice){
          const row=observation(data,ref);
          if(row){
            const now=row.sampledAt!;
            const measured=Object.values(row.counts).some(n=>n!=null);
            const single:TeamRead={rows:[row],status:'partial',note:measured?'已读取这条作品的公开数字，点赞按拇指计':'已识别这条作品，网页暂未显示公开数字',
              publicCheck:{tracking:'single',nickname:data.ownerName,refs:[{...ref,attempted:now}],listed:false,listNote:'仅跟踪这条作品。网页未提供可浏览的作者主页，无法自动发现新视频'}};
            return {profile:input,seed:ref,nickname:data.ownerName,single};
          }
        }
      }
      throw new PublicPageIssue(data.notice||'作品分享页未显示可核对的作者主页，请从同事的个人主页复制分享链接',landedWork);
    });
  }
  async read(source:TeamSource,viewerId?:string,backfill=false,captureKeys:string[]=[],viewerName?:string,record?:import('./team-public-guest').RecordObservation):Promise<TeamRead>{
    const profile=publicLink(source.profile||'');
    if(!profile||profile.kind!=='profile'||profile.platform!==source.platform)throw Error('已保存的主页链接暂不能识别');
    if(profile.platform==='kuaishou'&&viewerId&&viewerName){
      return this.visit(source.id,'kuaishou',async w=>{
        const readDetail=(owner:string,key:string)=>inspectKuaishouWork(w,owner,key);
        if(backfill&&source.listedAt){
          const known=await readKnownKuaishouWorks(source,profile,Date.now(),readDetail,record);
          if(known?.publicCheck){known.publicCheck.backfill=true;return known}
        }
        const asCard=(card:import('./team-kuaishou-profile').FoundCard)=>({
          name:'',caption:card.title,detail:card.detail,row:{
            key:card.key,title:card.title||'快手作品 '+card.key,published:null,preciseTime:false,sampledAt:card.observedAt??Date.now(),
            counts:{likes:card.likes??null,comments:null,favorites:null,shares:null,plays:null},
            approximate:card.approximateLikes?['likes' as const]:[]
          }
        });
        const list=await scanKuaishouProfile(w,profile.key,viewerName,source.publicNickname||'',record?async card=>{
          if(publicLink(card.url)?.key===card.key)await collectKuaishouCards(source,profile,[asCard(card)],true,[],Date.now(),undefined,{record});
        }:undefined);
        if(!list.listed||list.blocked&&!list.cards.length){
          return {rows:[],status:'partial',note:list.note,publicCheck:{listed:false,refs:[],limited:true,blocked:true,listNote:list.note}};
        }
        const at=Date.now();
        const cards=list.cards.filter(card=>{
          const link=publicLink(card.url);
          return link?.kind==='work'&&link.platform==='kuaishou'&&link.key===card.key;
        }).map(asCard);
        const result=await collectKuaishouCards(source,profile,cards,!list.complete||list.blocked,captureKeys,at,
          list.blocked?undefined:readDetail,{refreshRecent:true,record});
        if(result.publicCheck){
          result.publicCheck.listNote=list.note;
          if(list.blocked)result.publicCheck.blocked=true;
        }
        return result;
      },viewerId);
    }
    return this.visit(source.id,profile.platform,async w=>{
      if(profile.platform==='kuaishou'&&new URL(profile.url).hostname==='live.kuaishou.com'){
        const watch=watchPublicPageData(w,profile);
        let page:Page,payload:unknown;
        try{
          page=await navigate(w,profile);
          const actual=publicLink(page.canon);
          if(actual?.kind==='profile'&&actual.platform===profile.platform&&actual.key===profile.key&&page.liveCards>0&&!page.challenge)payload=await watch.result();
        }finally{watch.close()}
        const readDetail=(owner:string,key:string)=>inspectKuaishouWork(w,owner,key);
        const at=Date.now();
        let result=payload?await readKuaishouList(source,profile,payload,page.liveCards,page.guestLimit,captureKeys,at,readDetail,record):undefined;
        if(!result&&!page.challenge&&!page.zero&&publicLink(page.canon)?.key===profile.key)
          result=await readKnownKuaishouWorks(source,profile,at,readDetail,record);
        if(result)return result;
        return {rows:[],status:page.zero?'ready':'error',note:page.zero?'当前没有公开作品':'已保留现有作品，下轮自动重试',publicCheck:{listed:page.zero,refs:[],blocked:true,listNote:page.notice||(page.zero?'主页显示暂无公开作品':'本次未能核对主页作品的作者和编号')}};
      }
      let list=backfill?{listed:!!source.listedAt&&source.listedAt===source.lastListCheck,listNote:source.listNote||'',nickname:'',blocked:false,total:null,refs:[] as PublicRef[]}:await readHomepage(w,profile,source.refs??[]);
      const present=new Set(list.refs.map(v=>v.key));
      const incomplete=!list.listed||/登录后.*作品/.test(list.listNote)||(list.total!==null&&list.total>list.refs.length)||(source.refs||[]).some(v=>v.explicit&&!present.has(v.key));
      if(!backfill&&incomplete&&!list.blocked&&profile.platform==='douyin'&&viewerId&&!w.isDestroyed()){
        const signed=await this.visit(source.id,'douyin',v=>readHomepage(v,profile,source.refs??[],viewerName,source.publicNickname),viewerId);
        list={...list,total:list.total??signed.total,listed:list.listed||signed.listed,blocked:list.blocked||signed.blocked,nickname:list.nickname||signed.nickname,
          listNote:'访客 · '+list.listNote+'。本机抖音账号 · '+signed.listNote,
          // Check the selected viewer's on-screen order first. Guest cards can all predate a newly listed work.
          refs:mergeRefs(signed.refs,list.refs)};
      }
      const {listed,listNote,nickname,blocked}=list;
      const visibleKeys=new Set(list.refs.map(ref=>ref.key));
      const limited=backfill?!!source.listLimited:listed&&(
        (list.total!==null && visibleKeys.size<list.total) || /登录后查看更多作品/.test(listNote) ||
        (source.refs||[]).some(ref=>ref.explicit&&!visibleKeys.has(ref.key))
      );
      const coverage=!backfill&&limited&&list.total!==null?'。网页列出 '+visibleKeys.size+' 条，主页标示 '+list.total+' 条':'';
      const prior=new Map(source.refs?.map(v=>[v.key,v]));
      const seenAt=Date.now();
      const refs=mergeRefs(source.refs||[],list.refs.map(v=>({...v,firstSeen:prior.get(v.key)?.firstSeen??prior.get(v.key)?.attempted??seenAt})))
        .map(ref=>({...ref,firstSeen:ref.firstSeen??ref.attempted??seenAt}));
      const rows:Observation[]=[], attempted:PublicRef[]=[];
      let failures=0,lastIssue='',detailBlocked=false;
      const unseen=list.refs.filter(ref=>!prior.get(ref.key)?.attempted&&mayCheckRef(ref,seenAt))
        .sort((a,b)=>(b.published??0)-(a.published??0));
      const priority=[...new Set([...unseen.map(ref=>ref.key),...captureKeys])];
      for(const ref of blocked?[]:selectPublicBatch(refs.filter(ref=>mayCheckRef(ref,seenAt)),priority,backfill)){
        if(w.isDestroyed())throw Error('检查已结束');
        const work=publicLink(ref.url);
        if(!work||work.kind!=='work'||work.platform!==profile.platform||work.key!==ref.key)continue;
        try{
          const page=await navigate(w,work),row=rowsFromPage(page,profile,ref);
          if(row?.published!=null)ref.published=row.published;
          if(row&&recentPublication(row.published??ref.published,Date.now())){
            rows.push(row);
            await record?.(row,{...ref,title:row.title,attempted:Date.now()});
          }
          if(!row||!Object.values(row.counts).some(n=>n!=null)){failures++;lastIssue=page.notice||'未能核对作品作者或公开计数'}
          if(page.challenge){detailBlocked=true;attempted.push({...ref,priority:false,attempted:Date.now()});break}
        }catch{failures++;lastIssue='作品页暂时无法打开'}
        attempted.push({...ref,priority:false,attempted:Date.now()});
      }
      let note=rows.length?'本轮更新 '+rows.length+' 条作品':listed&&refs.length===0?'当前没有公开作品':'本轮未取得新的作品数字';
      if(failures)note+='。'+lastIssue;
      const tracked=mergeRefs(refs,attempted),queued=tracked.filter(v=>!v.attempted&&mayCheckRef(v,seenAt)).length;
      if(queued)note+='。还有 '+queued+' 条等待读取数字';
      return {rows,status:listed&&!limited&&!failures&&!blocked&&!queued?'ready':rows.length||listed?'partial':'error',note,
        publicCheck:{refs:tracked,listedKeys:[...visibleKeys],listed,limited,listNote:listNote+coverage,nickname,backfill,blocked:blocked||detailBlocked}};
    });
  }
}
