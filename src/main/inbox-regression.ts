import { app, BrowserWindow } from 'electron';
import { promises as fs } from 'node:fs';

/** Explicit isolated renderer QA. Never opens a platform or sends a message. */
export async function runInboxRegression(win:BrowserWindow, output:string) {
  if(!app.getPath('userData').includes('\\work\\inbox\\'))throw new Error('消息界面检查仅允许隔离目录');
  const result=await win.webContents.executeJavaScript(`(async()=>{
    const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const api=window.multiPublish, before=await api.getData(), data=await api.getInbox();
    if(!data.entries.length)throw new Error('缺少界面测试消息');
    const menu=[...document.querySelectorAll('[role=menuitem]')].find(e=>e.innerText.includes('消息中心'));
    if(!menu)throw new Error('缺少消息中心菜单');menu.click();await pause(400);
    const all=[...document.querySelectorAll('.inbox-filter-list button')].find(e=>e.innerText==='全部消息');all.click();await pause(200);
    const cards=document.querySelectorAll('.inbox-message');if(cards.length!==data.entries.length)throw new Error('消息列表数量不匹配');cards[0].click();await pause(250);
    const input=document.querySelector('.inbox-composer textarea');if(!input)throw new Error('缺少回复编辑框');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'这是保留的本地草稿');input.dispatchEvent(new Event('input',{bubbles:true}));await pause(600);
    const after=await api.getInbox();if(!after.entries.some(e=>e.replyDraft==='这是保留的本地草稿'))throw new Error('回复草稿未保存');
    if(JSON.stringify(await api.getData())!==JSON.stringify(before))throw new Error('原有账号或发布数据被更改');
    const shell=document.querySelector('.inbox-shell').getBoundingClientRect(),detail=document.querySelector('.inbox-detail').getBoundingClientRect();
    const sendButton=[...document.querySelectorAll('.inbox-composer button')].find(e=>e.innerText.includes('发送回复'));
    if(detail.width<300||shell.right>innerWidth+2||shell.bottom>innerHeight+2||!sendButton||sendButton.getBoundingClientRect().bottom>innerHeight)throw new Error('消息界面或回复框超出窗口');
    return {menu:true,messageCount:cards.length,draftSaved:true,accountDataUnchanged:true,replyButtonPresent:!![...document.querySelectorAll('button')].find(e=>e.innerText.includes('发送回复')),layout:{width:Math.round(shell.width),detailWidth:Math.round(detail.width)},visibleText:document.querySelector('.inbox-shell').innerText};
  })()`);
  win.webContents.invalidate();await new Promise(resolve=>setTimeout(resolve,300));
  await fs.writeFile(output+'.inbox.png',(await win.webContents.capturePage()).toPNG());
  return result;
}
