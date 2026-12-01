import type {TeamPlatform, Metric} from '../shared/team-stats';

// Runs inside an isolated visitor page. Keep this function self-contained for executeJavaScript.
export function readTeamPage(platform:TeamPlatform) {
  const visible=(e:Element)=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const text=(e:Element|null)=>((e as HTMLElement|null)?.innerText||'').trim();
  const body=text(document.body);
  const lines=body.split('\n').map(v=>v.trim()).filter(Boolean);
  const links=(root:Element,selector:string)=>Array.from(root.querySelectorAll<HTMLAnchorElement>(selector)).filter(visible);
  const first=(root:Element,selector:string)=>Array.from(root.querySelectorAll(selector)).find(visible)||null;
  const douyin=platform==='douyin', kuaishou=platform==='kuaishou';
  const profiles=douyin?'a[href*="/user/"]':kuaishou?'a[href*="/profile/"],a[href*="/fw/user/"]':'a[href*="/profile"],a[href*="/pages/home"]';
  const works=douyin?'a[href*="/video/"],a[href*="modal_id="]':kuaishou?'a[href*="/short-video/"],a[href*="/fw/photo/"]':'a[href*="/web/pages/feed"],a[href*="/finder-preview/pages/sph?"]';
  const listSelector=douyin?'[data-e2e="user-post-list"]':kuaishou?'.user-work-list,.profile-work-list,.profile-video-list,.user-photo-list,.feed-list,.photo-list,[data-testid="user-works"]':'.finder-feed-list,.feed-list,[data-testid="profile-feed-list"]';
  const grids=Array.from(document.querySelectorAll(listSelector)).filter(visible);
  const cards=grids.flatMap(el=>links(el,works).filter(a=>!a.closest('aside,[class*="recommend"],[data-e2e="aweme-relate"]')).filter(a=>!/仅朋友可见|仅自己可见|仅粉丝可见|私密作品/.test(text(a))).map(a=>{
    const u=new URL(a.href);const modal=u.searchParams.get('modal_id');
    const videoCard=!!a.querySelector('video,[data-e2e="video-duration"],[class*="duration"]')||/\b\d{1,2}:\d{2}\b/.test(text(a));
    const url=douyin&&videoCard&&u.origin===location.origin&&u.pathname===location.pathname&&modal&&/^\d{8,24}$/.test(modal)?'https://www.douyin.com/video/'+modal:a.href;
    const desc=(a.title||a.querySelector('img[alt]')?.getAttribute('alt')||text(a).split('\n').find(t=>t.length>2&&!/^[\d.,万亿+]+$/.test(t))||'').trim();
    const time=a.querySelector('time[datetime]')?.getAttribute('datetime')||'';
    return {url,title:desc.slice(0,400),time};
  }));
  const urls=cards.map(c=>c.url);
  const canon=location.href;
  const liveCards=kuaishou&&location.hostname==='live.kuaishou.com'
    ?Array.from(document.querySelectorAll('.profile-content .profile-video-main .feed-list > li.feed-list-item')).filter(visible).length:0;
  const heading=text(first(document.body,douyin?'h1,[data-e2e="user-info-name"]':'h1,.profile-user-name,.user-name'));
  const countLabel=Array.from(document.querySelectorAll('h2,[role="tab"]')).filter(visible).map(text).find(v=>/^作品\s*\d[\d,]*$/.test(v));
  const total=countLabel?Number(countLabel.replace(/[^\d]/g,'')):null;
  const zero=grids.some(el=>/^(暂无作品|还没有作品|暂无公开作品|尚未发布作品)$/.test(text(el)))||
    !!(grids.length&&Array.from(document.querySelectorAll('h2,[role="tab"]')).some(el=>visible(el)&&/^作品\s*0$/.test(text(el))));
  const notices=lines.filter(t=>t.length<100&&/服务异常.{0,18}刷新|网络异常.{0,10}重试|访问过于频繁|操作过于频繁|请完成.{0,5}验证|验证后继续|拖动滑块|请在微信客户端打开|请在微信中打开|请在.{0,5}客户端内打开|登录后(?:即可)?(?:查看|浏览|搜索)|仅自己可见|该用户设置为私密|作品已删除|视频已删除|该作品暂时无法查看/.test(t));
  const verification=notices.find(t=>/频繁|滑块|完成.{0,5}验证|验证后继续/.test(t));
  let notice=verification||notices.find(t=>!/(评论|私信)/.test(t))||notices[0]||'';
  if(kuaishou&&body.length<2048&&body.trim().startsWith('{')){
    try{if(JSON.parse(body).result===2)notice='快手网页返回错误码 2，未提供作者和作品数据'}catch{/* A normal HTML page can contain a brace. */}
  }
  const challenge=!!verification;
  const detailSelector=douyin?'[data-e2e="detail-video-info"]':kuaishou?'.short-video-detail,.short-video-info,.video-info,.photo-detail,.work-detail,[data-testid="video-detail"]':'.finder-feed-detail,.feed-detail,[data-testid="feed-detail"]';
  const detail=first(document.body,detailSelector);
  const ownerScope=first(document.body,douyin?'[data-e2e="related-video"] [data-e2e="user-info"],[data-e2e="video-detail"] [data-e2e="user-info"]':detailSelector);
  const authorLinks=ownerScope?links(ownerScope,profiles).filter(e=>!e.closest('aside,[class*="recommend"],[class*="comment"]')):[];
  const ownerUrls=[...new Set(authorLinks.map(e=>e.href))];
  if(detail&&!douyin){
    const author=document.head.querySelector<HTMLLinkElement>('link[rel~="author"][href]');
    if(author)ownerUrls.push(author.href);
  }
  const title=detail?text(first(detail,douyin?'h1':'h1,.video-title,.video-info-title,.feed-desc,.caption,[data-testid="caption"]')).slice(0,400):'';
  const measured:Partial<Record<Metric,string>>={};
  if(detail){
    const labelled:Partial<Record<Metric,string>>={likes:'点赞|赞',comments:'评论',favorites:'收藏',shares:'分享|转发',plays:'播放'};
    for(const el of detail.querySelectorAll<HTMLElement>('button,[role="button"],[aria-label],[title],[data-e2e],[data-testid]')){
      if(!visible(el)||el.closest('aside,[class*="recommend"],[class*="comment-list"]'))continue;
      const label=el.getAttribute('aria-label')||el.title||'';
      const value=text(el);
      for(const [metric,words] of Object.entries(labelled)){
        const test=new RegExp('^(?:'+words+')(?:数|量)?(?:[：:\\s]*([\\d,.，]+[万亿wWkK]?\\+?))?$');
        const hit=label.match(test)||value.match(test);
        if(hit&&(hit[1]||/^[\d,.，]+[万亿wWkK]?\+?$/.test(value)))measured[metric as Metric]=hit[1]||value;
      }
    }
    if(douyin){
      const share=first(detail,'[data-e2e="video-share-icon-container"]');
      const buttons=share?.parentElement?Array.from(share.parentElement.children).filter(visible):[];
      // The four public buttons are heart, speech bubble, star and share, scoped to this video's caption.
      if(buttons.length===4&&buttons[3]===share&&buttons.every(e=>e.querySelector('svg'))){
        (['likes','comments','favorites','shares'] as const).forEach((key,i)=>{measured[key]??=text(buttons[i])});
      }
    }
  }
  const timeEl=detail?first(detail,'[data-e2e="detail-video-publish-time"],time,.photo-time,.publish-time,.publish-date'):null;
  const time=timeEl?.getAttribute('datetime')||timeEl?.querySelector('time[datetime]')?.getAttribute('datetime')||text(timeEl);
  let ownerName=authorLinks.map(el=>kuaishou?text(first(el,'.profile-user-name-title'))||text(el):text(el)).find(Boolean)||'';
  const wxPreview=platform==='weixin'&&location.hostname==='channels.weixin.qq.com'&&location.pathname.replace(/\/$/,'')==='/finder-preview/pages/sph';
  if(wxPreview){
    const panels=Array.from(document.querySelectorAll('.bottom-actions')).filter(visible);
    if(panels.length===1){
      const panel=panels[0];
      const authors=Array.from(panel.querySelectorAll('.author .author-name')).filter(visible);
      const captions=Array.from(panel.querySelectorAll('.feed-desc-wrap')).filter(visible);
      if(authors.length===1&&captions.length===1){
        ownerName=text(authors[0]).slice(0,60);
        const authorBox=authors[0].closest('.author')!;
        const clickable=authorBox.closest<HTMLAnchorElement>('a[href]')||authorBox.querySelector<HTMLAnchorElement>('a[href]');
        const byline=document.head.querySelector<HTMLLinkElement>('link[rel~="author"][href]');
        for(const href of [clickable?.href,byline?.href])if(href)ownerUrls.push(href);
        const icons:Partial<Record<Metric,string>>={likes:'thumb',shares:'share',comments:'bubble',favorites:'star'};
        for(const [metric,icon] of Object.entries(icons)){
          const labels=Array.from(panel.querySelectorAll('.operate .operate-item')).filter(visible).filter(item=>Array.from(item.querySelectorAll('i')).some(i=>['regular','filled'].some(style=>i.classList.contains('i-weui:'+icon+'-'+style))));
          if(labels.length===1){const amount=first(labels[0],'.operate-item-text');if(amount)measured[metric as Metric]=text(amount)}
        }
        const date=first(panel,'.feed-create-time-wrap');
        const published=date?.getAttribute('datetime')||date?.querySelector('time[datetime]')?.getAttribute('datetime')||text(date);
        return {canon,heading,title:text(captions[0]).slice(0,400),ownerUrls,ownerName,cards,urls,total,zero,notice,challenge,measured,time:published,liveCards,guestLimit:false};
      }
    }
  }
  return {canon,heading,title,ownerUrls,ownerName,cards,urls,total,zero,notice,challenge,measured,time,liveCards,guestLimit:kuaishou&&lines.some(t=>t==='登录后观看作者更多视频内容')};
}
export function scrollTeamGrid(platform:TeamPlatform){
  const selector=platform==='douyin'?'[data-e2e="user-post-list"]':platform==='kuaishou'?'.user-work-list,.profile-work-list,.profile-video-list,.user-photo-list,.feed-list,.photo-list,[data-testid="user-works"]':'.finder-feed-list,.feed-list,[data-testid="profile-feed-list"]';
  const list=document.querySelector(selector);if(!list)return false;
  const anchors=[...list.querySelectorAll('a[href]')].filter(e=>e.getClientRects().length);
  const last=anchors.at(-1);if(!last)return false;
  last.scrollIntoView({block:'end',behavior:'instant'});return true;
}
