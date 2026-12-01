import type {Account, AppData, PublishDraft, PublishTask} from './types';
import {draftForPlatform, parsePlatformOptions} from './platform-options.ts';
import {selectedBaijiahaoDeclaration} from './baijiahao-declaration.ts';
import {validatePublishAt} from './publish-schedule.ts';

export type PublishInput = Omit<PublishDraft, 'id'|'createdAt'>;
export const protectedStatuses = ['success','scheduled','schedule_unconfirmed','submission_unconfirmed'];
export const activeStatuses = ['pending','opening','uploading','publishing','awaiting_review','review_ready'];
function mediaKey(file:string) {
  const parts:string[]=[];
  for(const part of file.replace(/\\/g,'/').split('/')) {
    if(part==='.')continue;
    if(part==='..'&&parts.length>1)parts.pop();else if(part||!parts.length)parts.push(part);
  }
  return parts.join('/').toLowerCase();
}
/** Video identity is independent of editable title/caption/cover. */
export function samePublication(a:PublishInput,b:PublishInput) {
  if(a.type==='video'&&b.type==='video'&&a.mediaPaths.length===1&&b.mediaPaths.length===1){
    if(a.videoVersion&&b.videoVersion)return a.videoVersion.sha256===b.videoVersion.sha256;
    if(legacyVideoChanged(a,b)||legacyVideoChanged(b,a))return false;
  }
  return a.type===b.type && (a.type==='video'||a.title.trim()===b.title.trim()) && a.mediaPaths.length>0 &&
    a.mediaPaths.length===b.mediaPaths.length && a.mediaPaths.every((p,i)=>mediaKey(p)===mediaKey(b.mediaPaths[i]));
}
export function legacyVideoChanged(old:PublishInput & {createdAt?:string},current:PublishInput){
  return old.type==='video'&&current.type==='video'&&!old.videoVersion&&!!current.videoVersion&&!!old.createdAt&&
    old.mediaPaths.length===1&&current.mediaPaths.length===1&&mediaKey(old.mediaPaths[0])===mediaKey(current.mediaPaths[0])&&
    current.videoVersion.modifiedAt>Date.parse(old.createdAt);
}
export function publicationIssues(draft:PublishInput,account:Account,now=Date.now()):string[] {
  const current=draftForPlatform(draft,account.platform), issues:string[]=[];
  if(!current.mediaPaths.length)issues.push(draft.type==='video'?'请选择视频文件':'请选择图片素材');
  if(!current.title.trim())issues.push('请填写标题');
  if(account.loginStatus==='logged_out')issues.push('登录已失效，请到账号管理重新登录');
  try{parsePlatformOptions(draft.platformOptions?.[account.platform]?{[account.platform]:draft.platformOptions[account.platform]}:undefined)}catch(e){issues.push((e as Error).message)}
  try{validatePublishAt(draft.publishAt,[account.platform],draft.type,now)}catch(e){issues.push((e as Error).message)}
  if(account.platform==='baijiahao') {
    if(draft.type!=='video')issues.push('百家号目前仅支持视频');
    const length=Array.from(current.title.trim()).length;
    if(length<9||length>30)issues.push(`百家号标题需为9～30字，当前${length}字；请单独设置标题`);
    if(!selectedBaijiahaoDeclaration(draft))issues.push('请选择符合视频实际内容的创作声明');
  }
  return [...new Set(issues)];
}
export interface AccountPublishFlow {
  accountId:string;
  state:'ready'|'needs_input'|'needs_edit'|'editing'|'review_ready'|'processing'|'submitted'|'uncertain'|'blocked'|'reprepare';
  label:string;
  submitted:string;
  issues:string[];
  task?:PublishTask;
  action?:'create'|'resume'|'reprepare';
}
export function accountPublishFlow(data:Pick<AppData,'tasks'|'drafts'>, draft:PublishInput, account:Account, now=Date.now()):AccountPublishFlow {
  const result=(state:AccountPublishFlow['state'],label:string,submitted:string,issues:string[]=[],task?:PublishTask,action?:AccountPublishFlow['action']):AccountPublishFlow=>({accountId:account.id,state,label,submitted,issues,task,action});
  const matching=data.tasks.filter(t=>t.accountId===account.id&&t.platform===account.platform&&data.drafts.some(d=>d.id===t.draftId&&samePublication(d,draft)))
    .sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const protectedTask=matching.find(t=>protectedStatuses.includes(t.status));
  if(protectedTask) return ['success','scheduled'].includes(protectedTask.status)
    ? result('submitted',protectedTask.status==='scheduled'?'已提交定时 · 自动跳过':'已提交成功 · 自动跳过','已提交',[protectedTask.message],protectedTask)
    : result('uncertain','提交结果待核对','可能已提交',['请到平台作品管理核对，暂不重复提交',protectedTask.message],protectedTask);
  const active=data.tasks.find(t=>t.accountId===account.id&&activeStatuses.includes(t.status));
  if(active) {
    if(!matching.some(t=>t.id===active.id))return result('blocked','此账号有其他任务','本视频尚未提交',[`先处理本账号的《${active.title}》，其他账号可照常继续`],active);
    if(active.status==='awaiting_review')return result('editing','待确认设置','尚未提交',[active.message],active);
    if(active.status==='review_ready')return result('review_ready','设置已确认 · 待提交','尚未提交',['使用准备时的内容和已保存的高级设置；点击发布才会提交'],active,'resume');
    return result('processing',active.status==='publishing'?'正在提交':'正在上传 / 准备',active.status==='publishing'?'提交中':'尚未确认提交',[active.message],active);
  }
  const last=matching.find(t=>!(t.status==='failed'&&t.message.startsWith('已取消高级编辑')));
  if(last?.status==='review_expired')return result('reprepare','编辑会话已结束','尚未提交',[last.message],last,'reprepare');
  if(last&&['failed','manual_required'].includes(last.status))return result('blocked','需要处理上次任务','未确认提交',[last.message,'请在发布记录核对原因后单独处理此账号'],last);
  const issues=publicationIssues(draft,account,now);
  if(issues.length)return result('needs_input','待补充信息','尚未创建任务',issues);
  return draft.platformOptions?.[account.platform]?.advancedFeatures?.length
    ? result('needs_edit','可上传并准备高级编辑','尚未提交',['上传后检查并保存高级设置，再确认和提交'],undefined,'create')
    : result('ready','可发布','尚未提交',[],undefined,'create');
}

/** Recover original per-platform snapshots without inferring a declaration for another video. */
export function restorePublication(data:AppData, draft:PublishDraft):PublishInput {
  const related=data.drafts.filter(d=>samePublication(d,draft)).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
  const options=Object.assign({},...related.map(d=>d.platformOptions||{}));
  return {...draft,accountIds:data.accountSelections[draft.type]||data.accounts.map(a=>a.id),platformOptions:options};
}
