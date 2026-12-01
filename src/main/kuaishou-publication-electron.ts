import type {WebContents} from 'electron';
import {isNativePublishRequest} from './native-schedule';
import {kuaishouCoverRequestError,kuaishouSubmitFields} from './kuaishou-publication';

/** Installed only after advanced review and only for immediate Kuaishou publish.
 * Native scheduling owns its own Fetch guard and shares the same validator. */
export async function guardKuaishouPublication(wc:WebContents,expectedKey:string) {
  const state={forwarded:false,accepted:false,blocked:false,error:'',caption:''};
  let networkId='',status=0;
  const debuggerRef=wc.debugger;
  if(!debuggerRef.isAttached())debuggerRef.attach('1.3');
  const listener=(_event:unknown,method:string,p:any)=>{void(async()=>{
    if(method==='Fetch.requestPaused'){
      if(!isNativePublishRequest('kuaishou',p.request.url)||['GET','HEAD','OPTIONS'].includes(p.request.method)){
        await debuggerRef.sendCommand('Fetch.continueRequest',{requestId:p.requestId});return;
      }
      const error=state.forwarded?'已拦截快手重复提交':expectedKey?kuaishouCoverRequestError(p.request.postData||'',expectedKey):'';
      if(error){state.blocked=true;state.error=error;await debuggerRef.sendCommand('Fetch.failRequest',{requestId:p.requestId,errorReason:'Aborted'});return;}
      state.caption=kuaishouSubmitFields(p.request.postData||'')?.caption||'';
      state.forwarded=true;networkId=p.networkId;
      await debuggerRef.sendCommand('Fetch.continueRequest',{requestId:p.requestId});
    }
    if(method==='Network.responseReceived'&&p.requestId===networkId)status=p.response.status;
    if(method==='Network.loadingFinished'&&p.requestId===networkId){
      const response=await debuggerRef.sendCommand('Network.getResponseBody',{requestId:p.requestId});
      const body=JSON.parse(response.base64Encoded?Buffer.from(response.body,'base64').toString():response.body);
      state.accepted=status>=200&&status<300&&body?.result===1;
      if(!state.accepted)state.error='快手未明确受理发布请求，请核对官方作品管理';
    }
  })().catch(()=>{state.error='快手发布回执核对异常，请核对官方作品管理'});};
  debuggerRef.on('message',listener);
  wc.once('destroyed',()=>debuggerRef.removeListener('message',listener));
  await debuggerRef.sendCommand('Network.enable');
  await debuggerRef.sendCommand('Fetch.enable',{patterns:[{urlPattern:'https://cp.kuaishou.com*/rest/cp/works/*/video/pc/*',requestStage:'Request'}]});
  return state;
}
