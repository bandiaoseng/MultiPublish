import {app,clipboard,safeStorage,shell} from 'electron';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import type {Observation,TeamInvite,TeamRead,TeamService,TeamSource} from '../shared/team-stats';
import {recentPublication,teamLookback} from '../shared/team-window';

interface Pair {address:string; key:string; instance:string}
type ServiceStatus={protocol:number;instance:string;platforms?:{kuaishou:boolean}};
class ServiceError extends Error {status:number; constructor(status:number){super(status===401?'服务配对码无效':status===412?'需要重新授权作品数据':'团队数据服务暂时无法访问');this.status=status;}}
async function request<T>(pair:Pick<Pair,'address'|'key'>, route:string, method='GET', signal?:AbortSignal):Promise<T>{
  let res:Response;
  const timeout=AbortSignal.timeout(22000);
  try{res=await fetch(pair.address+'/team/api/'+route,{method,headers:{Authorization:'Bearer '+pair.key},redirect:'error',cache:'no-store',signal:signal?AbortSignal.any([signal,timeout]):timeout})}
  catch{throw Error('暂时连不上团队数据服务，请检查网络与 HTTPS 地址')}
  if(!res.ok)throw new ServiceError(res.status);
  try{return await res.json() as T}catch{throw Error('团队数据服务返回的格式不正确')}
}
function validOrigin(raw:string){
  let u:URL;
  try{u=new URL(raw.trim())}catch{throw Error('请填写团队数据服务的 HTTPS 地址')}
  if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('请填写只有域名的 HTTPS 服务地址');
  return u.origin;
}
function validLinks(invite:TeamInvite, address:string){
  const state=new URL(invite.mobile).searchParams.get('state');
  for(const [url,path] of [[invite.mobile,'/oauth2/authorize'],[invite.qr,'/oauth2/connect']]){
    const u=new URL(url);
    if(u.origin!=='https://open.kuaishou.com'||u.pathname!==path||u.username||u.password||u.hash||
       [...u.searchParams.keys()].sort().join(',')!=='app_id,redirect_uri,response_type,scope,state'||
       u.searchParams.get('scope')!=='user_video_info'||u.searchParams.get('response_type')!=='code'||
       u.searchParams.get('redirect_uri')!==address+'/team/oauth/kuaishou/callback'||
       !state || !/^[\w-]{43}$/.test(state) || u.searchParams.get('state')!==state || !u.searchParams.get('app_id'))throw Error('授权地址或权限与团队作品只读设置不符');
  }
  if(!Number.isFinite(invite.expires)||invite.expires<=Date.now())throw Error('邀请已过期');
}
export class TeamServiceClient {
  private file=path.join(app.getPath('userData'),'team-service-pair.bin');
  private pair?:Pair;
  private invitations=new Map<string,TeamInvite>();
  private reads=new Map<string,AbortController>();
  private note='需要获批的快手网站应用，并配对团队数据服务';
  async load(){
    try{
      const bytes=await fs.readFile(this.file);
      const p=JSON.parse(safeStorage.decryptString(bytes)) as Pair;
      validOrigin(p.address);
      if(typeof p.key!=='string'||p.key.length<32||!p.instance)throw Error();
      this.pair=p;this.note='团队数据服务已配对，等待同事用手机授权';
    }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')this.note='服务配对信息无法读取，请重新配对'}
  }
  info():TeamService{return {address:this.pair?.address||'',configured:!!this.pair,usable:!!this.pair,note:this.note}}
  async configure(raw:string,key:string,hasSources:boolean){
    if(typeof raw!=='string'||typeof key!=='string'||key.trim().length<32||key.length>1024)throw Error('请填写服务地址和有效的团队配对码');
    if(!safeStorage.isEncryptionAvailable())throw Error('本机安全存储不可用，无法保存配对信息');
    const address=validOrigin(raw);
    if(hasSources&&this.pair&&this.pair.address!==address)throw Error('已有统计账号，只能为原服务更新配对码');
    const p={address,key:key.trim()};
    const health=await request<ServiceStatus>(p,'status');
    if(health.protocol!==1||!health.platforms?.kuaishou||typeof health.instance!=='string'||!health.instance)throw Error('该服务还未配置快手作品只读接入');
    if(hasSources&&this.pair&&this.pair.instance!==health.instance)throw Error('服务身份已改变，请核对原团队服务');
    const pair={...p,instance:health.instance};
    await fs.writeFile(this.file+'.tmp',safeStorage.encryptString(JSON.stringify(pair)),{mode:0o600});
    await fs.rename(this.file+'.tmp',this.file);this.pair=pair;this.note='团队数据服务已配对，快手可发起手机授权';
  }
  private require(s:TeamSource){
    if(s.platform!=='kuaishou')throw Error('此平台尚无已接入的作品只读授权');
    if(!this.pair)throw Error(this.note);
    return this.pair;
  }
  async authorize(s:TeamSource):Promise<TeamInvite>{
    const pair=this.require(s);
    const invite=await request<TeamInvite>(pair,'sources/'+s.id+'/invite','POST');
    validLinks(invite,pair.address);
    this.invitations.set(s.id,invite);return invite;
  }
  showInvite(id:string,action:'qr'|'copy'){
    const invite=this.invitations.get(id);
    if(!this.pair||!invite)throw Error('请重新生成授权邀请');
    validLinks(invite,this.pair.address);
    if(action==='copy')clipboard.writeText(invite.mobile);
    else if(action==='qr')return shell.openExternal(invite.qr);
    else throw Error('邀请操作无效');
  }
  async active(s:TeamSource){
    const stop=new AbortController();this.reads.set(s.id,stop);
    try{return await request<{active:boolean;note:string}>(this.require(s),'sources/'+s.id+'/status','GET',stop.signal)}
    finally{this.reads.delete(s.id)}
  }
  cancel(id:string){this.invitations.delete(id);this.reads.get(id)?.abort()}
  async forget(s:TeamSource){
    await request(this.require(s),'sources/'+s.id,'DELETE');
    this.cancel(s.id);
  }
  async read(s:TeamSource):Promise<TeamRead>{
    const rows:Observation[]=[];
    const stop=new AbortController();this.reads.set(s.id,stop);
    let cursor='',cursorPublished:number|undefined;
    const visited=new Set<string>();
    try{
      const pair=this.require(s);
      const page=(pos:string)=>request<{rows:Observation[];next:string|null}>(pair,'sources/'+s.id+'/works'+(pos?'?'+new URLSearchParams({cursor:pos}):''),'GET',stop.signal);
      const load=async(pos:string)=>{
        const data=await page(pos);
        if(!Array.isArray(data.rows) || (data.next!==null && typeof data.next!=='string'))throw Error('作品统计格式异常');
        const at=Date.now();
        let passedWindow=false;
        let oldest:number|undefined;
        for(const v of data.rows){
          if(typeof v.key!=='string'||typeof v.title!=='string'||!(v.published===null||Number.isFinite(v.published))||
             !v.counts||!['plays','likes','comments'].every(k=>{const n=v.counts[k as keyof Observation['counts']];return n===null||typeof n==='number'&&Number.isSafeInteger(n)&&n>=0}))throw Error('作品统计格式异常');
          if(v.published!=null&&v.published<at-teamLookback)passedWindow=true;
          if(v.published!=null)oldest=Math.min(oldest??v.published,v.published);
          if(recentPublication(v.published,at))rows.push({key:v.key,title:v.title,published:v.published,preciseTime:!!v.preciseTime,sampledAt:at,counts:{plays:v.counts.plays,likes:v.counts.likes,comments:v.counts.comments},approximate:[]});
        }
        cursorPublished=oldest;
        return passedWindow?'':data.next||'';
      };
      const head=await load('');
      if(!head)return {rows,status:'ready',note:'已检查快手作品列表'};
      cursor=s.cursor&&recentPublication(s.cursorPublished,Date.now())?s.cursor:head;
      for(let i=0;cursor&&i<4;i++){
        if(visited.has(cursor))return {rows,status:'partial',note:'平台分页重复，已保留读到的数据'};
        visited.add(cursor);cursor=await load(cursor);
      }
      return {rows,cursor,cursorPublished,status:cursor?'partial':'ready',note:cursor?'已检查最新作品，下轮继续核对近 5 天作品':'已检查近 5 天的快手作品'};
    }catch(error){
      if(error instanceof ServiceError&&error.status===412)return {rows,status:'login',note:'快手授权已过期或撤回，请由同事重新授权作品数据',cursor};
      return {rows,status:'error',note:'本轮同步中断，助手将自动重试',cursor};
    }finally{this.reads.delete(s.id)}
  }
}
