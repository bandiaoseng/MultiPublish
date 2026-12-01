import { app } from 'electron';
import type { BrowserWindow } from 'electron';
import type { BrowserManager } from './browser-manager';

/** Exercises real IPC against an isolated fixture store with publication stubbed out. */
export async function runPublishDedupRegression(window: BrowserWindow, browsers: BrowserManager) {
  if (!app.getPath('userData').includes('\\work\\')) throw new Error('仅允许隔离测试目录');
  const js = (code: string) => window.webContents.executeJavaScript(`(async()=>{${code}})()`);
  const before = await js('return await window.multiPublish.getData()');
  if (before.accounts.length !== 5 || !before.accounts.every((a: {id: string}) => a.id.startsWith('qa-'))) throw new Error('仅允许虚构测试账号');
  let publishAttempts = 0;
  const real = browsers.autoPublish;
  browsers.autoPublish = async () => { publishAttempts++; throw new Error('离线测试禁止发布'); };
  window.webContents.session.webRequest.onBeforeRequest({urls: ['http://*/*','https://*/*']}, (_d, cb) => cb({cancel:true}));
  try {
    await js(`await window.multiPublish.retryTask('qa-ks-success');await window.multiPublish.retryTask('qa-wx-success');await Promise.all([window.multiPublish.retryTask('qa-wx-previous'),window.multiPublish.retryTask('qa-wx-previous')]);`);
    const after = await js('return await window.multiPublish.getData()');
    if (publishAttempts) throw new Error('成功记录错误地进入发布流程');
    for (const id of ['qa-ks-success','qa-wx-success']) {
      if (JSON.stringify(before.tasks.find((t: {id: string})=>t.id===id)) !== JSON.stringify(after.tasks.find((t: {id: string})=>t.id===id))) throw new Error('原成功记录被改变');
    }
    const skipped = after.tasks.find((t: {id: string})=>t.id==='qa-wx-previous');
    if (skipped.status !== 'success' || !skipped.message.includes('已跳过重复提交')) throw new Error('跨批次未拦截重复任务');
    if (JSON.stringify(before.accounts) !== JSON.stringify(after.accounts)) throw new Error('账号被改变');
    const click = async (label: string, selector = 'button,[role="menuitem"]') => {
      await js(`const e=Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(x=>x.textContent.replace(/\\s/g,'')===${JSON.stringify(label.replace(/\s/g,''))});if(!e)throw new Error('找不到'+${JSON.stringify(label)});e.click();`);
      await new Promise(r=>setTimeout(r,350));
    };
    await click('视频发布');
    await click('发布记录');
    await click('查看详情');
    const visible = await js(`const rows=Array.from(document.querySelectorAll('.ant-modal .ant-table-row')).filter(r=>r.textContent.includes('发布成功'));return {count:rows.length,hasRetry:rows.some(r=>Array.from(r.querySelectorAll('button')).some(b=>b.textContent.includes('重新发布')))};`);
    if (!visible.count || visible.hasRetry) throw new Error('成功记录仍有重发入口');
    return {existingSuccessUnchanged:true,previousBatchSkipped:true,accountsUnchanged:true,successRetryButtonRemoved:true,publishAttempts};
  } finally { browsers.autoPublish = real; }
}
