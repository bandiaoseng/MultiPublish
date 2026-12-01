import type {Platform} from '../shared/types';

/** Self-contained functions executed in the publisher frame; no framework internals. */
export function nativeScheduleDom(platform:Platform,action:string,target:string){
  const visible=(e:Element|null):e is HTMLElement=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const all=(selector:string,root:ParentNode=document)=>[...root.querySelectorAll<HTMLElement>(selector)].filter(visible);
  const text=(e:Element)=>e.textContent?.trim()||'';
  const exact=(selector:string,value:string,root:ParentNode=document)=>all(selector,root).find(e=>text(e)===value);
  const click=(e:HTMLElement|undefined|null)=>{if(!e||(e as HTMLButtonElement).disabled||/disabled/.test(e.className))return false;e.scrollIntoView({block:'center'});e.click();return true};
  const label=platform==='weixin'?exact('.post-time-wrap label','定时'):exact('label','定时发布');
  const originalInput=platform==='xiaohongshu'?document.querySelector<HTMLInputElement>('.post-time-wrapper input[type=checkbox]'):label?.querySelector<HTMLInputElement>('input');
  const modal=all('[role=dialog],.cheetah-modal').find(e=>/定时发布/.test(text(e)));
  const selector=platform==='douyin'?'input[placeholder="日期和时间"]':platform==='kuaishou'?'input[placeholder="选择日期时间"]':platform==='weixin'?'input[placeholder="请选择发表时间"]':platform==='xiaohongshu'?'.post-time-wrapper input.d-text':'.cheetah-picker input';
  const input=all(selector,platform==='baijiahao'?(modal||document):document)[0] as HTMLInputElement|undefined;
  if(action==='read'){
    let value=input?.value||'';
    if(platform==='baijiahao'&&modal){
      const fields=all('.timepublish-wrap .cheetah-select-selection-item',modal).map(text),date=fields[0]?.match(/(\d+)月(\d+)日/);
      if(date&&fields.length===3)value=target.slice(0,4)+'-'+date[1].padStart(2,'0')+'-'+date[2].padStart(2,'0')+' '+String(parseInt(fields[1])).padStart(2,'0')+':'+String(parseInt(fields[2])).padStart(2,'0');
    }
    return {found:!!(label||originalInput||modal||(platform==='baijiahao'&&exact('button','定时发布'))),enabled:platform==='baijiahao'?!!modal:originalInput?.checked===true,value,selector,readOnly:input?.readOnly===true};
  }
  if(platform==='baijiahao'&&action.startsWith('baidu-')){
    const [,part,operation]=action.split('-');
    const field=document.querySelector<HTMLInputElement>('#select-'+part);
    if(!field||!modal)return false;
    if(operation==='open'){const e=field.closest('.cheetah-select')?.querySelector('.cheetah-select-selector');e?.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));return !!e}
    const values={date:Number(target.slice(5,7))+'月'+Number(target.slice(8,10))+'日',hour:Number(target.slice(11,13))+'点',minute:Number(target.slice(14,16))+'分'};
    const wanted=values[part as keyof typeof values];
    const dropdown=all('.cheetah-select-dropdown')[0];if(!dropdown)return false;
    const option=all('.cheetah-select-item-option',dropdown).find(e=>text(e)===wanted&&!e.className.includes('disabled'));
    if(option)return click(option)?'selected':false;
    const holder=dropdown.querySelector<HTMLElement>('.rc-virtual-list-holder');
    if(holder){holder.scrollTop=(part==='hour'?Number(target.slice(11,13)):Number(target.slice(14,16)))*32;holder.dispatchEvent(new Event('scroll',{bubbles:true}));return 'scroll'}
    return false;
  }
  if(action==='enable'){
    if(platform==='baijiahao')return !!modal||click(exact('button','定时发布'));
    if(originalInput?.checked)return true;
    return click(platform==='xiaohongshu'?originalInput:label);
  }
  if(action==='open'){
    if(!input)return false;input.scrollIntoView({block:'center'});input.blur();input.focus();input.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));input.click();return true;
  }
  if(action==='focus'){
    if(!input)return false;input.focus();input.select();return true;
  }
  if(action==='date'){
    const [year,month,day]=target.slice(0,10).split('-').map(Number);
    const prefix=platform==='baijiahao'?'cheetah':'ant';
    if(platform==='kuaishou'||platform==='baijiahao'){
      const p=all('.'+prefix+'-picker-dropdown')[0];if(!p)return false;
      const cell=p.querySelector<HTMLElement>('td[title="'+target.slice(0,10)+'"]:not(.'+prefix+'-picker-cell-disabled) .'+prefix+'-picker-cell-inner');
      if(cell)return click(cell)?'selected':false;
      return click(p.querySelector<HTMLElement>('.'+prefix+'-picker-header-next-btn'))?'next':false;
    }
    if(platform==='weixin'){
      const p=all('.weui-desktop-picker__panel_day')[0];if(!p)return false;
      const labels=all('.weui-desktop-picker__panel__label',p).map(text);
      if(!labels.includes(year+'年')||!labels.some(s=>Number(s.replace('月',''))===month))return click(p.querySelector<HTMLElement>('.weui-desktop-btn__icon__right'))?'next':false;
      const dayCell=all('.weui-desktop-picker__table a',p).find(e=>text(e)===String(day)&&!/faded|disabled/.test(e.className));
      return click(dayCell)?'selected':false;
    }
    if(platform==='xiaohongshu'){
      const p=all('.d-datepicker-header')[0];if(!p)return false;
      const labels=all('.d-datepicker-selector h6',p).map(text);
      if(!labels.includes(year+'年')||!labels.some(s=>Number(s.replace('月',''))===month))return click(all('.d-icon',p)[2])?'next':false;
      // Adjacent-month cells precede/follow the current month. Require the unique enabled cell.
      const candidates=all('.d-datepicker-cell-main').filter(e=>text(e)===String(day)&&!/disabled/.test(e.closest('[class*="datepicker-cell"]')?.className||''));
      if(candidates.length!==1)return false;
      return click(candidates[0])?'selected':false;
    }
    return false;
  }
  if(action==='clock-focus'){
    const e=all('input[placeholder="请选择时间"]')[0] as HTMLInputElement|undefined;
    if(!e)return false;e.focus();e.select();return true;
  }
  if(action==='hour'||action==='minute'){
    const part=target.slice(11).split(':')[action==='hour'?0:1];
    const prefix=platform==='baijiahao'?'cheetah':'ant';
    const bars=all(platform==='xiaohongshu'?'.d-timepicker-timebar':'.'+prefix+'-picker-dropdown .'+prefix+'-picker-time-panel-column');
    const bar=bars[action==='hour'?0:1];if(!bar)return false;
    const e=all(platform==='xiaohongshu'?'.d-timepicker-time':'.'+prefix+'-picker-time-panel-cell',bar).find(e=>text(e)===part&&!/disabled/.test(e.className));
    return click(e);
  }
  if(action==='confirm-picker'){
    const p=platform==='baijiahao'?'cheetah':'ant';
    const b=all('.'+p+'-picker-dropdown .'+p+'-picker-ok button')[0];
    return !b||click(b);
  }
  if(action==='blur'){
    (document.activeElement as HTMLElement)?.blur();
    // Focus another ordinary field so date-picker controlled state is committed.
    all('input[placeholder*="标题"],textarea')[0]?.focus();return true;
  }
  if(action==='submit'){
    if(platform==='baijiahao')return !!modal&&click(exact('button','确定',modal)||exact('button','确认',modal)||exact('button','定时发布',modal));
    const title=platform==='weixin'?'发表':'发布';
    const candidates=all('button').filter(e=>text(e)===title&&!(e as HTMLButtonElement).disabled);
    if(candidates.length!==1)return false;
    return click(candidates[0]);
  }
  if(action==='confirm-submit'&&platform==='kuaishou'){
    const dialog=all('.ant-modal-confirm')[0];if(!dialog||!/发布/.test(text(dialog))||/失败|错误|风险|验证/.test(text(dialog)))return false;
    const b=all('button',dialog).find(e=>/^(确定|确认|确认发布|确定发布|发布)$/.test(text(e)));
    return click(b);
  }
  return false;
}
