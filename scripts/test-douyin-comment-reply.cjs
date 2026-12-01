// Run from Node so Electron's Windows exit status and assertions are both checked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multipublish-comment-test-'));
  const {spawnSync} = require('node:child_process');
  const child = spawnSync(require('electron'), [__filename, dir], {stdio:'inherit', windowsHide:true, timeout:180000});
  if (child.error) throw child.error;
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'));
  assert.equal(child.status, 0, report.error);
  assert.ok(report.ok, report.error);
  console.log(report.checks.join('\n'));
} else {
  run(process.argv.at(-1));
}

async function run(dir) {
  const {app, session} = require('electron');
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
  const report = {ok:false, checks:[]};
  const ts = require('typescript');
  require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions:{esModuleInterop:true, target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS}
  }).outputText, file);
  const {InboxManager} = require('../src/main/inbox-manager.ts');
  const {mergeInbox} = require('../src/main/inbox-core.ts');
  const account = {id:'local-reply-fixture', name:'示例', platform:'douyin'};
  let scenario = 'paged';
  const submissions = [];
  let manager;
  try {
    app.on('window-all-closed', () => {});
    await app.whenReady();
    const ses = session.fromPartition('persist:account-'+account.id);
    await ses.protocol.handle('https', async req => {
      const url = new URL(req.url);
      if (url.origin === 'https://creator.douyin.com' && req.method === 'GET' && url.pathname.endsWith('/interactive/comment')) {
        const html = '<!doctype html><meta charset="utf-8"><body><script>('+renderPage.toString()+')('+JSON.stringify(scenario)+')</script>';
        return new Response(html, {headers:{'Content-Type':'text/html; charset=utf-8'}});
      }
      if (req.method === 'POST') {
        const form = new URLSearchParams(await req.text());
        submissions.push([url.pathname, form.get('comment_id'), form.get('text')]);
        return Response.json({status_code:0});
      }
      return new Response('', {status:404});
    });
    manager = new InboxManager(()=>[account], ()=>{}, ()=>{});
    await manager.load();
    await manager.store.update(data => mergeInbox(data, account, 'comment', [{
      remoteId:'1234567890123456789', threadId:'1234567890123456000', postId:'work-target',
      authorId:'local-person', author:'同名用户', text:'[666][666][666]', context:'示例作品',
      sourceUrl:'https://creator.douyin.com/creator-micro/interactive/comment?aweme_id=work-target',
      direction:'incoming'
    }], Date.now(), true));
    const entry = () => manager.get().entries[0];
    const id = entry().id;
    for (const mode of ['paged','current','duplicate','missing','legacy']) {
      scenario = mode;
      if (mode === 'legacy') {
        await manager.store.update(data => {
          const item = data.entries[0];
          item.remoteId = '@old-comment';
          item.threadId = item.remoteId;
        });
      }
      const text = '仅本地测试 '+mode;
      const before = submissions.length;
      if (mode === 'duplicate' || mode === 'missing') {
        await assert.rejects(manager.reply(id, text), mode === 'duplicate' ? /多个相同评论/ : /没有找到.*评论/);
        assert.equal(submissions.length,before);
        assert.equal(entry().replyDraft,text);
      } else {
        const first = manager.reply(id, text);
        await assert.rejects(manager.reply(id,text), /正在发送/);
        assert.equal((await first).status, 'sent');
        assert.deepEqual(submissions.slice(before), [['/aweme/v1/creator/comment/reply', entry().remoteId, text]]);
        assert.equal(entry().replyDraft, '');
      }
      report.checks.push('PASS '+mode);
    }
    report.ok=true;
  } catch (e) {
    report.error=String(e.stack || e);
  } finally {
    if (manager) await manager.destroy();
    fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(report));
    app.exit(report.ok ? 0 : 1);
  }
}

// This page deliberately ignores the URL's work parameter, as the creator UI can do.
function renderPage(mode) {
  const target=mode==='legacy' ? '@old-comment' : '1234567890123456789', root='1234567890123456000';
  document.body.innerHTML = '<button id="picker">选择作品</button><div id="works"></div><div id="comments" style="height:160px;overflow:auto"></div><textarea></textarea>';
  const works=document.querySelector('#works'), comments=document.querySelector('#comments');
  const identify=(el, props)=>{el.__reactFiber$fixture={memoizedProps:props}};
  function row(id) {
    const el=document.createElement('div');
    el.className='container-comment';
    el.innerHTML='<span class="username-name">同名用户</span><img alt="[666]"><button>回复</button>';
    identify(el,mode==='legacy' ? {comment:{comment_id:id}} : {id});
    el.querySelector('button').onclick=()=>{
      const scope=document.createElement('div'); scope.className='reply-content-local';
      scope.innerHTML='<textarea placeholder="回复 同名用户："></textarea><button>发送</button>';
      if (mode==='legacy') scope.querySelector('button').insertAdjacentHTML('beforebegin','<div contenteditable="true"></div>');
      el.append(scope);
      scope.querySelector('button').onclick=()=>fetch('/aweme/v1/creator/comment/reply',{
        method:'POST',body:new URLSearchParams({comment_id:id,text:scope.querySelector('[contenteditable]')?.innerText || scope.querySelector('textarea').value})
      });
    };
    comments.append(el);
    return el;
  }
  function showComments() {
    works.replaceChildren(); comments.replaceChildren();
    row('other');
    if(mode==='missing') return;
    if(mode==='duplicate'){row(target);row(target);return}
    if(mode==='legacy'){row(target);return}
    comments.insertAdjacentHTML('beforeend','<div style="height:600px"></div>');
    comments.onscroll=()=>{
      comments.onscroll=null;
      const parent=row(root), more=document.createElement('button');
      more.innerText='展开更多回复'; parent.append(more);
      let batches=0;
      more.onclick=()=>{if(++batches===2){more.remove();row(target)}else{row('other-child')}};
    };
  }
  if(mode==='current') {document.querySelector('#picker').remove();row(target);return}
  row('other');
  document.querySelector('#picker').onclick=()=>{
    works.className='douyin-creator-interactive-list-items';
    works.style.cssText='height:160px;overflow:auto';
    function card(id) {
      const el=document.createElement('div');el.className='card-fixture';el.innerText='示例作品';
      identify(el,{item:{aweme_id:id}});works.append(el);
      el.onclick=id==='work-target' ? showComments : ()=>{document.body.innerHTML='错选作品'};
    }
    card('wrong-work');
    works.insertAdjacentHTML('beforeend','<div style="height:600px"></div>');
    works.onscroll=()=>{works.onscroll=null;card('work-target')};
  };
}
