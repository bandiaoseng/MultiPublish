import {app,BrowserWindow} from 'electron';
import type {Tray} from 'electron';
import type {InboxManager} from './inbox-manager';
import {InboxTray} from './inbox-tray';

/** Real Electron Tray, synthetic inbox only. No platform or message requests. */
export async function runTrayBlinkRegression(){
  if(!app.getPath('userData').includes('\\work\\'))throw Error('Only isolated QA profiles');
  let entries:any[]=[];const inbox={get:()=>({entries,settings:{closeToTray:true}})} as unknown as InboxManager;
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true}});
  const controller=new InboxTray(win,inbox,()=>true);
  const tray=(controller as unknown as {tray:Tray}).tray;
  const original=tray.setImage.bind(tray),frames:string[]=[];
  tray.setImage=image=>{frames.push((image as Electron.NativeImage).toPNG().toString('base64'));original(image)};
  const pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
  const incoming={unread:true,kind:'private',direction:'incoming',conversationType:'direct'};
  try{
    controller.refresh();await pause(800);if(frames.length)throw Error('Empty inbox blinks');
    entries=[{...incoming,conversationType:'group'},{...incoming,direction:'outgoing'}];controller.refresh();await pause(800);if(frames.length)throw Error('Group/outgoing messages blink');
    entries=[incoming];controller.refresh();await pause(1500);
    if(frames.length!==3||frames[0]===frames[1]||frames[0]!==frames[2])throw Error('Real tray images did not alternate');
    let opened=0;const send=win.webContents.send.bind(win.webContents);win.webContents.send=(channel,...args)=>{if(channel==='inbox:show')opened++;send(channel,...args)};
    tray.emit('click');if(opened!==1||!win.isVisible())throw Error('Click did not open inbox');win.hide();
    entries=[];controller.refresh();const stopped=frames.length;await pause(800);if(frames.length!==stopped||frames.at(-1)!==frames[1])throw Error('Read-all did not restore steady normal icon');
    entries=[{...incoming,kind:'comment'}];controller.refresh();await pause(750);if(frames.length!==stopped+2)throw Error('New comment did not restart blinking');
    const before=frames.length;for(let i=0;i<10;i++)controller.refresh();await pause(750);if(frames.length!==before+1)throw Error('Refresh created multiple timers');
    controller.destroy();controller.destroy();const destroyed=frames.length;controller.refresh();await pause(800);if(frames.length!==destroyed)throw Error('Timer survived tray destruction');
    return {emptyInboxSteady:true,groupAndOutgoingIgnored:true,privateMessagesBlink:true,commentsBlink:true,twoDistinctFrames:true,clickOpensInbox:true,readAllStops:true,singleTimer:true,destroyStops:true,realMessages:0};
  }finally{controller.destroy();win.destroy()}
}
