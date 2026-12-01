import type {PublicRef} from './public-team';
import type {Observation,TeamPost,TeamSource} from './team-stats';
import {combineKuaishouTime,kuaishouTimeIsRecent,type KuaishouPublishTime} from './kuaishou-time.ts';

export const teamLookback = 5 * 24 * 60 * 60_000;
interface PublishedFields {published?:number|null;preciseTime?:boolean;publicationTime?:KuaishouPublishTime}

export function publicationFields(current:PublishedFields,previous?:PublishedFields) {
  for(const value of [current,previous]){
    if(value?.preciseTime&&value.published!=null)return {published:value.published,preciseTime:true,
      publicationTime:value.publicationTime?.kind==='exact'?value.publicationTime:undefined};
  }
  const time=combineKuaishouTime(previous?.publicationTime,current.publicationTime);
  if(time)return {published:time.published,preciseTime:time.kind==='exact',publicationTime:time};
  return {published:current.published??previous?.published??null,preciseTime:false,publicationTime:undefined};
}

export function recentPublicationRecord(value:PublishedFields,now:number) {
  if(value.publicationTime)return kuaishouTimeIsRecent(value.publicationTime,now,teamLookback);
  return recentPublication(value.published,now);
}
export function publicationSortTime(value:PublishedFields){return value.published??value.publicationTime?.latest??0}

export function recentPublication(published: number | null | undefined, now: number) {
  return typeof published === 'number' && published > 0 && published >= now - teamLookback && published <= now;
}

// Undated cards may be opened to establish a date. A discovery or collection time never qualifies a work for the report.
export function mayCheckRef(ref: PublicRef, now: number) {
  if (ref.published != null||ref.publicationTime) return recentPublicationRecord(ref,now);
  const discovered = ref.firstSeen ?? ref.attempted;
  return discovered === undefined || now - discovered <= teamLookback;
}

export function datedSource(source: TeamSource, posts: TeamPost[]): TeamSource {
  if (!source.refs?.length) return source;
  const postsByKey = new Map(posts.filter(p=>p.sourceId===source.id).map(p=>[p.key,p]));
  return {...source,refs:source.refs.map(ref=>{
    const post=postsByKey.get(ref.key);
    const date=publicationFields(post??ref,post?ref:undefined);
    return {...ref,...date,published:date.published??undefined};
  })};
}

export function recentRows(rows: Observation[], existing: TeamPost[], now: number, refs: PublicRef[] = []) {
  const known = new Map(existing.map(p=>[p.key,p]));
  const refDates = new Map(refs.map(ref=>[ref.key,ref]));
  return rows.flatMap(row=>{
    const prior=known.get(row.key);
    const date=publicationFields(row,publicationFields(prior??{},refDates.get(row.key)));
    if (!recentPublicationRecord(date,now)) return [];
    return [{...row,...date}];
  });
}
