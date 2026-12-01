// Approved website apps only. These are the three documented read-only/OAuth endpoints.
const origin = 'https://open.kuaishou.com';
export const videoScope = 'user_video_info';

export class GrantError extends Error {}
export class ExpiredAccess extends Error {}

export function consentLinks(appId, redirect, state) {
  const params = new URLSearchParams({app_id:appId, scope:videoScope, response_type:'code', redirect_uri:redirect, state});
  return {mobile:origin+'/oauth2/authorize?'+params, qr:origin+'/oauth2/connect?'+params};
}

function count(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function token(body, existingId) {
  if (!Array.isArray(body.scopes) || body.scopes.length !== 1 || body.scopes[0] !== videoScope)
    throw new GrantError('平台返回的权限与单项作品数据授权不符，请检查应用权限');
  const subject = body.open_id ?? existingId;
  if (typeof subject !== 'string' || !subject || (existingId && existingId !== subject))
    throw new GrantError('账号授权身份无法核对');
  if (![body.access_token,body.refresh_token].every(t=>typeof t === 'string' && t.length) ||
      ![body.expires_in,body.refresh_token_expires_in].every(n=>Number.isSafeInteger(n) && n > 0))
    throw new GrantError('作品数据授权已失效，请重新授权');
  const now = Date.now();
  return {subject, access:body.access_token, refresh:body.refresh_token, accessUntil:now+body.expires_in*1000, refreshUntil:now+body.refresh_token_expires_in*1000};
}

export function kuaishouProvider(appId, appSecret, transport = fetch) {
  async function get(path, params) {
    const response = await transport(origin+path+'?'+new URLSearchParams(params), {
      method:'GET', redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(14000)
    });
    if (!response.ok) throw new Error('快手服务暂时无法访问');
    const body = await response.json();
    if (body.result !== 1 || body.error_msg) {
      const code = Number(body.result);
      if (code === 100200108) throw new ExpiredAccess('作品数据凭据过期');
      if ([100200105,100200106,100200107,100200109,100200110,100200111,100200113].includes(code) ||
          body.error_msg === 'refreshToken.discarded') throw new GrantError('平台授权过期、被撤回或权限不足，请检查作品数据授权');
      throw new Error('快手暂未提供作品数据');
    }
    return body;
  }
  return {
    exchange:async code => token(await get('/oauth2/access_token',{app_id:appId,app_secret:appSecret,code,grant_type:'authorization_code'})),
    refresh:async previous => token(await get('/oauth2/refresh_token',{app_id:appId,app_secret:appSecret,refresh_token:previous.refresh,grant_type:'refresh_token'}),previous.subject),
    async page(current, cursor) {
      const params = {app_id:appId,access_token:current.access,count:'200'};
      if (cursor) params.cursor = cursor;
      const body = await get('/openapi/photo/list',params);
      if (!Array.isArray(body.video_list)) throw new Error('快手作品列表格式已变化');
      const rows = [];
      let oldest, time = Infinity;
      for (const video of body.video_list) {
        if (typeof video?.photo_id !== 'string' || !video.photo_id || !Number.isFinite(video.create_time)) continue;
        if (video.create_time < time) { time = video.create_time; oldest = video.photo_id; }
        if (video.pending || typeof video.caption !== 'string') continue;
        const stamp = video.create_time > 1e12 ? video.create_time : video.create_time * 1000;
        rows.push({key:video.photo_id, title:video.caption, published:stamp, preciseTime:true,
          counts:{plays:count(video.view_count),likes:count(video.like_count),comments:count(video.comment_count)},approximate:[]});
      }
      // A short, nonempty page can still be followed by another; stop on an empty page or a stationary cursor.
      if (body.video_list.length && !oldest) throw new Error('快手作品列表缺少分页标识');
      return {rows,next:oldest && oldest !== cursor ? oldest : null};
    }
  };
}
