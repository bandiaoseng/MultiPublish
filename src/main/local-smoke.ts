import { app, BrowserWindow, session } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BrowserManager } from './browser-manager';

// Runs only on explicit local QA invocation. It never opens a platform or publishes.
export async function localSmoke(window: BrowserWindow, output: string, browsers?: BrowserManager) {
  const result: Record<string, unknown> = { ok: false, version: app.getVersion() };
  try {
    let text = '';
    for (let retry = 0; retry < 50; retry++) {
      text = await window.webContents.executeJavaScript('document.body.innerText');
      if (text.includes('账号管理') && text.includes('视频发布')) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!text.includes('账号管理') || !text.includes('视频发布')) throw new Error('主界面未渲染');
    result.preload = await window.webContents.executeJavaScript(`(async () => {
      const api = window.multiPublish;
      if (!api) throw new Error('preload API missing');
      const data = await api.getData();
      return {version: await api.getVersion(), accounts: data.accounts.length, drafts: data.drafts.length, tasks: data.tasks.length};
    })()`);
    result.paths = Object.fromEntries(['userData', 'sessionData', 'temp', 'logs', 'crashDumps'].map(name => [name, app.getPath(name as 'userData')]));
    result.browserStoragePath = session.fromPartition('persist:local-smoke').storagePath;
    if(process.env.MULTIPUBLISH_TEAM_STATS_REGRESSION==='1'){
      if(!app.getPath('userData').includes('\\work\\'))throw Error('团队界面测试需要隔离目录');
      const {checkTeamPage}=await import('./team-smoke');
      result.team=await checkTeamPage(window);
    }
    if(process.env.MULTIPUBLISH_PUBLISH_FLOW_REGRESSION==='1'){
      if(!browsers)throw Error('Missing QA manager');
      const {runPublishFlowRegression}=await import('./publish-flow-regression');
      result.publishFlow=await runPublishFlowRegression(window,browsers,output);
    }
    if(process.env.MULTIPUBLISH_TRAY_BLINK_REGRESSION==='1'){
      const {runTrayBlinkRegression}=await import('./tray-blink-regression');
      result.trayBlink=await runTrayBlinkRegression();
    }
    if(process.env.MULTIPUBLISH_ADVANCED_SETTINGS_REGRESSION==='1'){
      if(!browsers)throw Error('Missing QA manager');
      const {runAdvancedSettingsRegression}=await import('./advanced-settings-regression');
      result.advancedSettings=await runAdvancedSettingsRegression(window,browsers);
    }
    if(process.env.MULTIPUBLISH_PLATFORM_SETTINGS_REGRESSION==='1'){
      if(!browsers)throw new Error('Missing QA browser manager');
      const {runPlatformSettingsRegression}=await import('./platform-settings-regression');
      result.platformSettings=await runPlatformSettingsRegression(window,browsers);
    }
    if (process.env.MULTIPUBLISH_PUBLISH_DEDUP_REGRESSION === '1') {
      if (!browsers) throw new Error('缺少本地发布测试入口');
      const { runPublishDedupRegression } = await import('./publish-dedup-regression');
      result.publishDedupRegression = await runPublishDedupRegression(window, browsers);
    }
    if (process.env.MULTIPUBLISH_COVER_REGRESSION === '1') {
      const { runCoverRegression } = await import('./cover-regression');
      result.coverRegression = await runCoverRegression(window);
    }
    if (process.env.MULTIPUBLISH_INBOX_REGRESSION === '1') {
      const { runInboxRegression } = await import('./inbox-regression');
      result.inboxRegression = await runInboxRegression(window, output);
    }
    if (process.env.MULTIPUBLISH_BAIJIAHAO_SMOKE === '1') {
      if (!app.getPath('userData').includes('\\work\\')) throw new Error('写入测试仅允许隔离的 work 测试目录');
      result.baijiahaoDataCompatibility = await window.webContents.executeJavaScript(`(async () => {
        const api = window.multiPublish;
        const before = await api.getData();
        await api.addAccount({platform:'baijiahao'});
        const after = await api.getData();
        const originalIds = new Set(before.accounts.map(a=>a.id));
        if (JSON.stringify(after.accounts.filter(a=>originalIds.has(a.id))) !== JSON.stringify(before.accounts)) throw new Error('旧账号记录被改变');
        if (JSON.stringify(after.accountSelections) !== JSON.stringify(before.accountSelections)) throw new Error('原平台勾选记录被改变');
        const added = after.accounts.at(-1);
        if (added.platform !== 'baijiahao' || added.name !== '百家号账号') throw new Error('新增账号不正确');
        let rejected = false;
        try { await api.createPublish({type:'video',title:'短',description:'',topics:[],mediaPaths:[],accountIds:[added.id]}); } catch { rejected = true; }
        if (!rejected) throw new Error('短标题未拦截');
        return {previousAccountsPreserved:true,newAccountPlatform:added.platform,shortTitleRejected:rejected};
      })()`);
      const video = process.env.MULTIPUBLISH_FIXTURE_VIDEO;
      const cover = process.env.MULTIPUBLISH_FIXTURE_COVER;
      if (video && cover) {
        result.customCoverPreserved = await window.webContents.executeJavaScript(`(async () => {
          const api=window.multiPublish;
          const data=await api.getData();
          const a=data.accounts.find(a=>a.platform==='baijiahao');
          const draft={type:'video',title:'这是百家号自选封面保存测试',description:'',topics:[],mediaPaths:[${JSON.stringify(video)}],coverPath:${JSON.stringify(cover)},accountIds:[a.id],platformOptions:{baijiahao:{baijiahaoDeclaration:'none'}}};
          const saved=await api.createPublish(draft);
          if(saved.drafts[0].coverPath!==draft.coverPath)throw new Error('手选封面被覆盖');
          return true;
        })()`);
      }
      await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('添加账号'))?.click()`);
      await new Promise(resolve => setTimeout(resolve, 500));
      const picker = await window.webContents.executeJavaScript('document.body.innerText');
      if (!picker.includes('百家号')) throw new Error('添加账号列表缺少百家号');
      result.baijiahaoPickerVisible = true;
    }
    const root=path.resolve(app.getPath('userData'));
    const within=(file:unknown)=>{const relative=path.relative(root,String(file));return !relative.startsWith('..')&&!path.isAbsolute(relative)};
    if(!Object.values(result.paths as Record<string,string>).every(within)||!within(result.browserStoragePath))throw Error('数据路径不在本次测试目录内');
    result.visibleText = text;
    await fs.mkdir(path.dirname(output), {recursive: true});
    await fs.writeFile(output + '.png', (await window.webContents.capturePage()).toPNG());
    result.ok = true;
  } catch (error) {
    result.error = String(error);
    result.visibleText = await window.webContents.executeJavaScript('document.body.innerText').catch(() => '');
    await fs.writeFile(output + '.png', (await window.webContents.capturePage()).toPNG()).catch(() => undefined);
  }
  await fs.writeFile(output, JSON.stringify(result, null, 2));
  app.exit(result.ok ? 0 : 1);
}
