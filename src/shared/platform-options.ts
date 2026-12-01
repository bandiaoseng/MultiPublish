import type { Platform, PlatformOptions, PlatformPublishOptions, PublishDraft } from './types';
import {advancedFeatures} from './advanced-features.ts';
import {baijiahaoDeclarations} from './baijiahao-declaration.ts';

const platforms: Platform[] = ['douyin','kuaishou','xiaohongshu','weixin','baijiahao','toutiao','bilibili','qqmedia'];

export function parsePlatformOptions(value: unknown): PlatformOptions | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('平台发布设置格式不正确');
  const result: PlatformOptions = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!platforms.includes(key as Platform) || !raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('平台发布设置无效：' + key);
    const platform = key as Platform, options: PlatformPublishOptions = {};
    for (const [field, setting] of Object.entries(raw)) {
      if (setting === undefined) continue;
      if (['title','description','coverPath'].includes(field)) {
        if (typeof setting !== 'string') throw new Error('平台设置需要文本：' + field);
        if ((field === 'title' || field === 'coverPath') && !setting.trim()) throw new Error('平台专用标题或封面不能为空');
        options[field as 'title'|'description'|'coverPath'] = setting;
      } else if (field === 'baijiahaoDeclaration') {
        if (platform !== 'baijiahao' || !baijiahaoDeclarations.some(item => item.value === setting)) throw new Error('百家号创作声明选项无效');
        options.baijiahaoDeclaration = setting as PlatformPublishOptions['baijiahaoDeclaration'];
      } else if (field === 'advancedFeatures') {
        const allowed=advancedFeatures[platform]?.map(x=>x.key)||[];
        if(!Array.isArray(setting)||setting.some(x=>!allowed.includes(x)))throw new Error('该平台不支持所选高级编辑入口');
        options.advancedFeatures=[...new Set(setting)];
      } else if (field === 'topics') {
        if (!Array.isArray(setting) || setting.some(item => typeof item !== 'string')) throw new Error('平台话题格式不正确');
        options.topics = [...new Set(setting.map(item => item.trim().replace(/^#+/, '')).filter(Boolean))];
      } else if (field === 'declareOriginal' || field === 'baijiahaoAiGenerated') {
        if (typeof setting !== 'boolean') throw new Error('平台声明需要勾选值');
        if (field === 'declareOriginal' && !['weixin','xiaohongshu'].includes(platform)) throw new Error('该平台未接入手动原创声明');
        if (field === 'baijiahaoAiGenerated' && platform !== 'baijiahao') throw new Error('AI 声明仅用于百家号');
        options[field] = setting;
      } else throw new Error('暂不支持的平台设置：' + field);
    }
    if (Object.keys(options).length) result[platform] = options;
  }
  return Object.keys(result).length ? result : undefined;
}

/** Used by validation, task history, deduplication and the actual publisher. */
export function draftForPlatform<T extends Omit<PublishDraft,'id'|'createdAt'>>(draft: T, platform: Platform): T {
  const options = draft.platformOptions?.[platform];
  if (!options) return draft;
  return {
    ...draft,
    title: options.title ?? draft.title,
    description: options.description ?? draft.description,
    topics: options.topics ?? draft.topics,
    coverPath: options.coverPath ?? draft.coverPath,
    declareOriginal: options.declareOriginal ?? draft.declareOriginal,
    baijiahaoAiGenerated: options.baijiahaoAiGenerated ?? draft.baijiahaoAiGenerated,
  };
}
