import type { InboxEntry } from '../shared/inbox';

/** Runs in the creator page. Operates only the picker, list and the row's reply editor. */
export async function locateDouyinComment(target: InboxEntry) {
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const visible = (el: HTMLElement) => el.isConnected && !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const elements = (selector: string, parent: ParentNode = document) =>
    [...parent.querySelectorAll<HTMLElement>(selector)].filter(visible);
  const failure = (message: string) => ({ located: false, ready: false, message });
  const query = new URL(target.sourceUrl).searchParams;
  const workIds = new Set([target.postId, query.get('item_id'), query.get('aweme_id')].filter(Boolean));
  const rowSelector = '[class*="cmt-item-"], [class*="container-"]';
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
    el.scrollTop += Math.max(1, el.clientHeight * .85);
    el.dispatchEvent(new Event('scroll', { bubbles: true }));
  }

  const findPicker = () => elements('button').find(b => b.innerText.trim() === '选择作品');
  async function selectWork(picker: HTMLElement) {
    picker.click();
    const openedAt = Date.now();
    let retried = false;
    while (Date.now() - openedAt < 22000) {
      const cards = [...new Set([
        ...elements('.douyin-creator-interactive-list-items [class*="card-"]'),
        ...elements('[class*="item-container-"]').filter(el => el.querySelector('[class*="video-info-"]')),
      ])];
      const matches = cards.filter(card => propsOf(card).some(props =>
        [props.item, props.work, props.video, props.data, props].some(work => work &&
          [work.item_id_plain, work.item_id, work.aweme_id, work.itemId, work.awemeId].some(id => id != null && workIds.has(String(id))))));
      if (matches.length > 1) return failure('抖音作品列表出现多个相同编号，已保留草稿');
      if (matches.length === 1) {
        matches[0].click();
        return;
      }
      if (cards.length) {
        advance(scrollingParent(cards[cards.length - 1]));
      } else if (!retried && Date.now() - openedAt > 2500 &&
                 !elements('[role=dialog], .douyin-creator-interactive-list-items').length &&
                 !document.body.innerText.includes('作品列表')) {
        // The first rendered picker can precede hydration on accounts that redirect.
        retried = true;
        findPicker()?.click();
      }
      await wait(250);
    }
    return failure('在抖音作品列表里没有找到这条评论所属的视频，回复草稿已保留');
  }

  function rowMatches(row: HTMLElement, id: string) {
    const explicit = row.dataset.commentId;
    if (explicit) return explicit === id;
    for (const props of propsOf(row)) {
      for (const item of [props.comment, props.commentInfo, props.item, props.data, props]) {
        const value = item?.comment_id ?? item?.commentId ?? item?.cid ?? item?.id;
        if (value != null) return String(value) === id;
      }
    }
    return false;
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
  // Some creator pages ignore the work in the incoming URL and open their default work.
  const currentHasTarget = () => commentRows().some(row => rowMatches(row, target.remoteId));
  const readyDeadline = Date.now() + 5000;
  while (!currentHasTarget() && !findPicker() && Date.now() < readyDeadline) await wait(200);
  const picker = findPicker();
  if (!currentHasTarget() && workIds.size && picker) {
    const problem = await selectWork(picker);
    if (problem) return problem;
  }

  const commentDeadline = Date.now() + 22000;
  let lastExpansion: { button: HTMLElement; at: number } | undefined;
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
            filled:'', url:location.href, matchesTarget:() => {
              const matches = commentRows().filter(node => rowMatches(node, target.remoteId));
              return matches.length === 1 && matches[0] === row && row.contains(editor) && scope.contains(editor);
            }};
          return {located:true,ready:true,message:'已定位原评论，回复对象为 '+target.author};
        }
        await wait(150);
      }
      return failure('已找到原评论，但抖音没有显示对应用户的回复框');
    }
    if (target.threadId !== target.remoteId) {
      const root = rows.find(row => rowMatches(row, target.threadId));
      const more = root && control(root, /^(展开|查看|加载)(更多|全部|剩余|\s|\d|条|个)*回复/);
      if (more) {
        // A paginated thread may reuse the same button for subsequent batches.
        if (lastExpansion?.button !== more || Date.now() - lastExpansion.at >= 1500) {
          lastExpansion = {button:more, at:Date.now()};
          more.click();
        }
        await wait(300);
        continue;
      }
    }
    const last = rows.at(-1);
    if (last) advance(scrollingParent(last) || document.scrollingElement as HTMLElement);
    await wait(300);
  }
  return failure('在抖音页面没有找到这条评论，回复草稿已保留');
}
