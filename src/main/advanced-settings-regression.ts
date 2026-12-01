import {app} from 'electron';
import type {BrowserWindow} from 'electron';
import type {BrowserManager} from './browser-manager';
export async function runAdvancedSettingsRegression(win:BrowserWindow,browsers:BrowserManager){
 if(!app.getPath('userData').includes('\\work\\'))throw Error('Only isolated QA');
 const js=(s:string)=>win.webContents.executeJavaScript('(async()=>{'+s+'})()') as Promise<any>;
 const before=await js('return await window.multiPublish.getData()');if(before.accounts.length!==5||before.accounts.some((a:any)=>!a.id.startsWith('qa-')))throw Error('Only fake accounts');
 win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const original=browsers.autoPublish;let uploads=0,submissions=0,opens=0;
 browsers.autoPublish=async(_a,_d,_p,review)=>{uploads++;if(review)await review({show:async()=>{opens++},confirm:async()=>{},release:async()=>{},close:()=>{}});submissions++;return {status:'success' as const,message:'offline success'}};
 const wait=()=>new Promise(r=>setTimeout(r,250));
 try{
  await js(`Array.from(document.querySelectorAll('button,[role=menuitem]')).find(e=>e.textContent.trim()==='视频发布').click()`);await wait();
  const entries=await js(`return [...document.querySelectorAll('section[data-platform]')].map(e=>({platform:e.dataset.platform,features:e.querySelectorAll('input[data-feature]').length}))`);
  if(entries.some((e:any)=>e.features<3)||entries.length!==5)throw Error('Missing native feature entry groups');
  const payload={type:'video',title:'高级编辑离线测试标题',description:'测试',topics:[],mediaPaths:[process.env.MULTIPUBLISH_FIXTURE_VIDEO],coverPath:process.env.MULTIPUBLISH_FIXTURE_COVER,accountIds:['qa-douyin'],platformOptions:{douyin:{advancedFeatures:['cover','chapters']}}};
  const created=await js('return await window.multiPublish.prepareReview('+JSON.stringify(payload)+')'),id=created.tasks[0].id;
  let state:any;for(let n=0;n<30;n++){await wait();state=await js('return await window.multiPublish.getData()');if(state.tasks.find((t:any)=>t.id===id)?.status==='awaiting_review')break}
  if(state.tasks.find((t:any)=>t.id===id)?.status!=='awaiting_review'||submissions)throw Error('Prepared task submitted too early');
  await js('await window.multiPublish.autoPublish('+JSON.stringify(created.drafts[0].id)+')');if(uploads!==1||submissions)throw Error('Repeated start resumed review');
  await js('await window.multiPublish.openReview('+JSON.stringify(id)+');await window.multiPublish.approveReview('+JSON.stringify(id)+')');
  if(submissions)throw Error('Approval submitted work');
  state=await js('return await window.multiPublish.getData()');if(state.tasks.find((t:any)=>t.id===id).status!=='review_ready')throw Error('Approval state lost');
  let protectedOpen=false;try{await js('await window.multiPublish.openTask('+JSON.stringify(id)+')')}catch{protectedOpen=true}if(!protectedOpen)throw Error('Review opens empty editor');
  await js('await window.multiPublish.publishReviews(['+JSON.stringify(id)+'])');
  if(uploads!==1||submissions!==1||opens!==1)throw Error('Resume reuploaded or did not submit');
  await js('await window.multiPublish.retryTask('+JSON.stringify(id)+')');if(submissions!==1)throw Error('Success duplicated');
  state=await js('return await window.multiPublish.getData()');if(JSON.stringify(before.accounts)!==JSON.stringify(state.accounts))throw Error('Accounts modified');
  await js(`document.querySelector('[data-platform="douyin"]').scrollIntoView({block:'start'})`);await wait();
  return {entries,preparationDoesNotSubmit:true,approvalDoesNotSubmit:true,usesSameUpload:true,duplicateBlocked:true,emptyEditorBlocked:true,accountsUnchanged:true,realPublications:0};
 }finally{browsers.autoPublish=original}
}
