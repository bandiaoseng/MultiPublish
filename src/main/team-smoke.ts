import type {BrowserWindow} from 'electron';

export function checkTeamPage(window:BrowserWindow) {
  return window.webContents.executeJavaScript(`(async()=>{
    const api=window.multiPublish, pause=ms=>new Promise(ok=>setTimeout(ok,ms));
    const wait=async(fn,label)=>{for(let i=0;i<50;i++){if(fn())return;await pause(100)}throw Error(label)};
    const visible=el=>!!el?.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
    const click=(label)=>{const el=Array.from(document.querySelectorAll('button,[role="menuitem"]')).find(b=>visible(b)&&b.textContent.replaceAll(' ','').trim()===label);if(!el)throw Error('找不到 '+label);el.click()};
    const before=await api.getData(),team=await api.getTeamStats();
    click('团队作品数据');await wait(()=>document.querySelector('.team-stats'),'团队页没有出现');
    click('平台与账号');await wait(()=>document.body.innerText.includes('登记同事的公开主页'),'缺少主页登记');
    const register=Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='登记并检查');
    if(!register?.disabled)throw Error('空主页链接未拦截');
    document.querySelector('.team-service-options summary').click();await wait(()=>document.body.innerText.includes('待配置获批应用'),'缺少平台接入状态');
    const labels=document.querySelector('.team-platforms').innerText;
    if(!labels.includes('待确认经营授权资格')||!labels.includes('暂缺只读接口'))throw Error('平台状态缺失');
    click('配对数据服务');await wait(()=>document.body.innerText.includes('服务配对码'),'配对表单缺失');
    const save=Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='验证并保存');
    if(!save?.disabled)throw Error('空配对信息未拦截');
    document.querySelector('.ant-modal-close').click();await pause(300);
    let blocked=0;
    for(const platform of ['weixin','douyin','kuaishou'])try{await api.addTeamSource({platform,name:'离线检查',scope:'materials'})}catch{blocked++}
    if(blocked!==3)throw Error('未配置平台应禁止创建连接');
    click('作品表现');await pause(250);
    const dataPane=document.querySelector('.team-stats').innerText;
    let performanceRows=0;
    if(team.posts.length){
      const table=document.querySelector('.team-performance');
      if(!table||table.querySelector('.ant-table-row-expand-icon'))throw Error('作品表现应直接列出各平台的发布记录');
      const headers=Array.from(table.querySelectorAll('thead th'),cell=>cell.innerText.trim());
      const owners=new Map(team.sources.map(s=>[s.id,s]));
      const expected=new Map(team.posts.filter(p=>owners.has(p.sourceId)).map(p=>[JSON.stringify([p.sourceId,p.key]),p]));
      const rows=()=>Array.from(table.querySelectorAll('tbody > tr[data-row-key]'));
      const platformName={douyin:'抖音',weixin:'视频号',kuaishou:'快手'};
      const labels={likes:'点赞',comments:'评论',favorites:'收藏',shares:'分享',plays:'播放'};
      function checkRows(period){
        const seen=new Set();
        for(const tr of rows()){
          const key=tr.getAttribute('data-row-key'),post=expected.get(key);
          if(!post||seen.has(key))throw Error('行与原发布记录无法一一对应');
          seen.add(key);
          const cell=label=>tr.cells[headers.indexOf(label)]?.innerText.trim();
          const owner=owners.get(post.sourceId);
          if(cell('平台')!==platformName[owner.platform]||cell('发布账号')!==owner.name||!cell('作品 / 工作成片')?.includes(post.title))throw Error('作品、账号或平台错行');
          for(const [metric,label] of Object.entries(labels)){
            const sample=period==='first'?post.firstSample:period==='day'?post.dayOne:post,number=sample?.counts[metric];
            const old=period==='latest'&&post.metricAt?.[metric]&&post.metricAt[metric]!==post.observed;
            const value=(number==null?'—':(sample.approximate.includes(metric)?'约 ':'')+number.toLocaleString('zh-CN'))+(old?'（旧）':'');
            if(cell(label)!==value)throw Error('单个平台的'+label+'不符');
          }
        }
        return seen.size;
      }
      performanceRows=checkRows('latest');
      if(performanceRows!==Math.min(25,expected.size)||!headers.includes('采样时间'))throw Error('首页可见行数或采样时间不符');
      document.querySelector('.team-filters input[value="first"]').click();
      await wait(()=>document.querySelector('.team-filters input[value="first"]')?.checked,'首次采集视图未切换');
      checkRows('first');
      document.querySelector('.team-filters input[value="day"]').click();
      await wait(()=>document.querySelector('.team-hint')?.innerText.includes('24 至 25'),'24 小时数据未切换');
      checkRows('day');
      document.querySelector('.team-filters input[value="latest"]').click();await pause(150);
    }else if(!dataPane.includes('登记同事主页后，这里会显示作品数据'))throw Error('空状态显示不正确');
    click('制作记录');await wait(()=>document.querySelector('.production-records'),'制作页没有出现');
    click('新建制作记录');await wait(()=>document.querySelector('.production-form'),'制作表单未打开');
    const button=label=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===label);
    if(!button('保存制作记录')?.disabled)throw Error('空的成片标题应拦截');
    const fill=(label,value)=>{
      const group=Array.from(document.querySelectorAll('.production-form label')).find(el=>el.firstChild?.textContent.trim()===label);
      const el=group?.querySelector('input,textarea');if(!el)throw Error('制作表单缺少 '+label);
      Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,value);
      el.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const title=team.posts[0]?.title.split('#')[0].trim()||'本地制作样片';
    fill('成片标题',title);fill('视频形式','黑板＋文字');fill('制作平台','Codex');fill('使用模型','离线样例');
    fill('版面','竖版');fill('时长','02:48');fill('备注','离线录入');fill('修改建议','修改开头');
    await wait(()=>!button('保存制作记录').disabled,'保存按钮没有就绪');click('保存制作记录');
    await wait(()=>!visible(document.querySelector('.production-form'))&&document.querySelector('.production-detail'),'制作记录保存或展开失败');
    const created=(await api.getTeamStats()).productions.find(r=>r.title===title&&r.notes==='离线录入');
    if(!created||created.duration!=='02:48'||created.layout!=='竖版'||created.tool!=='Codex'||created.revisions!=='修改开头')throw Error('制作记录字段未保存');
    const pane=document.querySelector('.production-detail');
    if(team.posts.length&&!pane.querySelector('.production-posts'))throw Error('已发现作品未归到新建制作记录');
    if(!team.posts.length&&!pane.innerText.includes('等待发现同事发布的作品'))throw Error('未发布的制作记录应单独显示');
    pane.querySelector('summary').click();await wait(()=>pane.innerText.includes('离线录入'),'制作详情未展开');
    click('编辑');await wait(()=>visible(document.querySelector('.production-form')),'编辑表单未打开');fill('备注','修改后的备注');
    await pause(100);click('保存制作记录');await wait(()=>!visible(document.querySelector('.production-form')),'编辑保存失败');
    const after=await api.getTeamStats();
    if(after.productions.filter(r=>r.id===created.id&&r.notes==='修改后的备注').length!==1)throw Error('修改制作记录后没有保留关联');
    if(JSON.stringify(team.sources)!==JSON.stringify(after.sources)||JSON.stringify(team.posts)!==JSON.stringify(after.posts))throw Error('制作记录编辑改变了已有帐号或作品');
    let renamedSourceId=null;
    if(team.sources.length&&team.posts.length){
      const owner=team.sources.find(s=>s.id===team.posts[0].sourceId);
      const index=team.sources.indexOf(owner),alias='改名验证同事';
      const nameButton=()=>document.querySelectorAll('.team-name-button')[index];
      const dialog=()=>Array.from(document.querySelectorAll('[role="dialog"]')).find(el=>visible(el)&&el.textContent.includes('修改账号名称'));
      const edit=async()=>{
        nameButton().click();await wait(()=>dialog()?.querySelector('input')?.value===owner.name,'改名前未载入原称呼');
      };
      const typeName=value=>{
        const input=dialog().querySelector('input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      };
      click('平台与账号');await wait(()=>nameButton(),'没有可点击的名称');
      await edit();typeName('只用于取消');
      click('取消');await wait(()=>!dialog(),'取消后仍有编辑框');
      if(nameButton().textContent!==owner.name)throw Error('取消改名改变了原称呼');
      await edit();typeName('   ');
      await wait(()=>dialog().querySelector('button.ant-btn-primary')?.disabled,'空名称没有被拦截');
      typeName('  '+alias+'  ');
      await wait(()=>!dialog().querySelector('button.ant-btn-primary').disabled,'保存名称按钮未就绪');
      dialog().querySelector('button.ant-btn-primary').click();
      await wait(()=>!dialog()&&nameButton()?.textContent===alias,'保存后列表未更新称呼');
      if(owner.publicNickname&&!nameButton().parentElement.textContent.includes(owner.publicNickname))throw Error('原平台昵称丢失');
      const saved=await api.getTeamStats();
      const expected=after.sources.map(s=>s.id===owner.id?{...s,name:alias,autoName:false}:s);
      if(JSON.stringify(expected)!==JSON.stringify(saved.sources)||JSON.stringify(after.posts)!==JSON.stringify(saved.posts)||
         JSON.stringify(after.productions)!==JSON.stringify(saved.productions))throw Error('改名影响到其他账号、作品或记录');
      click('作品表现');
      await wait(()=>Array.from(document.querySelectorAll('.team-performance tr[data-row-key]')).some(row=>
        JSON.parse(row.getAttribute('data-row-key'))[0]===owner.id&&Array.from(row.cells).some(c=>c.innerText.trim()===alias)),'作品表现未显示新称呼');
      click('制作记录');
      const recordRow=()=>Array.from(document.querySelectorAll('.production-records tr[data-row-key]')).find(row=>row.getAttribute('data-row-key')===created.id);
      await wait(()=>recordRow(),'找不到关联的制作记录');
      recordRow().querySelector('.ant-table-row-expand-icon-collapsed')?.click();
      await wait(()=>Array.from(document.querySelectorAll('.production-detail .production-posts tr[data-row-key]')).some(row=>
        JSON.parse(row.getAttribute('data-row-key'))[0]===owner.id&&row.cells[0]?.innerText.includes(alias)),'制作记录未显示新称呼');
      renamedSourceId=owner.id;
    }
    if(JSON.stringify(before)!==JSON.stringify(await api.getData()))throw Error('原发布数据发生改变');
    return {blockedPlatforms:blocked,emptyPairBlocked:true,existingDataUnchanged:true,works:team.posts.length,accounts:before.accounts.length,productionCreatedAndEdited:true,matchedExisting:team.posts.length>0,performanceRows,renamedSourceId};
  })()`);
}
