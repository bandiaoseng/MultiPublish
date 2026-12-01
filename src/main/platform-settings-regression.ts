import {app} from 'electron';
import type {BrowserWindow} from 'electron';
import type {BrowserManager} from './browser-manager';
import {draftForPlatform} from '../shared/platform-options';

export async function runPlatformSettingsRegression(win:BrowserWindow,browsers:BrowserManager){
  if(!app.getPath('userData').includes('\\work\\'))throw new Error('Only isolated QA profiles');
  const js=(code:string)=>win.webContents.executeJavaScript('(async()=>{'+code+'})()') as Promise<any>;
  const before=await js('return await window.multiPublish.getData()');
  if(before.accounts.length!==5||before.accounts.some((a:any)=>!a.id.startsWith('qa-')))throw new Error('Only fictitious accounts allowed');
  const original=browsers.autoPublish;const calls:any[]=[];
  browsers.autoPublish=async(account,draft)=>{calls.push({platform:account.platform,draft:draftForPlatform(draft,account.platform)});return {status:'scheduled' as const,message:'离线测试：已提交定时（未联网）'}};
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
  const pause=()=>new Promise(r=>setTimeout(r,250));
  const click=async(label:string)=>{await js(`const e=[...document.querySelectorAll('button,[role=menuitem],label')].find(e=>e.textContent.replace(/\\s/g,'')===${JSON.stringify(label.replace(/\s/g,''))});if(!e)throw Error('Missing '+${JSON.stringify(label)});e.click();`);await pause()};
  try{
    await click('视频发布');
    const cards=await js(`return [...document.querySelectorAll('section[data-platform]')].map(e=>e.dataset.platform)`);
    if(cards.length!==5)throw Error('Missing platform cards');
    if(!await js(`return !!document.querySelector('[data-field="baijiahao-declaration"]')&&document.body.innerText.includes('创作声明（必选）')`))throw Error('Missing Baijiahao declaration selector');
    await js(`document.querySelector('[data-platform="weixin"] input[data-field="original"], [data-platform="weixin"] [data-field="original"] input').click()`);await pause();
    const isolated=await js(`return document.querySelector('[data-platform="weixin"] input[data-field="original"], [data-platform="weixin"] [data-field="original"] input').checked&&!document.querySelector('[data-platform="xiaohongshu"] input[data-field="original"], [data-platform="xiaohongshu"] [data-field="original"] input').checked`);
    if(!isolated)throw Error('Original flags are coupled');
    await js(`document.querySelector('[data-platform="xiaohongshu"] .ant-collapse-header').click()`);await pause();
    await click('平台定时发布');
    if(!await js(`return !!document.querySelector('[data-testid="publish-at"] input, input[data-testid="publish-at"]')&&document.body.innerText.includes('北京时间')`))throw Error('Missing shared schedule');
    const at=new Date(Date.now()+24*3600000);at.setSeconds(0,0);
    const video=process.env.MULTIPUBLISH_FIXTURE_VIDEO,cover=process.env.MULTIPUBLISH_FIXTURE_COVER;
    if(!video||!cover)throw Error('Missing fixture media');
    const payload={type:'video',title:'统一标题平台设置兼容测试',description:'统一简介',topics:['统一话题'],mediaPaths:[video],coverPath:cover,accountIds:before.accounts.map((a:any)=>a.id),publishAt:at.toISOString(),platformOptions:{douyin:{title:'抖音独立测试标题'},weixin:{declareOriginal:true},xiaohongshu:{declareOriginal:false,description:'',topics:[]},baijiahao:{title:'百家号独立标题兼容测试',coverPath:cover,baijiahaoAiGenerated:true}}};
    let declarationRejected=false;
    try{await js('return await window.multiPublish.createPublish('+JSON.stringify({...payload,platformOptions:{baijiahao:{baijiahaoAiGenerated:false}}})+')')}catch(error){declarationRejected=String(error).includes('创作声明')}
    if(!declarationRejected)throw Error('Missing declaration allowed task creation');
    const created=await js('return await window.multiPublish.createPublish('+JSON.stringify(payload)+')');const draft=created.drafts[0];
    if(draft.publishAt!==payload.publishAt||draft.platformOptions.xiaohongshu.declareOriginal!==false||draft.platformOptions.xiaohongshu.description!=='')throw Error('Options failed to persist');
    if(created.tasks.find((t:any)=>t.draftId===draft.id&&t.platform==='douyin').title!=='抖音独立测试标题')throw Error('Task title is not effective title');
    await js('await window.multiPublish.autoPublish('+JSON.stringify(draft.id)+')');
    const after=await js('return await window.multiPublish.getData()');const tasks=after.tasks.filter((t:any)=>t.draftId===draft.id);
    if(tasks.length!==5||tasks.some((t:any)=>t.status!=='scheduled'))throw Error('Native task status lost');
    if(calls.length!==5||calls.find(c=>c.platform==='xiaohongshu').draft.declareOriginal!==false||calls.find(c=>c.platform==='weixin').draft.declareOriginal!==true)throw Error('Platform options dispatch mismatch');
    await js('await window.multiPublish.autoPublish('+JSON.stringify(draft.id)+');await window.multiPublish.retryTask('+JSON.stringify(tasks[0].id)+')');
    if(calls.length!==5)throw Error('Scheduled task was duplicated');
    let editorBlocked=false;
    try{await js('return await window.multiPublish.openTask('+JSON.stringify(tasks[0].id)+')')}catch{editorBlocked=true}
    if(!editorBlocked)throw Error('Opening editor can reset a submitted task');
    const invalid={...payload,publishAt:new Date(Date.now()+60000).toISOString()};let rejected=false;
    try{await js('return await window.multiPublish.createPublish('+JSON.stringify(invalid)+')')}catch{rejected=true}
    if(!rejected)throw Error('Unsafe time accepted');
    if(JSON.stringify(before.accounts)!==JSON.stringify(after.accounts))throw Error('Account records changed');
    await click('发布记录');
    if(!await js(`return document.body.innerText.includes('已提交定时')`))throw Error('Missing scheduled status');
    await click('新建视频发布');await click('平台定时发布');
    await js(`document.querySelector('[data-platform="xiaohongshu"] .ant-collapse-header').click()`);await pause();
    return {platformCards:cards.length,independentOriginal:true,sharedNativeTime:true,explicitFalseAndBlankPersisted:true,effectiveTitles:true,accountRecordsUnchanged:true,nativeStatusesPreserved:true,duplicateScheduledBlocked:true,invalidTimeRejected:true,realPublications:0};
  }finally{browsers.autoPublish=original}
}
