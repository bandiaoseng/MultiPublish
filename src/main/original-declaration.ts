/** Xiaohongshu requires a separate consent + confirm step before its switch is on. */
export function xiaohongshuOriginalDom(action:string,desired:boolean){
  const visible=(e:Element|null):e is HTMLElement=>!!e&&e.getClientRects().length>0;
  const card=[...document.querySelectorAll<HTMLElement>('.custom-switch-card')].find(e=>visible(e)&&e.querySelector('.has-tips')?.textContent?.trim()==='原创声明');
  const input=card?.querySelector<HTMLInputElement>('input[type=checkbox]');
  const dialog=[...document.querySelectorAll<HTMLElement>('.originalContainer')].find(visible);
  if(action==='read')return {found:!!input,checked:input?.checked,dialog:!!dialog};
  if(action==='toggle'){
    if(!input)return false;if(input.checked===desired)return true;
    input.click();return true;
  }
  if(action==='agree'&&desired&&dialog){
    const agreement=dialog.querySelector<HTMLInputElement>('input[type=checkbox]');if(!agreement)return false;
    if(!agreement.checked)(agreement.closest<HTMLElement>('.d-checkbox')||agreement).click();return true;
  }
  if(action==='confirm'&&desired&&dialog){
    const b=[...dialog.querySelectorAll<HTMLButtonElement>('button')].find(e=>e.textContent?.trim()==='声明原创'&&!e.disabled);
    b?.click();return !!b;
  }
  return false;
}
export async function ensureXiaohongshuOriginal(wc:Electron.WebContents,desired:boolean){
  for(const frame of [...new Set([wc.mainFrame,...wc.mainFrame.framesInSubtree])]){
    const run=(action:string)=>frame.executeJavaScript('('+xiaohongshuOriginalDom.toString()+')('+JSON.stringify(action)+','+desired+')') as Promise<any>;
    const initial=await run('read').catch(()=>null);if(!initial?.found)continue;
    if(initial.checked===desired&&!initial.dialog)return {ok:true,checked:desired};
    if(!initial.dialog)await run('toggle');await new Promise(r=>setTimeout(r,400));
    if(desired){await run('agree');await new Promise(r=>setTimeout(r,250));await run('confirm');await new Promise(r=>setTimeout(r,500));}
    const final=await run('read');return {ok:final.found&&!final.dialog,checked:final.checked};
  }
  return {ok:false,checked:undefined};
}

export function weixinOriginalConsentDom(action:string,desired:boolean){
  const visible=(e:Element)=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const dialog=[...document.querySelectorAll<HTMLElement>('.weui-desktop-dialog,[role="dialog"]')].find(e=>visible(e)&&/原创权益/.test(e.innerText)&&/我已阅读/.test(e.innerText));
  if(action==='read')return !!dialog;
  if(!dialog)return false;
  if(action==='agree'&&desired){
    const label=[...dialog.querySelectorAll<HTMLElement>('label')].find(e=>/我已阅读/.test(e.innerText));
    const input=(label||dialog).querySelector<HTMLInputElement>('input[type="checkbox"]');
    if(!input)return false;if(!input.checked)(label||input).click();return true;
  }
  if(action==='finish'){
    const text=desired?'声明原创':'取消';
    const button=[...dialog.querySelectorAll<HTMLElement>('button,[role="button"],.weui-desktop-btn')].find(e=>e.innerText.trim()===text&&!(e as HTMLButtonElement).disabled&&!e.className.includes('disabled'));
    button?.click();return !!button;
  }
  return false;
}
export async function finishWeixinOriginalConsent(wc:Electron.WebContents,desired:boolean){
  for(const f of [...new Set([wc.mainFrame,...wc.mainFrame.framesInSubtree])]){
    const run=(action:string)=>f.executeJavaScript(`(${weixinOriginalConsentDom.toString()})(${JSON.stringify(action)},${desired})`);
    if(!await run('read').catch(()=>false))continue;
    if(desired){await run('agree');await new Promise(r=>setTimeout(r,300))}
    await run('finish');await new Promise(r=>setTimeout(r,400));
    if(await run('read'))throw Error('视频号原创声明确认未完成，请检查平台授权弹窗');
  }
}
