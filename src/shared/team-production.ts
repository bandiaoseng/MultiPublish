import type {TeamData, TeamPost} from './team-stats';

export interface ProductionFields {
  title: string;
  reference: string;
  format: string;
  tool: string;
  model: string;
  layout: string;
  madeOn: string;
  publisher: string;
  recordedPublishTime: string;
  method: string;
  duration: string;
  notes: string;
  revisions: string;
  publishTitles: string;
}
export interface Production extends ProductionFields {
  id: string;
  createdAt: number;
  updatedAt: number;
}
export type PostIdentity = Pick<TeamPost, 'sourceId'|'key'>;
export interface SaveProduction {
  id?: string;
  fields: ProductionFields;
  post?: PostIdentity;
}

export const blankProduction: ProductionFields = {
  title:'', reference:'', format:'', tool:'', model:'', layout:'', madeOn:'',
  publisher:'', recordedPublishTime:'', method:'', duration:'', notes:'', revisions:'', publishTitles:'',
};
export const productionLimits: Record<keyof ProductionFields, number> = {
  title:400, reference:2048, format:120, tool:120, model:120, layout:40,
  madeOn:10, publisher:120, recordedPublishTime:19, method:2000, duration:40, notes:4000, revisions:2000, publishTitles:4000,
};

export function cleanProduction(input: ProductionFields): ProductionFields {
  if (!input || typeof input !== 'object') throw Error('缺少制作信息');
  const fields = {...blankProduction};
  for (const key of Object.keys(fields) as (keyof ProductionFields)[]) {
    const value = input[key] ?? (key==='publisher'||key==='recordedPublishTime'?'':undefined);
    if (typeof value !== 'string' || value.trim().length > productionLimits[key]) throw Error('有一项制作信息格式不正确或过长');
    fields[key] = value.trim();
  }
  if (!fields.title) throw Error('请填写成片标题');
  if (fields.reference) {
    let url: URL;
    try { url = new URL(fields.reference); } catch { throw Error('请填写完整的原视频链接'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('原视频链接需要以 https:// 或 http:// 开头');
  }
  if (fields.madeOn) {
    const time = Date.parse(fields.madeOn + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.madeOn) || !Number.isFinite(time) ||
        new Date(time).toISOString().slice(0,10) !== fields.madeOn) throw Error('制作日期无效');
  }
  return fields;
}

export function materialTitleKey(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/#[^#\s]+/gu,' ').replace(/[^\p{L}\p{N}]/gu,'');
}
function titleKeys(title: string) {
  const caption = title.normalize('NFKC').split('#')[0].trim();
  const keys = new Set([caption, caption.split(/[\n|｜]/)[0]].map(materialTitleKey).filter(k => k.length >= 2));
  // Some captions contain the title twice (title + identical description).
  for (const key of [...keys]) {
    const half = key.length / 2;
    if (Number.isInteger(half) && half >= 4 && key.slice(0,half) === key.slice(half)) keys.add(key.slice(0,half));
  }
  return [...keys];
}
export function productionIndex(records: Production[]) {
  const titles = new Map<string, Set<string>>();
  for (const record of records) {
    for (const title of [record.title, ...record.publishTitles.split('\n')]) {
      for (const key of titleKeys(title)) {
        const ids = titles.get(key) ?? new Set<string>();
        ids.add(record.id);
        titles.set(key, ids);
      }
    }
  }
  return titles;
}
export function matchProduction(post: Pick<TeamPost, 'title'|'materialTitle'|'manualProductionId'>, index: ReturnType<typeof productionIndex>) {
  if (post.manualProductionId) return post.manualProductionId;
  const candidates = new Set<string>();
  for (const title of [post.title, post.materialTitle ?? '']) {
    for (const key of titleKeys(title)) for (const id of index.get(key) ?? []) candidates.add(id);
  }
  return candidates.size === 1 ? candidates.values().next().value : undefined;
}

export function assignPost(data: TeamData, target: PostIdentity, recordId: string) {
  if (!data.productions.some(r => r.id === recordId)) throw Error('这条制作记录已经不存在');
  const post = data.posts.find(p => p.sourceId === target?.sourceId && p.key === target?.key);
  if (!post) throw Error('未找到这条发布作品');
  post.manualProductionId = recordId;
}
export function saveProduction(data: TeamData, input: SaveProduction, newId: string, now: number) {
  const fields = cleanProduction(input?.fields);
  let record: Production;
  if (input.id !== undefined) {
    const existing = data.productions.find(r => r.id === input.id);
    if (!existing) throw Error('这条制作记录已经不存在');
    record = Object.assign(existing, fields, {updatedAt: now});
  } else {
    record = {...fields, id:newId, createdAt:now, updatedAt:now};
    data.productions.push(record);
  }
  if (input.post) assignPost(data, input.post, record.id);
  return record.id;
}
export function removeProduction(data: TeamData, id: string) {
  data.productions = data.productions.filter(r => r.id !== id);
  for (const post of data.posts) if (post.manualProductionId === id) delete post.manualProductionId;
}
