import type { PublishDraft } from './types';

// Labels/values verified against Baijiahao's official video editor (2026-11-19).
export const baijiahaoDeclarations = [
  {value: 'none', label: '无需声明'},
  {value: 'ai', label: '含AI生成内容'},
  {value: 'repost', label: '内容为转载'},
  {value: 'fiction', label: '含虚构演绎内容'},
  {value: 'marketing', label: '内容含营销信息'},
  {value: 'opinion', label: '个人观点，仅供参考'},
] as const;
export type BaijiahaoDeclaration = typeof baijiahaoDeclarations[number]['value'];

export function selectedBaijiahaoDeclaration(draft: Pick<PublishDraft,'platformOptions'|'baijiahaoAiGenerated'>): BaijiahaoDeclaration | undefined {
  const options = draft.platformOptions?.baijiahao;
  return options?.baijiahaoDeclaration ?? ((options?.baijiahaoAiGenerated ?? draft.baijiahaoAiGenerated) === true ? 'ai' : undefined);
}

export function requireBaijiahaoDeclaration(draft: Pick<PublishDraft,'platformOptions'|'baijiahaoAiGenerated'>) {
  const selected = selectedBaijiahaoDeclaration(draft);
  const option = baijiahaoDeclarations.find(item => item.value === selected);
  if (!option) throw new Error('请在百家号账号下选择符合视频实际内容的“创作声明”，再开始发布');
  return option;
}
