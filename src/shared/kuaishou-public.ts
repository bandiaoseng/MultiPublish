import {visibleCount} from './public-team.ts';
import type {Metric,Observation} from './team-stats';

const object=(v:unknown):Record<string,unknown>|undefined=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:undefined;
const titleOf=(v:unknown)=>typeof v==='string'?v.trim().slice(0,400):'';

// These cards are supplied by the public guest profile. A work ID by itself never identifies its author.
export function kuaishouProfileCards(payload:unknown,owner:string,visibleCards:number,at:number){
  const data=object(object(payload)?.data);
  if(data?.result!==1||!Array.isArray(data.list)||!Number.isSafeInteger(visibleCards)||visibleCards<1)return [];
  const cards:{row:Observation;name:string;caption:string}[]=[];
  const seen=new Set<string>();
  for(const raw of data.list.slice(0,Math.min(visibleCards,100))){
    const item=object(raw),by=object(item?.author),stats=object(item?.counts),key=item?.id;
    if(by?.id!==owner||by.privacy===true||typeof key!=='string'||!/^3x[a-zA-Z0-9_-]{5,96}$/.test(key)||seen.has(key))continue;
    seen.add(key);
    const counts:Observation['counts']={likes:null,comments:null,plays:null,shares:null,favorites:null};
    const approximate:Metric[]=[];
    const rawCounts={likes:stats?.like??stats?.displayLike,comments:stats?.displayComment,plays:stats?.displayView};
    for(const [metric,rawValue] of Object.entries(rawCounts)){
      if(typeof rawValue!=='number'&&typeof rawValue!=='string')continue;
      const value=visibleCount(String(rawValue));
      if(value){counts[metric as Metric]=value.value;if(value.approx)approximate.push(metric as Metric)}
    }
    const caption=titleOf(item?.caption)||titleOf(item?.title);
    const rawTime=item?.createTime??item?.publishTime;
    const ms=typeof rawTime==='number'&&Number.isSafeInteger(rawTime)?(rawTime<1e11?rawTime*1000:rawTime):0;
    const published=ms>=1262304000000&&ms<=at?ms:null;
    cards.push({name:titleOf(by.name).slice(0,60),caption,row:{key,title:caption||'快手作品 '+key,published,preciseTime:published!==null,sampledAt:at,approximate,counts}});
  }
  return cards;
}
