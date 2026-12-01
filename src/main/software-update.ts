import path from 'node:path';
import {app,ipcMain,type BrowserWindow} from 'electron';
import updater from 'electron-updater';
import downloadHelper from 'electron-updater/out/DownloadedUpdateHelper.js';
import type {SoftwareUpdate,UpdateAction} from '../shared/software-update';

class TeamUpdater extends updater.NsisUpdater {
  constructor(){
    super();
    this.downloadedUpdateHelper=new downloadHelper.DownloadedUpdateHelper(path.join(app.getPath('userData'),'update-cache'));
    this.autoDownload=false;
    this.autoInstallOnAppQuit=false;
    this.allowDowngrade=false;
    this.allowPrerelease=false;
    this.disableDifferentialDownload=true;
    this.installDirectory=path.dirname(process.execPath);
  }
}

export function registerUpdates(window:()=>BrowserWindow|null,canQuit:()=>boolean){
  const client=new TeamUpdater();
  let state:SoftwareUpdate={current:app.getVersion(),phase:'idle'};
  const notify=(next:Partial<SoftwareUpdate>)=>{
    state={...state,...next};
    const win=window();
    if(win&&!win.isDestroyed())win.webContents.send('updates:changed',state);
  };
  const failed=(error:unknown)=>notify({phase:'error',message:'更新未完成，可稍后重试。'+(error instanceof Error?error.message:String(error)).split('\n')[0].slice(0,240)});
  client.on('error',failed);
  client.on('update-available',info=>{
    const notes=typeof info.releaseNotes==='string'?info.releaseNotes:info.releaseNotes?.map(n=>n.note).join('\n');
    notify({phase:'available',version:info.version,notes:notes||String(info.releaseName||''),percent:0,message:undefined});
  });
  client.on('update-not-available',()=>notify({phase:'current',version:undefined,notes:undefined,percent:undefined,message:undefined}));
  client.on('download-progress',p=>notify({phase:'downloading',percent:Math.round(p.percent)}));
  client.on('update-downloaded',()=>notify({phase:'ready',percent:100,message:undefined}));
  const check=async()=>{
    if(!app.isPackaged){notify({phase:'idle',message:'安装版可检查 GitHub 更新'});return}
    if(['checking','downloading','installing','ready'].includes(state.phase))return;
    notify({phase:'checking',message:undefined});
    try{await client.checkForUpdates()}catch(error){failed(error)}
  };
  ipcMain.handle('updates:action',async(e,action?:UpdateAction)=>{
    const win=window();
    if(!win||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame)throw Error('仅可在助手主窗口操作升级');
    if(action==='check')await check();
    if(action==='download'&&state.phase==='available'){
      notify({phase:'downloading',percent:0,message:undefined});
      try{await client.downloadUpdate()}catch(error){failed(error)}
    }
    if(action==='install'&&state.phase==='ready'){
      if(!canQuit()){notify({message:'正在处理发布任务，请在完成后安装更新。'});return state}
      notify({phase:'installing',message:'正在保存数据并退出'});
      app.once('will-quit',()=>client.quitAndInstall(true,true));
      app.quit();
    }
    return state;
  });
  if(app.isPackaged&&!process.env.MULTIPUBLISH_LOCAL_SMOKE){
    const first=setTimeout(()=>void check(),7000);
    const periodic=setInterval(()=>void check(),4*3600000);
    first.unref();periodic.unref();
    app.once('will-quit',()=>{clearTimeout(first);clearInterval(periodic)});
  }
}
