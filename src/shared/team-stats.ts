import type {PublicRef} from './public-team';
import type {KuaishouPublishTime} from './kuaishou-time';
import {publicationFields} from './team-window.ts';
import type { PublishDraft } from './types';
import {firstTwoDaySample, type TwoDaySample} from './team-milestones.ts';
import {materialTitleKey, matchProduction, productionIndex, type Production} from './team-production.ts';
export {materialTitleKey} from './team-production.ts';

export const teamPlatformNames = {douyin:'抖音', kuaishou:'快手', weixin:'视频号'} as const;
export type TeamPlatform = keyof typeof teamPlatformNames;
export const metricNames = {plays:'播放', likes:'点赞', comments:'评论', favorites:'收藏', shares:'分享'} as const;
export type Metric = keyof typeof metricNames;
export type Numbers = Record<'plays'|'likes'|'comments', number | null> & Partial<Record<'favorites'|'shares', number|null>>;
export type TeamScope = 'materials'|'public';
export interface TeamSource {
  id:string; name:string; platform:TeamPlatform; scope:TeamScope;
  profile?:string; autoName?:boolean; refs?:PublicRef[]; listedAt?:number; listNote?:string; lastListCheck?:number; holdBackfill?:boolean; listLimited?:boolean;
  tracking?:'single'|'needsProfile'; publicNickname?:string; sharedWorkKey?:string; pendingDetails?:boolean;
  status:'waiting'|'ready'|'partial'|'login'|'error';
  note:string; checkedAt?:number; syncedAt?:number; skipped:number; cursor?:string; cursorPublished?:number; inviteUntil?:number;
}
export interface Observation {
  key:string; title:string; published:number|null; preciseTime:boolean;
  publicationTime?:KuaishouPublishTime;
  sampledAt?:number;
  counts:Numbers; approximate:Metric[];
}
export interface MetricSample {
  at:number;
  counts:Numbers;
  approximate:Metric[];
}
export interface TeamPost extends Observation {
  sourceId:string; materialId?:string; materialTitle?:string;
  manualProductionId?:string;
  dayTwo?:TwoDaySample;
  observed:number;
  metricAt?:Partial<Record<Metric,number>>;
  firstSample?:MetricSample & {afterUpgrade?:true};
  dayOne?:MetricSample;
}
export function earliestFirstSample(left:TeamPost['firstSample'],right:TeamPost['firstSample']):TeamPost['firstSample'] {
  if(!left)return right;
  if(!right)return left;
  if(left.at===right.at&&left.afterUpgrade&&!right.afterUpgrade)return right;
  return left.at<=right.at?left:right;
}
export type SamplePeriod = 'latest'|'first'|'day';
export function metricSample(post:TeamPost, period:SamplePeriod):MetricSample|undefined {
  if(period==='first')return post.firstSample;
  if(period==='day')return post.dayOne;
  const times=(Object.keys(post.counts) as Metric[])
    .filter(k=>post.counts[k]!=null)
    .map(k=>post.metricAt?.[k]??post.observed);
  if(!times.length)return;
  return {at:Math.max(...times),counts:post.counts,approximate:post.approximate};
}
export type TeamViewerPlatform = 'douyin'|'kuaishou';
export interface TeamData {schema:1;viewerAccountId?:string;kuaishouViewerAccountId?:string;sources:TeamSource[];posts:TeamPost[];productions:Production[];folder:string}
export interface TeamService {address:string; configured:boolean; usable:boolean; note:string}
export interface TeamView extends TeamData {viewers?:{id:string;name:string}[];kuaishouViewers?:{id:string;name:string}[];busy:string[]; service:TeamService}
export interface TeamInvite {mobile:string; qr:string; expires:number}
export interface PublicCheck {tracking?:TeamSource['tracking'];sharedWorkKey?:string;backfill?:boolean;blocked?:boolean;limited?:boolean;pendingDetails?:boolean;nickname?:string;refs:PublicRef[];listedKeys?:string[];listed:boolean;listNote:string}
export interface TeamRead {publicCheck?:PublicCheck;rows:Observation[];status:TeamSource['status'];note:string;cursor?:string;cursorPublished?:number}
export type TeamConnect = {name:string;platform:TeamPlatform;scope:'materials'} | {name:string;link:string;scope:'public'};
export interface Material {id:string;title:string;aliases:string[]}

export function freshTeamData():TeamData {return {schema:1,sources:[],posts:[],productions:[],folder:''}}
export function isTeamPlatform(value:unknown): value is TeamPlatform {
  return typeof value==='string' && Object.hasOwn(teamPlatformNames,value);
}
export function parseTeamData(raw:unknown):TeamData {
  const d=raw as TeamData;
  if(!d || d.schema!==1 || !Array.isArray(d.sources)||!Array.isArray(d.posts)||typeof d.folder!=='string')throw Error('作品统计存档无效');
  if(d.sources.some(s=>!s || typeof s.id!=='string'||!isTeamPlatform(s.platform)||!(s.scope==='materials'||(s.scope==='public'&&typeof s.profile==='string'&&Array.isArray(s.refs)))))throw Error('统计账号数据无效');
  if(d.posts.some(p=>!p || typeof p.sourceId!=='string'||typeof p.key!=='string'||typeof p.title!=='string'||!p.counts))throw Error('作品数据无效');
  // v.20 stores have no production records. Do not reinterpret their latest metrics as 48-hour samples.
  if(d.productions===undefined)d.productions=[];
  if(!Array.isArray(d.productions)||d.productions.some(r=>!r||typeof r.id!=='string'||typeof r.title!=='string'||typeof r.publishTitles!=='string'))throw Error('制作记录无效');
  return d;
}
function fileStem(file:string) { return (file.split(/[\\/]/).pop()||'').replace(/\.[^.]+$/,''); }
function aliasesForFile(file:string) {
  const stem=fileStem(file).trim();
  return [stem,stem.replace(/(?:[\s_-]+(?:v\d+|第\d+版|最终版|发布版|成片))+$/i,'').trim()];
}
export function makeMaterials(drafts:PublishDraft[],files:string[]):Material[] {
  const groups=new Map<string,Material>();
  const aliases=(file:string,title:string,names:string[])=>{
    if(!file)return;
    const id=file.replace(/\\/g,'/').toLowerCase();
    const group=groups.get(id)||{id,title,aliases:[]};
    for(const name of names){const key=materialTitleKey(name);if(key.length>=3&&!group.aliases.includes(key))group.aliases.push(key)}
    groups.set(id,group);
  };
  for(const d of drafts){
    if(d.type!=='video'||!d.mediaPaths?.[0])continue;
    const file=d.mediaPaths[0];
    // Kuaishou's published caption can come from the description instead of the common title.
    const caption=d.platformOptions?.kuaishou?.description||d.description||'';
    aliases(file,d.title||fileStem(file),[d.title||'',...aliasesForFile(file),caption.split('#')[0],
      ...Object.values(d.platformOptions||{}).map(x=>x?.title||'')]);
  }
  for(const file of files)aliases(file,fileStem(file),aliasesForFile(file));
  return [...groups.values()];
}
export function materialIndex(materials:Material[]){
  const index=new Map<string,Material|null>();
  for(const material of materials)for(const alias of material.aliases){
    if(!index.has(alias))index.set(alias,material);
    else if(index.get(alias)?.id!==material.id)index.set(alias,null);
  }
  return index;
}
export function findMaterial(title:string,index:Map<string,Material|null>) {
  const plain=title.normalize('NFKC').split('#')[0].trim();
  const keys=new Set([materialTitleKey(plain),materialTitleKey(plain.split(/[\n|｜]/)[0])]);
  const hits=new Map<string,Material>();
  for(const k of keys){if(index.has(k)&&index.get(k)===null)return;const hit=index.get(k);if(hit)hits.set(hit.id,hit)}
  return hits.size===1 ? hits.values().next().value : undefined;
}
export function acceptObservations(data:TeamData,source:TeamSource,rows:Observation[],materials:Material[],now:number) {
  const index=materialIndex(materials);
  const productions=productionIndex(data.productions);
  const known=new Map(data.posts.filter(p=>p.sourceId===source.id).map(p=>[p.key,p]));
  const skipped=new Set<string>();
  for(const row of rows){
    const prior=known.get(row.key);
    const match=findMaterial(row.title,index);
    if(!match&&source.scope!=='public'&&!matchProduction({title:row.title,manualProductionId:prior?.manualProductionId},productions)){skipped.add(row.key);continue}
    skipped.delete(row.key);
    const at=row.sampledAt??now;
    if(prior&&at<prior.observed)continue;
    const saved:TeamPost={...row,...publicationFields(row,prior),sourceId:source.id,observed:at,materialId:match?.id,materialTitle:match?.title,
      firstSample:prior?.firstSample,dayOne:prior?.dayOne,dayTwo:prior?.dayTwo};
    if(!saved.firstSample&&Object.values(row.counts).some(n=>typeof n==='number'&&Number.isFinite(n))){
      // Freeze only numbers returned together on this read. Older installations kept latest values but not first readings.
      saved.firstSample={at,counts:{...row.counts},approximate:[...row.approximate]};
      if(prior&&metricSample(prior,'latest'))saved.firstSample.afterUpgrade=true;
    }
    saved.dayTwo=firstTwoDaySample(saved,row,at);
    if(source.scope==='public'){
      saved.counts={...row.counts};saved.approximate=[...row.approximate];saved.metricAt={...prior?.metricAt};
      for(const k of Object.keys(metricNames) as Metric[]){
        if(row.counts[k]!=null)saved.metricAt[k]=at;
        else if(prior?.counts[k]!=null){
          saved.counts[k]=prior.counts[k];saved.metricAt[k]??=prior.observed;
          if(prior.approximate.includes(k)&&!saved.approximate.includes(k))saved.approximate.push(k);
        }
      }
    }
    if(!saved.dayOne&&saved.preciseTime&&saved.published!==null&&at-saved.published>=24*3600000&&at-saved.published<=25*3600000&&Object.values(row.counts).some(n=>n!==null)){
      saved.dayOne={at,counts:{...row.counts},approximate:[...row.approximate]};
    }
    if(prior)Object.assign(prior,saved);
    else {data.posts.push(saved);known.set(row.key,saved)}
  }
  if(skipped.size)data.posts=data.posts.filter(p=>p.sourceId!==source.id||!skipped.has(p.key));
  source.skipped=skipped.size;
}
export function showCount(value:number|null|undefined,approximate=false) {
  return value==null?'—':(approximate?'约 ':'')+value.toLocaleString('zh-CN');
}
