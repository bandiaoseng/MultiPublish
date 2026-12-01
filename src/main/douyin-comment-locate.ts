import type { InboxEntry } from '../shared/inbox';

/** Runs in the creator page. Operates only the picker, list and the row's reply editor. */
export async function locateDouyinLegacyComment(target: InboxEntry) {
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const visible = (el: HTMLElement) => el.isConnected && !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const elements = (selector: string, parent: ParentNode = document) =>
    [...parent.querySelectorAll<HTMLElement>(selector)].filter(visible);
  const failure = (message: string) => ({ located: false, ready: false, message });
  const workIds = new Set([target.postId, new URL(target.sourceUrl).searchParams.get('item_id')].filter(Boolean));
  if (!workIds.size) return failure('缺少原作品编号，请在抖音评论管理中核对');
  const page = window as any;
  delete page.__mpInboxReply;

  function propsOf(element: HTMLElement) {
    const key = Object.keys(element).find(k => k.startsWith('__reactFiber'));
    let fiber = key && (element as any)[key];
    const props: any[] = [];
    for (let depth = 0; fiber && depth < 18; depth++, fiber = fiber.return) {
      if (depth && typeof fiber.type === 'string' && fiber.stateNode?.matches?.('li, [class*="cmt-item-"], [class*="item-container-"]')) break;
      if (fiber.memoizedProps) props.push(fiber.memoizedProps);
    }
    return props;
  }
  function scrollingParent(el: HTMLElement) {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.clientHeight && p.scrollHeight > p.clientHeight + 2 && /scroll|auto/.test(getComputedStyle(p).overflowY)) return p;
    }
    return null;
  }
  function advance(el: HTMLElement | null) {
    if (!el) return;
    el.scrollTop += Math.max(200, el.clientHeight * .9);
    el.dispatchEvent(new Event('scroll', { bubbles: true }));
  }

  const findPicker = () => elements('button').find(b => b.innerText.trim() === '选择作品');
  let picker = findPicker();
  const readyDeadline = Date.now() + 5000;
  while (!picker && Date.now() < readyDeadline) {
    await wait(200);
    picker = findPicker();
  }
  if (!picker) return failure('抖音未显示作品选择入口，请稍后重试');
  picker.click();
  const pickerOpenedAt = Date.now();
  let retriedPicker = false;
  let selected = false;
  const workDeadline = Date.now() + 22000;
  while (Date.now() < workDeadline) {
    const cards = [
      ...elements('.douyin-creator-interactive-list-items [class*="card-"]'),
      ...elements('[class*="item-container-"]').filter(el => el.querySelector('[class*="video-info-"]')),
    ];
    const matches = cards.filter(card => propsOf(card).some(props => [props.item, props].some(work =>
      work && [work.item_id_plain, work.item_id].some(id => id != null && workIds.has(String(id))))));
    if (matches.length > 1) return failure('抖音作品列表出现多个相同编号，已保留草稿');
    if (matches.length === 1) {
      matches[0].click();
      selected = true;
      break;
    }
    if (cards.length) {
      advance(scrollingParent(cards[cards.length - 1]));
    } else if (!retriedPicker && Date.now() - pickerOpenedAt > 2500 &&
               !elements('[role=dialog], .douyin-creator-interactive-list-items').length &&
               !document.body.innerText.includes('作品列表')) {
      // Some accounts redirect to another creator UI; its first rendered button can precede hydration.
      retriedPicker = true;
      findPicker()?.click();
    }
    await wait(250);
  }
  if (!selected) return failure('抖音作品列表中没有找到原视频，已保留回复草稿');

  const rowSelector = '[class*="cmt-item-"], [class*="container-"]';
  function rowMatches(row: HTMLElement, id: string) {
    return propsOf(row).some(p => [p, p.comment, p.commentInfo, p.item, p.data].some(c =>
      c && [c.comment_id, c.commentId, c.cid, c.id].some(value => value != null && String(value) === id)));
  }
  function commentRows() {
    const names = elements('[class*="cmt-name-"], [class*="username-"]');
    return [...new Set(names.map(n => n.closest<HTMLElement>(rowSelector)).filter((r): r is HTMLElement => !!r))];
  }
  function control(row: HTMLElement, label: string | RegExp) {
    const matches = elements('button,a,[role=button],span,div', row).filter(el => {
      if (el.closest(rowSelector) !== row && commentRows().some(other => other !== row && row.contains(other) && other.contains(el))) return false;
      const text = el.innerText.trim();
      return typeof label === 'string' ? text === label : label.test(text);
    });
    return matches.sort((a,b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0];
  }
  const commentDeadline = Date.now() + 17000;
  const expanded = new Set<HTMLElement>();
  while (Date.now() < commentDeadline) {
    const rows = commentRows();
    const matches = rows.filter(row => rowMatches(row, target.remoteId));
    if (matches.length > 1) return failure('抖音页面出现多个相同评论编号，已保留草稿');
    if (matches.length === 1) {
      const row = matches[0];
      const reply = control(row, '回复');
      if (!reply) return failure('已找到原评论，抖音未显示回复入口');
      row.scrollIntoView({block:'center'});
      reply.click();
      for (let attempt = 0; attempt < 20; attempt++) {
        const editors = elements('textarea,[contenteditable=true]', row).filter(el => {
          const label = (el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '').trim();
          return label.replace(/^回复\s*@?/, '').replace(/[：:]$/, '').trim() === target.author && /^回复/.test(label);
        });
        if (editors.length === 1 && rowMatches(row, target.remoteId)) {
          const placeholder = editors[0];
          const scope = placeholder.closest<HTMLElement>('[class*="cmt-editor-"],[class*="reply-content-"],[class*="reply-input"],[class*="input-container"]');
          if (!scope || !row.contains(scope)) return failure('抖音回复框与评论不在同一行，已保留草稿');
          // The old page uses a textarea as a placeholder and a separate editable div for input.
          placeholder.focus();
          await wait(100);
          const editable = elements('[contenteditable=true]', scope);
          if (editable.length > 1) return failure('该评论有多个输入框，已保留草稿');
          const editor = placeholder.isContentEditable ? placeholder : (editable[0] || placeholder);
          page.__mpInboxReply = {id:target.remoteId, row, editor, scope, author:target.author,
            filled:'', url:location.href, matchesTarget:() => row.isConnected && row.contains(editor) && scope.contains(editor) && rowMatches(row,target.remoteId)};
          return {located:true,ready:true,message:'已定位原评论，回复对象为 '+target.author};
        }
        await wait(150);
      }
      return failure('已找到原评论，但抖音没有显示对应用户的回复框');
    }
    if (target.threadId !== target.remoteId) {
      const root = rows.find(row => rowMatches(row, target.threadId));
      const more = root && control(root, /^(展开|查看|加载)(更多|全部|剩余|\s|\d|条)*回复/);
      if (more && !expanded.has(more)) { expanded.add(more); more.click(); await wait(400); continue; }
    }
    const last = rows.at(-1);
    if (last) advance(scrollingParent(last) || document.scrollingElement as HTMLElement);
    await wait(300);
  }
  return failure('已选择原视频，但抖音页面没有找到该条评论，已保留草稿');
}
