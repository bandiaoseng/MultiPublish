import type { ContentType, Platform } from './types';

export const nativeSchedulePlatforms: Platform[] = ['douyin','xiaohongshu','kuaishou','weixin','baijiahao'];
export function parsePublishAt(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error('定时发布时间无效，请重新选择时间');
  const d=new Date(value);
  if(d.getUTCSeconds()||d.getUTCMilliseconds())throw new Error('定时发布时间请精确到分钟');
  return d.toISOString();
}
export function scheduleText(value:string){
  return new Date(Date.parse(value)+8*3600000).toISOString().slice(0,16).replace('T',' ');
}
export function validatePublishAt(value:unknown, platforms:Platform[], type:ContentType, now=Date.now(), minimumHours=3) {
  const at=parsePublishAt(value);if(!at)return undefined;
  if(type!=='video')throw new Error('本次定时功能仅支持视频');
  if(platforms.some(p=>!nativeSchedulePlatforms.includes(p)))throw new Error('所选平台尚未接入原生定时，请取消该平台或使用立即发布');
  // An application limit leaves time for all uploads and avoids relying on wider platform-specific ranges.
  if(Date.parse(at)<now+minimumHours*3600000)throw new Error('请至少提前 '+minimumHours+' 小时设置，给上传、转码和平台审核预留时间');
  if(Date.parse(at)>now+7*86400000)throw new Error('统一定时暂支持未来 7 天内，请重新选择');
  return at;
}
