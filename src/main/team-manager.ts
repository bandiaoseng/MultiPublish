import {app,shell} from 'electron';
import {PublicTeamReader,publicIssueText,issueWorkKey} from './team-public-reader';
import {mergeRefs,needsKuaishouDetailMigration,parsePublicInput,publicInterval,publicLink} from '../shared/public-team';
import {randomUUID} from 'node:crypto';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {PersistentJsonStore} from './persistent-store';
import {acceptObservations,earliestFirstSample,findMaterial,freshTeamData,makeMaterials,materialIndex,parseTeamData} from '../shared/team-stats';
import {assignPost, removeProduction, saveProduction, type PostIdentity, type SaveProduction} from '../shared/team-production';
import {datedSource,mayCheckRef,publicationFields,recentPublicationRecord,recentRows} from '../shared/team-window';
import type {TeamConnect,TeamData,TeamInvite,TeamRead,TeamSource,TeamView,TeamViewerPlatform} from '../shared/team-stats';
import type {Account,PublishDraft} from '../shared/types';
import type {TeamServiceClient} from './team-service-client';

export async function listTeamFiles(folder:string):Promise<string[]> {
  if(!folder)return [];
  const files:string[]=[], dirs=[folder];
  while(dirs.length){
    const dir=dirs.pop()!;
    for(const entry of await fs.readdir(dir,{withFileTypes:true})){
      if(entry.isSymbolicLink()||entry.name.startsWith('.'))continue;
      const full=path.join(dir,entry.name);
      if(entry.isDirectory())dirs.push(full);
      else if(entry.isFile()&&/\.(mp4|mov|m4v|mkv|avi|webm)$/i.test(entry.name))files.push(full);
    }
  }
  return files;
}

export class TeamStatsManager {
  private store:PersistentJsonStore<TeamData>;
  private jobs=new Map<string,Promise<void>>();
  private controllers=new Map<string,AbortController>();
  private enrolling=new Set<string>();
  private removed=new Set<string>();
  private stopped=false;
  private refreshAfter=new Set<string>();
  private timer?:ReturnType<typeof setInterval>;
  private fileCache?:{folder:string;at:number;files:Promise<string[]>};
  constructor(private reader:TeamServiceClient, private drafts:()=>PublishDraft[],private changed:()=>void,private publicReader=new PublicTeamReader(),private accounts:()=>Account[]=()=>[]){
    this.store=new PersistentJsonStore({directory:app.getPath('userData'),fileName:'multipublish-team-stats.json',empty:freshTeamData(),parse:parseTeamData});
  }
  async load(){
    await this.store.load();await this.reader.load();
    const legacy=(s:TeamSource)=>s.scope==='public'&&s.platform!=='douyin'&&s.status==='error'&&!s.tracking&&!!s.checkedAt&&publicLink(s.profile||'')?.kind!=='profile';
    const reschedule=(s:TeamSource)=>legacy(s)||!!(s.checkedAt||s.lastListCheck)&&needsKuaishouDetailMigration(s);
    if(this.store.get().sources.some(reschedule))await this.store.update(d=>{
      for(const s of d.sources.filter(reschedule)){delete s.checkedAt;delete s.lastListCheck}
    });
  }
  private viewers(platform:TeamViewerPlatform='douyin'){
    return this.accounts().filter(a=>a.platform===platform&&
      (platform==='douyin'?a.loginStatus!=='logged_out':a.loginStatus==='logged_in')).map(({id,name})=>({id,name}));
  }
  private selectedViewer(source:TeamSource,data:TeamData){
    if(source.platform!=='douyin'&&source.platform!=='kuaishou')return;
    const id=source.platform==='douyin'?data.viewerAccountId:data.kuaishouViewerAccountId;
    return id?this.viewers(source.platform).find(a=>a.id===id):undefined;
  }
  async setViewer(id:string,platform:TeamViewerPlatform='douyin'){
    if(platform!=='douyin'&&platform!=='kuaishou')throw Error('请选择抖音或快手');
    if(typeof id!=='string'||(id&&!this.viewers(platform).some(a=>a.id===id)))throw Error('请选择本机已登录的同平台账号');
    const field=platform==='douyin'?'viewerAccountId':'kuaishouViewerAccountId';
    if(id===(this.store.get()[field]||''))return;
    await this.store.update(d=>{d[field]=id||undefined;for(const s of d.sources)if(s.scope==='public'&&s.platform===platform){delete s.checkedAt;delete s.lastListCheck}});
    for(const s of this.store.get().sources)if(s.scope==='public'&&s.platform===platform){
      if(this.jobs.has(s.id)){this.refreshAfter.add(s.id);this.publicReader.cancel(s.id)}
      else this.publicReader.closeProfile(s.id);
    }
    this.changed();this.tick(platform);
  }
  get():TeamView{
    const data=this.store.get(),now=Date.now();
    const allPosts=data.posts;
    const notes=new Map(data.sources.filter(s=>s.platform==='douyin').map(s=>[s.id,new Set(s.refs?.filter(r=>/\/note\/\d+/.test(r.url)).map(r=>r.key))]));
    data.posts=allPosts.filter(p=>!notes.get(p.sourceId)?.has(p.key)&&recentPublicationRecord(p,now));
    const keys=new Map<string,Set<string>>();
    for(const p of data.posts){
      const found=keys.get(p.sourceId);
      if(found)found.add(p.key);else keys.set(p.sourceId,new Set([p.key]));
    }
    for(const s of data.sources){
      if(!s.refs)continue;
      if(s.tracking==='single' && !keys.has(s.id) && datedSource(s,allPosts).refs?.some(ref=>(ref.published!=null||ref.publicationTime)&&!recentPublicationRecord(ref,now))){
        s.note='这条作品的发布时间未能核实在近 5 天内';
      }
      s.refs=s.refs.filter(ref=>keys.get(s.id)?.has(ref.key));
    }
    return {...data,viewers:this.viewers(),kuaishouViewers:this.viewers('kuaishou'),busy:[...new Set([...this.jobs.keys(),...this.enrolling])],service:this.reader.info()};
  }
  async saveProduction(input:SaveProduction){
    const id=randomUUID();
    await this.store.update(data=>{saveProduction(data,input,id,Date.now())});
    this.changed();
    return input.id??id;
  }
  async assignProduction(post:PostIdentity,id:string){
    await this.store.update(data=>assignPost(data,post,id));
    this.changed();
  }
  async removeProduction(id:string){
    await this.store.update(data=>removeProduction(data,id));
    this.changed();
  }
  async openWork(post:PostIdentity){
    const source=this.store.get().sources.find(s=>s.id===post?.sourceId);
    const ref=source?.refs?.find(r=>r.key===post.key);
    const link=ref&&publicLink(ref.url);
    if(!link||link.kind!=='work'||link.platform!==source?.platform||link.key!==post.key)throw Error('这条作品暂无可打开的公开链接');
    const shared=ref?.explicit&&ref.shareUrl?publicLink(ref.shareUrl):undefined;
    await shell.openExternal(shared?.kind==='share'&&shared.platform===link.platform?shared.url:link.url);
  }
  async openViewerProfile(id:string){
    const data=this.store.get(),source=data.sources.find(s=>s.id===id);
    if(!source||source.scope!=='public'||publicLink(source.profile??'')?.kind!=='profile')throw Error('请选择已登记的公开主页');
    const viewer=this.selectedViewer(source,data);
    if(!viewer)throw Error('请先选择用于查看这个平台公开主页的本机账号');
    await this.publicReader.openProfile(source,viewer.id,()=>{
      if(this.stopped||this.removed.has(id))return;
      if(this.jobs.has(id))this.refreshAfter.add(id);
      else void this.sync(id).catch(()=>{});
    });
  }
  async configure(address:string,key:string){
    await this.reader.configure(address,key,this.store.get().sources.some(s=>s.scope==='materials'));
    this.changed();this.tick();
  }
  start(){
    if(!this.timer&&!this.stopped){this.timer=setInterval(()=>this.tick(),15000);this.tick()}
  }
  private tick(onlyPlatform?:TeamViewerPlatform){
    if(this.stopped)return;
    const now=Date.now();
    const data=this.store.get();
    const due=data.sources.filter(s=>{
      if(onlyPlatform&&(s.scope!=='public'||s.platform!==onlyPlatform))return false;
      if(s.scope==='materials'&&!this.reader.info().usable)return false;
      if(s.status==='login'||this.jobs.has(s.id)||this.enrolling.has(s.id)||this.removed.has(s.id))return false;
      if(s.scope==='public'){
        const refs=datedSource(s,data.posts).refs??[];
        if(s.tracking==='single'&&refs.length&&refs.every(ref=>!mayCheckRef(ref,now)))return false;
        const lastList=s.lastListCheck??s.checkedAt;
        if(!lastList||now-lastList>=publicInterval)return true;
        if(s.holdBackfill)return false;
        if(s.platform==='kuaishou'&&s.pendingDetails)return true;
        return refs.some(r=>!r.attempted&&mayCheckRef(r,now));
      }
      const interval=s.status==='waiting'?30000:(s.status==='error'?10:30)*60000;
      return !s.checkedAt||now-s.checkedAt>=interval;
    }).sort((a,b)=>(a.checkedAt||0)-(b.checkedAt||0));
    for(const s of due){
      if(this.jobs.size>=2)break;
      const fill=s.scope==='public'&&!!s.lastListCheck&&!!s.checkedAt&&now-s.lastListCheck<publicInterval;
      void this.sync(s.id,fill).catch(()=>{});
    }
  }
  async setFolder(folder:string){
    if(folder && (!path.isAbsolute(folder)||path.parse(folder).root===folder))throw Error('请选择存放工作成片的具体文件夹');
    if(folder&&!(await fs.stat(folder)).isDirectory())throw Error('成片文件夹无效');
    this.fileCache=undefined;
    await this.store.update(d=>{d.folder=folder;for(const s of d.sources){delete s.checkedAt;delete s.lastListCheck}});
    this.changed();this.tick();
  }
  async add(input:TeamConnect){
    if(this.stopped)throw Error('助手正在退出');
    if(input?.scope==='public'){
      if(typeof input.name!=='string'||input.name.trim().length>60)throw Error('同事称呼限 60 字以内');
      const original=parsePublicInput(input.link);
      let resolved:Awaited<ReturnType<PublicTeamReader['resolve']>>,pending='',landedWork:string|undefined;
      try{resolved=await this.publicReader.resolve(input.link)}
      catch(error){resolved={profile:original};pending=publicIssueText(error);landedWork=issueWorkKey(error)}
      if(this.stopped)throw Error('助手正在退出');
      const profile=resolved.profile;
      let id='',needsCheck=false;
      await this.store.update(d=>{
        let source=d.sources.find(s=>s.scope==='public'&&s.platform===profile.platform&&publicLink(s.profile||'')?.kind===profile.kind&&publicLink(s.profile||'')?.key===profile.key);
        const exactWork=resolved.single?resolved.seed?.key:landedWork||(pending&&original.kind==='work'?original.key:undefined);
        if(!source&&exactWork){
          const owners=d.sources.filter(s=>s.scope==='public'&&s.platform===profile.platform&&s.refs?.some(ref=>ref.key===exactWork));
          if(owners.length===1)source=owners[0];
        }
        if(source&&profile.kind==='profile'&&profile.platform==='kuaishou'&&new URL(profile.url).hostname==='live.kuaishou.com'&&source.profile!==profile.url){
          source.profile=profile.url;needsCheck=true;
        }
        if(!source){
          source={id:randomUUID(),name:input.name.trim()||resolved.nickname||'待识别账号',autoName:!input.name.trim(),platform:profile.platform,scope:'public',profile:profile.url,refs:[],status:'waiting',note:'已登记，正在检查公开主页',skipped:0};
          if(pending){source.tracking='needsProfile';source.status='error';source.listNote=pending;source.note='可登记同事的个人主页。助手也会定时重试此链接';source.checkedAt=Date.now()}
          d.sources.push(source);needsCheck=!pending;
        }
        if(landedWork&&publicLink(source.profile||'')?.kind!=='profile')source.sharedWorkKey=landedWork;
        if(resolved.nickname)source.publicNickname=resolved.nickname.slice(0,60);
        if(source.autoName&&input.name.trim()){source.name=input.name.trim();source.autoName=false}
        id=source.id;
        if(resolved.seed&&(!source.refs?.some(v=>v.key===resolved.seed!.key&&v.explicit)||!d.posts.some(v=>v.sourceId===id&&v.key===resolved.seed!.key&&v.observed>0))){
          source.refs=mergeRefs(source.refs||[],[resolved.seed]);needsCheck=true;
        }
      });
      this.changed();
      if(resolved.single){
        const existing=this.store.get().sources.find(s=>s.id===id);
        if(existing&&publicLink(existing.profile||'')?.kind!=='profile')await this.persist(id,resolved.single,true);
        return id;
      }
      if(needsCheck){
        if(this.jobs.has(id))this.refreshAfter.add(id);
        else void this.sync(id).catch(()=>{});
      }
      return id;
    }
    if(input?.platform!=='kuaishou')throw Error('该平台尚未开放团队作品只读连接');
    if(!this.reader.info().usable)throw Error('请先配对已获批的快手数据服务');
    if(input.scope!=='materials'||typeof input.name!=='string'||!input.name.trim()||input.name.trim().length>60)throw Error('请填写同事或账号称呼');
    const s:TeamSource={id:randomUUID(),platform:'kuaishou',name:input.name.trim(),scope:'materials',status:'login',note:'等待同事手机授权作品数据',skipped:0};
    await this.store.update(d=>{d.sources.push(s)});this.changed();return s.id;
  }
  async rename(id:string,name:string){
    const alias=typeof name==='string'?name.trim():'';
    if(!alias||alias.length>60)throw Error('请填写 1 至 60 字的账号名称');
    await this.store.update(data=>{
      if(this.stopped)throw Error('助手正在退出');
      const source=data.sources.find(s=>s.id===id);
      if(!source||this.removed.has(id))throw Error('找不到这个统计账号');
      source.name=alias;
      source.autoName=false;
    });
    this.changed();
  }
  async authorize(id:string):Promise<TeamInvite>{
    const s=this.store.get().sources.find(s=>s.id===id);
    if(!s||s.scope==='public'||this.stopped||this.removed.has(id))throw Error('找不到这个统计账号');
    if(this.enrolling.has(id)||this.jobs.has(id))throw Error('正在检查这个账号，请稍后再试');
    this.enrolling.add(id);this.changed();
    try{
      const invite=await this.reader.authorize(s);
      if(this.stopped||this.removed.has(id))throw Error('连接已关闭');
      await this.store.update(d=>{const src=d.sources.find(v=>v.id===id);if(src){
        src.status='waiting';src.note='等待同事在快手授权页确认';src.inviteUntil=invite.expires;delete src.checkedAt;
      }});
      return invite;
    }finally{this.enrolling.delete(id);this.changed()}
  }
  inviteAction(id:string,action:'qr'|'copy'){return this.reader.showInvite(id,action)}
  async sync(id:string,backfill=false){
    if(this.stopped||this.removed.has(id)||this.enrolling.has(id))return;
    const existing=this.jobs.get(id);if(existing)return existing;
    const s=this.store.get().sources.find(s=>s.id===id);
    if(!s||s.status==='login')throw Error('请先由同事完成作品数据授权');
    const controller=new AbortController();
    const {signal}=controller;
    this.controllers.set(id,controller);
    const interrupted=new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
    const timer=setTimeout(()=>controller.abort(),6*60000);
    const run=(async()=>{
      await Promise.race([this.collect(s,backfill,signal),interrupted]);
      if(signal.aborted&&!this.stopped&&!this.removed.has(id)){
        if(s.scope==='public')this.publicReader.cancel(id,false);else this.reader.cancel(id);
        await this.persist(id,{rows:[],status:'partial',note:'检查超时，已保留本次读到的数据，下轮重试',publicCheck:s.scope==='public'?{refs:[],listed:false,blocked:true,listNote:'主页检查超时'}:undefined},false);
      }
    })();
    this.jobs.set(id,run);this.changed();
    try{await run}finally{
      clearTimeout(timer);this.controllers.delete(id);this.jobs.delete(id);this.changed();
      if(this.refreshAfter.delete(id)&&!this.stopped&&!this.removed.has(id))void this.sync(id).catch(()=>{});
    }
  }
  private async collect(s:TeamSource,backfill:boolean,signal:AbortSignal){
    let result:TeamRead;
    if(s.scope==='public'){
      s=datedSource(s,this.store.get().posts);
      if(s.tracking==='single'&&s.refs?.length&&s.refs.every(ref=>!mayCheckRef(ref,Date.now())))return;
      if(publicLink(s.profile||'')?.kind!=='profile'){
        try{
          const resolved=await this.publicReader.resolve(s.profile||'',s.id);
          if(signal.aborted||this.stopped||this.removed.has(s.id))return;
          if(resolved.single){await this.persist(s.id,resolved.single,true,signal);return}
          let canonicalId=s.id;
          await this.store.update(d=>{
            const pending=d.sources.find(x=>x.id===s.id);if(signal.aborted||!pending)return;
            const canonical=d.sources.find(x=>x.id!==s.id&&x.platform===s.platform&&x.scope==='public'&&publicLink(x.profile||'')?.kind==='profile'&&publicLink(x.profile||'')?.key===resolved.profile.key);
            const target=canonical||pending;canonicalId=target.id;target.profile=resolved.profile.url;
            if(target.autoName&&resolved.nickname)target.name=resolved.nickname;
            target.refs=mergeRefs(mergeRefs(target.refs||[],pending.refs||[]),resolved.seed?[resolved.seed]:[]);
            delete target.tracking;delete target.sharedWorkKey;
            if(canonical)this.mergeSource(d,pending,canonical);
          });
          if(canonicalId!==s.id){if(this.jobs.has(canonicalId))this.refreshAfter.add(canonicalId);else void this.sync(canonicalId).catch(()=>{});return}
          const current=this.store.get(),fresh=current.sources.find(x=>x.id===s.id);if(!fresh)return;s=datedSource(fresh,current.posts);
        }catch(error){
          const single=s.tracking==='single';
          await this.persist(s.id,{rows:[],status:'error',note:single?'已保留上次的作品数据，下轮重试':'可登记同事的个人主页。助手也会定时重试此链接',publicCheck:{tracking:single?'single':'needsProfile',sharedWorkKey:issueWorkKey(error),refs:[],listed:false,listNote:publicIssueText(error)}},false,signal);return;
        }
      }
      const viewer=this.selectedViewer(s,this.store.get());
      const known=new Set(this.store.get().posts.filter(p=>p.sourceId===s.id).map(p=>p.key));
      const record:import('./team-public-guest').RecordObservation=async(row,ref)=>{
        if(signal.aborted||this.stopped||this.removed.has(s.id))return;
        await this.store.update(d=>{
          const source=d.sources.find(v=>v.id===s.id);
          if(signal.aborted||this.stopped||this.removed.has(s.id)||!source)return;
          const now=Date.now(),rows=recentRows([row],d.posts.filter(p=>p.sourceId===s.id),now,[ref]);
          if(!rows.length||publicLink(ref.url)?.kind!=='work')return;
          source.refs=mergeRefs(source.refs||[],[{...ref,...publicationFields(rows[0],ref),published:rows[0].published??ref.published}]);
          acceptObservations(d,source,rows,makeMaterials(this.drafts(),[]),now);
          if(Object.values(row.counts).some(n=>n!=null))source.syncedAt=now;
        });
        this.changed();
      };
      try{result=await this.publicReader.read(s,viewer?.id,backfill,[],viewer?.name,record)}
      catch{result={rows:[],status:'error',note:'公开页面检查中断，下轮将自动重试',publicCheck:{refs:[],listed:false,blocked:true,backfill,listNote:'本次未核实主页作品列表'}}}
      await this.persist(s.id,result,result.rows.length>0,signal,known);
      return;
    }
    try{
      if(s.inviteUntil){
        const grant=await this.reader.active(s);
        if(!grant.active){
          const expired=s.inviteUntil<=Date.now()||!!grant.note;
          await this.persist(s.id,{rows:[],status:expired?'login':'waiting',note:grant.note||(expired?'邀请已过期，可重新邀请':'等待同事在手机上授权')},false,signal);
          return;
        }
      }
      result=await this.reader.read(s);
    }catch{result={rows:[],status:'error',note:'暂时连不上团队数据服务，稍后自动重试',cursor:s.cursor}}
    await this.persist(s.id,result,result.status==='ready'||result.status==='partial'||!!result.rows.length,signal);
  }
  private async persist(id:string,result:TeamRead,sampled:boolean,signal?:AbortSignal,initialKeys?:Set<string>){
    if(this.stopped||this.removed.has(id))return;
    let files:string[]=[];
    if(sampled){
      const folder=this.store.get().folder;
      if(!this.fileCache||this.fileCache.folder!==folder||Date.now()-this.fileCache.at>45000)
        this.fileCache={folder,at:Date.now(),files:listTeamFiles(folder)};
      try{files=await this.fileCache.files}catch{if(result.status==='ready')result.status='partial';result.note+='。工作成片文件夹暂时无法读取'}
    }
    const materials=sampled?makeMaterials(this.drafts(),files):[];
    await this.store.update(d=>{
      const source=d.sources.find(v=>v.id===id);
      if(signal?.aborted||!source||this.stopped||this.removed.has(id))return;
      const now=Date.now();
      const existing=d.posts.filter(p=>p.sourceId===id);
      const rows=recentRows(result.rows,existing,now,result.publicCheck?.refs);
      if(result.publicCheck){
        const check=result.publicCheck;
        if(check.sharedWorkKey)source.sharedWorkKey=check.sharedWorkKey;
        if(check.nickname)source.publicNickname=check.nickname.slice(0,60);
        if(check.tracking)source.tracking=check.tracking;else if(!check.backfill)delete source.tracking;
        const dates=new Map(result.rows.map(r=>[r.key,r]));
        source.refs=mergeRefs(source.refs||[],check.refs.map(r=>{
          const row=dates.get(r.key),date=publicationFields(row??r,row?r:undefined);
          return {...r,...date,published:date.published??undefined};
        }));
        if(source.platform==='kuaishou'&&(check.listed||typeof check.pendingDetails==='boolean'))source.pendingDetails=check.pendingDetails===true;
        if(!check.backfill){source.listNote=check.listNote;source.listLimited=check.limited;source.lastListCheck=now;if(check.listed)source.listedAt=now;}
        source.holdBackfill=!!check.blocked;
        const seen=new Set(d.posts.filter(p=>p.sourceId===id).map(p=>p.key)),index=materialIndex(materials);
        for(const ref of source.refs)if(ref.title&&publicLink(ref.url)?.kind==='work'&&!seen.has(ref.key)&&recentPublicationRecord(ref,now)){
          const mat=findMaterial(ref.title,index);
          d.posts.push({sourceId:id,key:ref.key,title:ref.title,counts:{plays:null,likes:null,comments:null},approximate:[],...publicationFields(ref),observed:0,materialId:mat?.id,materialTitle:mat?.title});seen.add(ref.key);
        }
        if(source.autoName&&check.nickname)source.name=check.nickname.slice(0,60);
        if(check.listed&&!check.backfill&&publicLink(source.profile||'')?.kind==='profile'){
          for(const pending of d.sources.slice()){
            if(pending.id===source.id||pending.platform!==source.platform||pending.scope!=='public'||this.jobs.has(pending.id))continue;
            const input=publicLink(pending.profile||'');
            if(!input||input.kind==='profile')continue;
            // Only this visit's visible profile cards prove ownership, never another account's display name.
            const keys=input.kind==='work'?[input.key]:(pending.refs||[]).filter(r=>r.explicit).map(r=>r.key);
            if(pending.sharedWorkKey)keys.push(pending.sharedWorkKey);
            if(keys.some(key=>check.listedKeys?.includes(key)))this.mergeSource(d,pending,source);
          }
        }
      }
      if(sampled){
        acceptObservations(d,source,rows,materials,now);
        if(rows.some(row=>Object.values(row.counts).some(n=>n!=null)))source.syncedAt=now;
      }
      if(sampled||result.status==='login')delete source.inviteUntil;
      if(sampled){source.cursor=result.cursor;source.cursorPublished=result.cursorPublished}
      source.status=result.status;source.note=result.note;source.checkedAt=now;
      if(result.publicCheck && rows.length){
        const known=initialKeys??new Set(existing.map(p=>p.key));
        const measured=new Set(rows.filter(r=>Object.values(r.counts).some(n=>n!=null)).map(r=>r.key));
        const added=[...measured].filter(key=>!known.has(key)).length;
        source.note=result.note.replace(/^本轮更新 \d+ 条作品/,'本轮新增 '+added+' 条，刷新已有 '+(measured.size-added)+' 条');
      }
    });
  }
  private mergeSource(data:TeamData,prior:TeamSource,target:TeamSource){
    target.refs=mergeRefs(prior.refs||[],target.refs||[]);
    if(target.autoName&&prior.autoName===false){target.name=prior.name;target.autoName=false}
    for(const row of data.posts.filter(p=>p.sourceId===prior.id)){
      const other=data.posts.find(p=>p.sourceId===target.id&&p.key===row.key);
      if(!other){row.sourceId=target.id;continue}
      const manual=other.manualProductionId||row.manualProductionId;
      const firstSample=earliestFirstSample(other.firstSample,row.firstSample);
      const first=[other.dayTwo,row.dayTwo].filter(sample=>sample!==undefined).sort((a,b)=>a.at-b.at)[0];
      const firstDay=[other.dayOne,row.dayOne].filter(sample=>sample!==undefined).sort((a,b)=>a.at-b.at)[0];
      const counts={...other.counts},metricAt={...other.metricAt},approximate=new Set(other.approximate);
      for(const key of Object.keys(row.counts) as (keyof typeof row.counts)[]){
        const rowAt=row.metricAt?.[key]??row.observed;
        if(row.counts[key]==null||(counts[key]!=null&&(metricAt[key]??other.observed)>=rowAt))continue;
        counts[key]=row.counts[key];metricAt[key]=rowAt;
        if(row.approximate.includes(key))approximate.add(key);else approximate.delete(key);
      }
      const date=row.observed>other.observed?publicationFields(row,other):publicationFields(other,row);
      if(row.observed>other.observed)Object.assign(other,row,{sourceId:target.id});
      other.counts=counts;other.metricAt=metricAt;other.approximate=[...approximate];
      Object.assign(other,date);
      other.manualProductionId=manual;other.dayTwo=first;other.dayOne=firstDay;other.firstSample=firstSample;
    }
    data.posts=data.posts.filter(p=>p.sourceId!==prior.id);
    data.sources=data.sources.filter(s=>s.id!==prior.id);
  }
  async remove(id:string){
    const source=this.store.get().sources.find(s=>s.id===id);
    if(!source)return;
    if(this.enrolling.has(id))throw Error('正在生成邀请，请稍后再试');
    this.removed.add(id);this.controllers.get(id)?.abort();this.refreshAfter.delete(id);
    if(source.scope==='public')this.publicReader.cancel(id);else this.reader.cancel(id);
    try{
      await this.jobs.get(id)?.catch(()=>{});
      if(source.scope!=='public')await this.reader.forget(source);
      await this.store.update(d=>{d.sources=d.sources.filter(s=>s.id!==id);d.posts=d.posts.filter(p=>p.sourceId!==id)});
      await this.store.checkpointBackup();
    }finally{this.removed.delete(id);this.changed()}
  }
  async stop(){
    this.stopped=true;for(const c of this.controllers.values())c.abort();clearInterval(this.timer);this.publicReader.stop();this.refreshAfter.clear();
    for(const s of this.store.get().sources)this.reader.cancel(s.id);
    await Promise.allSettled([...this.jobs.values()]);
    await this.store.update(()=>{});
  }
}
