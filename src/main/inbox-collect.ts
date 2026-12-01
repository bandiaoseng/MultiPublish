import type { Platform } from '../shared/types';
import type { InboxCandidate, InboxKind, InboxCollectionState } from '../shared/inbox';

// Official-page request shapes cross-checked with Social Harvest (Apache-2.0).
// Modified for Electron, bounded incremental reads, strict errors, and no credential export.
export async function collectInbox(platform: Platform, kind: InboxKind, known: string[] = [], previous: InboxCollectionState = {}) {
  const page = window as any, items: InboxCandidate[] = [], started = Date.now();
  let recognized = false, limited = false, workCount = 0, error = '';
  const collectionState: InboxCollectionState = {};
  const str = (v: any) => v == null ? '' : String(v);
  const ms = (v: any) => { const n = Number(v); return n > 0 ? (n < 1e11 ? n * 1000 : n) : undefined; };
  const source = location.origin + location.pathname;
  const add = (item: InboxCandidate) => { if (item.remoteId && item.text) items.push(item); };
  const pause = () => new Promise(resolve => setTimeout(resolve, 120));
  const fetchJson = async (route: string, params: Record<string, any> = {}, post = false) => {
    const url = new URL(route, location.origin), headers: Record<string,string> = {};
    if (platform === 'douyin') { params = { aid: 2906, ...params }; headers['agw-js-conv'] = 'str'; }
    if (!post) for (const [k,v] of Object.entries(params)) url.searchParams.set(k, str(v));
    else headers['Content-Type'] = 'application/json;charset=UTF-8';
    if(platform==='weixin'){headers.Accept='application/json, text/plain, */*';headers['X-Requested-With']='XMLHttpRequest';}
    const response = await fetch(url.href, { method: post ? 'POST' : 'GET', credentials: 'include', headers, body: post ? JSON.stringify(params) : undefined, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('消息接口请求失败（' + response.status + '）');
    const raw = await response.text();
    const data = (JSON.parse as any)(raw, (_key: string, value: any, context: any) => typeof value === 'number' && !Number.isSafeInteger(value) && context?.source ? context.source : value);
    const code = data.status_code ?? data.errno ?? data.errCode ?? data.errcode ?? data.base_resp?.ret;
    if (code !== undefined && Number(code) !== 0) throw new Error('平台消息接口未授权或返回错误：' + str(data.status_msg || data.errmsg || data.errMsg || code).slice(0,100));
    return data;
  };
  const bounded = () => { if (Date.now() - started > 55000) { limited = true; return false; } return true; };
  if (platform === 'douyin' && kind === 'comment') {
    let cursor = '0'; const works: any[] = [];
    for (let n = 0; n < 10 && bounded(); n++) {
      const body = await fetchJson('/aweme/v1/creator/item/list', { cursor, count: 50 });
      if (!Array.isArray(body.item_info_list)) throw new Error('抖音作品列表格式发生变化');
      recognized = true; works.push(...body.item_info_list);
      if (!body.has_more || !body.item_info_list.length) break;
      const next = str(body.cursor || body.next_cursor); if (!next || next === cursor) break; cursor = next;
      if (n === 9) limited = true;
    }
    const workId = (work:any) => str(work.item_id_plain || work.aweme_id || work.item_id);
    const modes = collectionState.modes = Object.fromEntries(works.filter(w => ['select','legacy'].includes(previous.modes?.[workId(w)] || '')).map(w => [workId(w), previous.modes![workId(w)]]));
    const start = Math.max(0,works.findIndex(w => workId(w) === previous.nextWorkId));
    const ordered = [...works.slice(start),...works.slice(0,start)];
    const failures:string[]=[];
    const rows = (data:any) => {
      if(Array.isArray(data.comment_info_list))return data.comment_info_list;
      if(Array.isArray(data.comments))return data.comments;
      if(data.comments===null&&Number(data.total)===0&&!data.has_more)return [];
      throw Error('抖音评论列表格式发生变化');
    };
    for (let index=0;index<ordered.length;index++) {
      const work=ordered[index],id=workId(work);
      if (!bounded()) {collectionState.nextWorkId=id;break;}
      workCount++;
      if (Number(work.comment_count) === 0) continue;
      const itemId=str(work.item_id || id),title=str(work.title || work.item_title || work.desc || '视频评论');
      const append=(c:any,root?:string)=>{
        const cid=str(c.cid||c.comment_id||c.id),user=c.user||c.user_info||{};
        add({remoteId:cid,threadId:root||str(c.reply_id&&c.reply_id!=='0'?c.reply_id:cid),authorId:str(user.uid||user.user_id),author:str(user.nickname||user.screen_name||user.name||'抖音用户'),text:str(c.text||c.comment_text||c.content||'[非文字评论]'),context:title,postId:id,sourceUrl:source+'?item_id='+encodeURIComponent(itemId)+'&aweme_id='+encodeURIComponent(id),timestamp:ms(c.create_time),direction:c.is_author===true||c.is_author===1?'outgoing':'incoming'});
      };
      type Mode='select'|'legacy';
      const read=(mode:Mode,cursor:string,root?:string)=> root
        ? fetchJson(mode==='legacy'?'/aweme/v1/creator/comment/reply/list':'/web/api/third_party/aweme/api/comment/read/aweme/v1/web/comment/list/reply/',{comment_id:root,item_id:mode==='legacy'?itemId:id,cursor,count:50,sort:'',app_id:2906,device_platform:'webapp'})
        : mode==='legacy'
          ? fetchJson('/aweme/v1/creator/comment/list',{item_id:itemId,cursor,count:50,sort:''})
          : fetchJson('/web/api/third_party/aweme/api/comment/read/aweme/v1/web/comment/list/select/',{aweme_id:id,cursor,count:50,comment_select_options:0,sort_options:0,channel_id:618,app_id:2906,device_platform:'webapp'});
      try{
        let mode:Mode=modes[id]||'select',result:any,firstFailure:unknown;
        try{result=await read(mode,'0');rows(result)}catch(e){firstFailure=e}
        if(firstFailure||!rows(result).length){
          const other:Mode=mode==='select'?'legacy':'select';
          try{const alternative=await read(other,'0');if(rows(alternative).length||firstFailure){result=alternative;mode=other;firstFailure=undefined}}
          catch(e){if(firstFailure)throw e;throw Error('备用评论接口读取失败：'+String(e))}
        }
        if(firstFailure)throw firstFailure;
        if(!rows(result).length&&Number(work.comment_count)>0)throw Error('作品显示有评论，但两种读取方式均返回空列表');
        modes[id]=mode;
        let cursor='0';
        for(let n=0;n<10;n++){
          for(const c of rows(result)){
            append(c);
            const root=str(c.cid||c.comment_id||c.id);
            if(Number(c.reply_count??c.reply_comment_total??0)<=0||!root)continue;
            let replyCursor='0';
            try{
            for(let r=0;r<10;r++){
              if(!bounded())break;
              const reply=await read(mode,replyCursor,root),list=rows(reply);
              for(const child of list)append(child,root);
              if(!reply.has_more)break;
              const next=str(reply.cursor??reply.next_cursor);
              if(!list.length||!next||next===replyCursor)throw Error('评论回复分页未完整返回');
              replyCursor=next;if(r===9)limited=true;await pause();
            }
            }catch(e){failures.push(title.slice(0,32)+'的评论回复：'+String(e).replace(/^Error:\s*/,''));}
          }
          if(!result.has_more)break;
          const next=str(result.cursor??result.next_cursor);
          if(!rows(result).length||!next||next===cursor)throw Error('评论分页未完整返回');
          if(n===9){limited=true;break;}
          if(!bounded())break;
          cursor=next;await pause();result=await read(mode,cursor);
        }
      }catch(e){failures.push(title.slice(0,32)+'：'+String(e).replace(/^Error:\s*/,''));}
      // A slow/large work must not permanently starve later old videos.
      if(!bounded()){collectionState.nextWorkId=workId(ordered[(index+1)%ordered.length]);break;}
    }
    if(failures.length)error='抖音部分作品评论未读完整（'+failures.length+' 个）：'+failures.slice(0,2).join('；');
  }
  if (platform === 'kuaishou' && kind === 'comment') {
    if (typeof page.$http?.post !== 'function') throw new Error('快手消息页面尚未就绪');
    const request = async (route: string, body: any) => { const raw = await page.$http.post(route, body); const data = raw?.data?.result !== undefined ? raw.data : raw; if (data?.result !== 1) throw new Error('快手消息接口返回错误'); return data.data; };
    const end = new Date(); end.setHours(23,59,59,999); let cursor = str(end.getTime()), works: any[] = [];
    for (let n = 0; n < 15 && bounded(); n++) {
      const data = await request('/rest/cp/works/v2/video/pc/photo/list', { queryType: '0', cursor, startTime: end.getTime() - 365 * 86400000, endTime: end.getTime(), limit: 30, timeRangeType: 5, keyword: '' });
      if (!Array.isArray(data?.list)) throw new Error('快手作品列表格式发生变化');
      recognized = true; works.push(...data.list); const next = str(data.nextCursor);
      if (!data.list.length || !next || next === cursor) break; cursor = next; if (n === 14) limited = true;
    }
    for (const work of works) {
      if (!bounded()) break; workCount++;
      if (Number(work.commentCount) === 0) continue;
      const id = str(work.photoId || work.workId); let data:any;
      try { data = await request('/rest/cp/creator/comment/commentList', { photoId: id, sortType: '', selectedComment: false }); }
      catch(failure) { error=String(failure); break; }
      if (!Array.isArray(data?.list)) throw new Error('快手评论列表格式发生变化');
      for (const c of data.list) add({ remoteId: str(c.commentId), threadId: str(c.replyToCommentId || c.commentId), authorId: str(c.authorId), author: str(c.authorName || '快手用户'), text: str(c.content || '[非文字评论]'), context: str(work.title || '视频评论'), postId: id, sourceUrl: source + '?photoId=' + encodeURIComponent(id), timestamp: ms(c.timestamp), direction: 'incoming' });
      await pause();
    }
  }
  if (platform === 'baijiahao' && kind === 'comment') {
    for (let n = 1; n <= 10 && bounded(); n++) {
      const data = await fetchJson('/pcui/comment/list', { reply_type: 0, relation_type: 0, size: 20, page: n });
      if (!Array.isArray(data.data?.reply_list)) throw new Error('百家号评论列表格式发生变化');
      recognized = true;
      // The read-response normalizer consumes these responses with the exact raw schema.
      if (data.data.reply_list.length < 20) break;
      if (n === 10) limited = true; await pause();
    }
  }
  if (platform === 'weixin') {
    const api = async (route: string, body: any, interaction = false) => (await fetchJson((interaction ? '/micro/interaction' : '') + '/cgi-bin/mmfinderassistant-bin' + route, body, true)).data;
    if (kind === 'private') {
      let cursor = '', messages: any[] = [];
      for (let n = 0; n < 15 && bounded(); n++) {
        const data = await api('/private-msg/get-history-msg', { cookie: cursor }, true);
        if (!Array.isArray(data?.msg)) throw new Error('视频号私信接口尚未就绪或登录已过期');
        recognized = true; messages.push(...data.msg); const next = str(data.cookie), previous=cursor;
        if(next)cursor=next;
        if (!data.isContinue || !next || next === previous) break; if (n === 14) limited = true;
      }
      // The official inbox obtains freshly arrived messages separately from history.
      for(let n=0;n<10&&bounded();n++){
        const data=await api('/private-msg/get-new-msg',{cookie:cursor},true);
        if(!Array.isArray(data?.msg))throw new Error('视频号新增私信未读取成功');
        messages.push(...data.msg);const next=str(data.cookie),previous=cursor;if(next)cursor=next;
        if(!data.isContinue||!next||next===previous)break;if(n===9)limited=true;
      }
      messages=[...new Map(messages.map(m=>[str(m.seq||m.svrMsgId||m.msgId)||JSON.stringify([m.sessionId,m.ts,m.rawContent,m.textMsg?.content]),m])).values()];
      let self='';
      try{const data=await api('/private-msg/get-finder-username',{},true);self=str(data?.finderUsername||data?.username||data?.finder_username||data?.finderUserName);}catch{/* Direction may remain unknown when optional self identity is unavailable. */}
      const ids = [...new Set(messages.map(m => str(m.sessionId)).filter(Boolean))];
      for (let offset = 0; offset < ids.length && bounded(); offset += 30) {
        const data = await api('/private-msg/get-session-info', { sessionId: ids.slice(offset,offset+30) }, true);
        if (!Array.isArray(data?.sessionInfo)) throw new Error('视频号会话资料未读取成功');
        for (const thread of data.sessionInfo) {
          const groupId=thread.groupId||thread.group_id;
          if(thread.isGroupChat===true||thread.isGroup===true||(groupId&&String(groupId)!=='0'))continue;
          const id = str(thread.sessionId), list = messages.filter(m => str(m.sessionId) === id).sort((a,b) => Number(b.ts) - Number(a.ts)), last = list[0]; if (!last) continue;
          const from=str(last.fromUsername||last.fromUserName),to=str(last.toUsername||last.toUserName),peer=str(thread.username);
          const outgoing=last.fromSelf===true||last.isSelf===true||!!last.sendMsgFlag||!!self&&from===self||!!peer&&to===peer||Number(last.fromUserType||last.userType)===2;
          const incoming=!!self&&to===self||!!peer&&from===peer||Number(last.fromUserType||last.userType)===1;
          add({ remoteId: id, threadId: id, authorId: str(thread.username || id), author: str(thread.nickname || thread.nickName || thread.contact?.nickname || '视频号用户'), text: str(last.textMsg?.content || last.content || last.rawContent || '[非文字消息]'), context: '私信', conversationType:'direct', sourceUrl: source, timestamp: ms(last.ts), sourceUnread: Number(thread.unreadCount) > 0, direction: outgoing?'outgoing':incoming?'incoming':'unknown' });
        }
      }
    } else {
      let self='';try{const data=await api('/private-msg/get-finder-username',{},true);self=str(data?.finderUsername||data?.username||data?.finder_username||data?.finderUserName);}catch{/* optional identity */}
      const works: any[] = [];
      for (let currentPage = 1; currentPage <= 10 && bounded(); currentPage++) {
        const data = await api('/post/post_list', { currentPage, pageSize: 50, onlyUnread: false, needAllCommentCount: true, forMcn: false });
        if (!Array.isArray(data?.list)) throw new Error('视频号作品列表尚未就绪或登录已过期');
        recognized = true; works.push(...data.list); if (data.list.length < 50) break; if (currentPage === 10) limited = true;
      }
      for (const work of works) {
        if (!bounded()) break; workCount++;
        const id = str(work.objectId || work.exportId || work.id); let lastBuff = '';
        const appendComment=(c:any,rootId?:string)=>{
          const cid=str(c.commentId||c.id);add({ remoteId:cid,threadId:rootId||str(c.rootCommentId||cid),authorId:str(c.commentUsername||c.username),author:str(c.commentNickname||c.nickname||'视频号用户'),text:str(c.content||c.commentContent||'[非文字评论]'),context:str(work.desc?.description||work.title||'视频评论'),postId:id,sourceUrl:source+'?exportId='+encodeURIComponent(id),timestamp:ms(c.commentCreatetime||c.createTime),direction:self&&str(c.commentUsername||c.username)===self?'outgoing':'incoming' });
          for(const reply of Array.isArray(c.levelTwoComment)?c.levelTwoComment:[])appendComment(reply,rootId||cid);
        };
        for (let n = 0; n < 10 && bounded(); n++) {
          const data = await api('/comment/comment_list', { exportId: id, lastBuff, pageSize: 50, commentSelection: false, forMcn: false });
          if (!Array.isArray(data?.comment)) throw new Error('视频号评论列表格式发生变化');
          for (const c of data.comment){
            appendComment(c);
            if(!c.downContinueFlag)continue;
            let cursor=str(c.lastBuff);
            for(let pageNumber=0;pageNumber<10&&bounded();pageNumber++){
              const replies=await api('/comment/comment_list',{exportId:id,rootCommentId:str(c.commentId||c.id),lastBuff:cursor,pageSize:50,commentSelection:false,forMcn:false});
              if(!Array.isArray(replies?.comment))throw new Error('视频号评论回复列表未读取成功');
              for(const reply of replies.comment)appendComment(reply,str(c.commentId||c.id));
              const next=str(replies.lastBuff||replies.lastBuffer);
              if(!replies.comment.length||!replies.downContinueFlag||!next||next===cursor)break;cursor=next;if(pageNumber===9)limited=true;
            }
          }
          const next = str(data.lastBuff || data.lastBuffer);
          if (!data.comment.length || data.downContinueFlag===0 || data.downContinueFlag===false || (data.downContinueFlag===undefined&&data.comment.length<50) || !next || next === lastBuff) break;
          lastBuff = next; if (n === 9) limited = true; await pause();
        }
      }
    }
  }
  return { recognized, items, workCount, limited, error, collectionState };
}
