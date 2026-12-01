import type {Platform} from '../shared/types';
import {scheduleText} from '../shared/publish-schedule';
import {nativeScheduleDom} from './native-schedule-dom';
import {isNativePublishRequest,requestHasSchedule,scheduleResponseAccepted,submitNativeSchedule,type NativeScheduleIO} from './native-schedule';

const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
export function electronNativeScheduleIO(wc:Electron.WebContents,platform:Platform,at:string,validateRequest?:(body:string)=>string,beforeSubmit?:()=>Promise<void>):NativeScheduleIO{
  let frame:Electron.WebFrameMain|undefined,armed=false,networkId='',httpStatus=0;
  const evidence={forwarded:false,accepted:false,blocked:false,error:''};
  const target=scheduleText(at);
  const run=async(action:string):Promise<any>=>{
    if(!frame){for(const f of [...new Set([wc.mainFrame,...wc.mainFrame.framesInSubtree])]){
      try{const s=await f.executeJavaScript('('+nativeScheduleDom.toString()+')('+JSON.stringify(platform)+',"read","")') as {found:boolean};if(s.found){frame=f;break}}catch{}
    }}
    if(!frame)throw new Error('未找到平台原生定时设置，请打开发布页检查');
    return frame.executeJavaScript('('+nativeScheduleDom.toString()+')('+JSON.stringify(platform)+','+JSON.stringify(action)+','+JSON.stringify(target)+')');
  };
  const keyboard=async(text:string)=>{
    if(!wc.debugger.isAttached())wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2});
    await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2});
    await wc.debugger.sendCommand('Input.insertText',{text});
    await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await sleep(300);
  };
  const matches=async()=>{const s=await run('read');return s.enabled&&s.value.slice(0,16)===target};
  const listener=(_e:unknown,method:string,p:any)=>{void(async()=>{
    if(method==='Fetch.requestPaused'){
      const r=p.request;
      if(['GET','HEAD','OPTIONS'].includes(r.method)){await wc.debugger.sendCommand('Fetch.continueRequest',{requestId:p.requestId});return}
      const publish=isNativePublishRequest(platform,r.url);
      const validationError=publish?validateRequest?.(r.postData||''):'';
      if(validationError){evidence.blocked=true;evidence.error=validationError;await wc.debugger.sendCommand('Fetch.failRequest',{requestId:p.requestId,errorReason:'Aborted'});return;}
      if(publish&&!evidence.forwarded&&requestHasSchedule(r.postData||'',at)){
        evidence.forwarded=true;networkId=p.networkId;
        await wc.debugger.sendCommand('Fetch.continueRequest',{requestId:p.requestId});
      }else{
        if(publish){evidence.blocked=true;evidence.error=evidence.forwarded?'已阻止重复定时提交':'平台请求未包含指定定时时间，已拦截提交'}
        await wc.debugger.sendCommand('Fetch.failRequest',{requestId:p.requestId,errorReason:'Aborted'});
      }
    }
    if(method==='Network.responseReceived'&&p.requestId===networkId)httpStatus=p.response.status;
    if(method==='Network.loadingFinished'&&p.requestId===networkId){
      const response=await wc.debugger.sendCommand('Network.getResponseBody',{requestId:p.requestId});
      let body=response.base64Encoded?Buffer.from(response.body,'base64').toString('utf8'):response.body;
      const data=JSON.parse(body);body='';
      evidence.accepted=scheduleResponseAccepted(platform,httpStatus,data);
      if(!evidence.accepted)evidence.error='平台未返回可确认的定时成功响应，请到平台核对';
    }
  })().catch(error=>{evidence.error='定时提交核验异常：'+String(error)});};
  return {
    prepare:async()=>{
      if(!await run('enable'))return false;await sleep(600);
      if(platform==='baijiahao'){
        for(const part of ['date','hour','minute']){
          if(!await run('baidu-'+part+'-open'))return false;await sleep(300);
          let selected=false;
          for(let n=0;n<3;n++){const r=await run('baidu-'+part+'-select');await sleep(250);if(r==='selected'){selected=true;break}if(r!=='scroll')break}
          if(!selected)return false;
        }
        await sleep(300);return matches();
      }
      if(!await run('open'))return false;await sleep(400);
      if(platform==='douyin'){
        await run('focus');await keyboard(target);
      }else{
        let selected=false;
        for(let n=0;n<3;n++){const r=await run('date');await sleep(250);if(r==='selected'){selected=true;break}if(r!=='next')break}
        if(!selected)return false;
        if(platform==='weixin'){
          if(!await run('clock-focus'))return false;await keyboard(target.slice(11));
        }else{
          if(platform==='kuaishou'){
            await run('confirm-picker');await sleep(300);await run('open');await sleep(200);
            const state=await run('read');
            if(!state.readOnly){await run('focus');await keyboard(target)}
          }
          if(!await matches()){
            if(!await run('hour'))return false;await sleep(250);
            if(!await run('minute'))return false;await sleep(250);
          }
          await run('confirm-picker');
        }
      }
      await run('blur');await sleep(500);
      return matches();
    },
    verify:matches,
    arm:async()=>{
      if(!wc.debugger.isAttached())wc.debugger.attach('1.3');
      await wc.debugger.sendCommand('Network.enable');wc.debugger.on('message',listener);armed=true;
      // Once ready, every outgoing write is blocked unless it is the first native
      // publication request and contains the user's exact scheduled instant.
      await wc.debugger.sendCommand('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
    },
    submitOnce:async()=>{
      await beforeSubmit?.();
      const clicked=await run('submit');
      if(clicked&&platform==='kuaishou'){
        await sleep(700);
        if(!evidence.forwarded&&await matches())await run('confirm-submit');
      }
      return clicked;
    },receipt:async()=>({...evidence}),sleep,now:Date.now,
    dispose:async()=>{
      // Keep the guard until the automation window closes. A page retry during
      // cleanup must not escape it after an ambiguous outcome.
      if(armed){const debuggerRef=wc.debugger;wc.once('destroyed',()=>debuggerRef.removeListener('message',listener));}
    },
  };
}
export function publishNativeSchedule(wc:Electron.WebContents,platform:Platform,at:string,validateRequest?:(body:string)=>string,beforeSubmit?:()=>Promise<void>){return submitNativeSchedule(electronNativeScheduleIO(wc,platform,at,validateRequest,beforeSubmit),at)}
