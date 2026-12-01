import type {Platform} from '../shared/types';
import {scheduleText} from '../shared/publish-schedule.ts';

/** Only a timing field may prove native scheduling. Text/captions containing a date do not. */
export function requestHasSchedule(body:string, at:string):boolean {
  const seconds=Date.parse(at)/1000, display=scheduleText(at);
  const exact=(value:unknown)=>String(value)===String(seconds)||String(value)===String(seconds*1000)||value===display||value===display+':00'||value===at;
  const visit=(value:unknown,key='',depth=0):boolean=>{
    if(depth>12)return false;
    if(/time|schedule|publish_at|release_at|date/i.test(key)&&exact(value))return true;
    if(typeof value==='string'&&/^[\[{]/.test(value)){try{return visit(JSON.parse(value),key,depth+1)}catch{return false}}
    if(value&&typeof value==='object')return Object.entries(value).some(([k,v])=>visit(v,k,depth+1));
    return false;
  };
  try{return visit(JSON.parse(body))}catch{return visit(Object.fromEntries(new URLSearchParams(body)))}
}
export function isNativePublishRequest(platform:Platform,url:string){
  try{const u=new URL(url),p=u.pathname;if(u.protocol!=='https:')return false;
    if(platform==='douyin')return u.hostname==='creator.douyin.com'&&/(\/media\/aweme\/create|\/aweme\/.*\/aweme\/post)/.test(p);
    if(platform==='xiaohongshu')return /(^|\.)xiaohongshu\.com$/.test(u.hostname)&&/\/sns\/v2\/note$/.test(p);
    if(platform==='weixin')return u.hostname==='channels.weixin.qq.com'&&/\/post_create$/.test(p);
    if(platform==='kuaishou')return u.hostname==='cp.kuaishou.com'&&/^\/rest\/cp\/works\/v[23]\/video\/pc\/(?:isolation\/)?submit$/.test(p);
    if(platform==='baijiahao')return u.hostname==='baijiahao.baidu.com'&&/^\/pcui\/article\/(timerpublish|publish)$/.test(p);
  }catch{/* invalid URL is never publication evidence */}
  return false;
}
export function scheduleResponseAccepted(platform:Platform,status:number,value:any){
  if(status<200||status>=300||!value||typeof value!=='object')return false;
  if(platform==='douyin')return value.status_code===0;
  if(platform==='xiaohongshu')return value.success===true&&value.code===0;
  if(platform==='kuaishou')return value.result===1;
  if(platform==='weixin')return value.errCode===0||value.errcode===0||value.baseResp?.ret===0;
  if(platform==='baijiahao')return value.errno===0;
  return false;
}

export interface NativeScheduleIO {
  prepare():Promise<boolean>;
  verify():Promise<boolean>;
  /** Enables a request guard: rejects a publish request without the exact native schedule. */
  arm():Promise<void>;
  submitOnce():Promise<boolean>;
  receipt():Promise<{forwarded:boolean;accepted:boolean;blocked?:boolean;error?:string}>;
  sleep(ms:number):Promise<void>;
  now():number;
  dispose():Promise<void>;
}
export async function submitNativeSchedule(io:NativeScheduleIO,at:string){
  let forwarded=false;
  try{
    if(Date.parse(at)<io.now()+2*3600000)throw new Error('距定时时间不足 2 小时，请重新选择，未提交视频');
    if(!await io.prepare()||!await io.verify())throw new Error('未能确认平台定时开关和时间，已停止提交');
    await io.arm();
    if(!await io.verify())throw new Error('提交前定时设置发生变化，已停止提交');
    if(!await io.submitOnce())throw new Error('未找到可用的定时提交按钮，视频尚未提交');
    const deadline=io.now()+45000;
    while(io.now()<deadline){
      const result=await io.receipt();forwarded ||= result.forwarded;
      if(result.accepted&&forwarded)return {status:'scheduled' as const,message:'平台已接收定时任务：'+scheduleText(at)+'（北京时间）。可关闭电脑；审核与公开状态以平台为准'};
      if(result.blocked||result.error)throw new Error(result.error||'发布请求中未确认统一定时时间，已拦截，未改为立即发布');
      await io.sleep(500);
    }
    throw new Error('未收到平台明确受理结果');
  }catch(error){
    forwarded ||= (await io.receipt().catch(()=>({forwarded:false}))).forwarded;
    return {status:forwarded?'schedule_unconfirmed' as const:'manual_required' as const,message:(forwarded?'定时请求已发送，结果待核对，请先到平台内容管理查看，勿重复提交：':'定时未提交：')+String(error instanceof Error?error.message:error)};
  }finally{await io.dispose()}
}
