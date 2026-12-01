const minute=60_000, hour=60*minute, day=24*hour;
// All supported years are modern mainland publication dates (Asia/Shanghai, UTC+08).
const shanghaiOffset=8*hour;
export interface KuaishouPublishTime {
  kind:'exact'|'date'|'relative';
  earliest:number;
  latest:number;
  published:number|null;
  label:string;
}
const localISO=(ms:number)=>new Date(ms+shanghaiOffset).toISOString();
function bounded(kind:'date'|'relative',earliest:number,latest:number):KuaishouPublishTime {
  const from=localISO(earliest).slice(0,10),to=localISO(latest).slice(0,10);
  const label=(kind==='relative'?'约 ':'')+from+(from===to?'':' 至 '+to);
  return {kind,earliest,latest,published:null,label};
}
function calendar(midnight:number,clock:string|undefined,now:number):KuaishouPublishTime|undefined {
  if(!clock)return midnight<=now?bounded('date',midnight,Math.min(now,midnight+day-1)):undefined;
  const [h,m,s]=clock.split(':').map(Number);
  if(h>23||m>59||(s??0)>59)return;
  const start=midnight+h*hour+m*minute+(s??0)*1000;
  if(start>now)return;
  const width=s===undefined?minute:1000;
  const label=localISO(start).slice(0,s===undefined?16:19).replace('T',' ');
  return {kind:'exact',earliest:start,latest:Math.min(now,start+width-1),published:start,label};
}
export function parseKuaishouAuthorTime(raw:string,observedAt:number):KuaishouPublishTime|undefined {
  if(!Number.isSafeInteger(observedAt)||observedAt<Date.UTC(2000,0,1)||observedAt>=Date.UTC(2100,0,1))return;
  // Accept a time label or the verified author and time on two distinct lines, never surrounding comments.
  const lines=raw.trim().split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  if(!lines.length||lines.length>2)return;
  const text=lines.at(-1)!.replace(/^(?:发布于|发布)\s*/,'').replaceAll('：',':');
  const today=Math.floor((observedAt+shanghaiOffset)/day)*day-shanghaiOffset;
  const absolute=text.match(/^(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})日?(?:[T\s]+(\d{1,2}:\d{2}(?::\d{2})?))?$/);
  if(absolute){
    const [,y,m,d,clock]=absolute;
    const midnight=Date.UTC(Number(y),Number(m)-1,Number(d))-shanghaiOffset;
    if(localISO(midnight).slice(0,10)!==y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0'))return;
    return calendar(midnight,clock,observedAt);
  }
  const word=text.match(/^(今天|昨天|前天)(?:\s*(\d{1,2}:\d{2}(?::\d{2})?))?$/);
  if(word)return calendar(today-['今天','昨天','前天'].indexOf(word[1])*day,word[2],observedAt);
  if(text==='刚刚')return bounded('relative',observedAt-hour,observedAt);
  const relative=text.match(/^(\d{1,4})\s*(分钟|小时|天)前$/);
  if(!relative)return;
  const n=Number(relative[1]);
  if(relative[2]==='天'){
    // A calendar-day label and a floored count of elapsed 24-hour blocks have different day boundaries.
    const calendarStart=today-n*day;
    return bounded('relative',Math.min(calendarStart,observedAt-(n+1)*day+1),
      Math.min(observedAt,Math.max(calendarStart+day-1,observedAt-n*day)));
  }
  const unit=relative[2]==='小时'?hour:minute;
  return bounded('relative',observedAt-(n+1)*unit+1,Math.min(observedAt,observedAt-(n-1)*unit));
}
export function kuaishouTimeIsRecent(time:KuaishouPublishTime,now:number,lookback=5*day):boolean {
  return Number.isFinite(time.earliest)&&Number.isFinite(time.latest)&&time.earliest>0&&
    time.earliest<=time.latest&&time.earliest>=now-lookback&&time.latest<=now;
}
export function combineKuaishouTime(previous:KuaishouPublishTime|undefined,current:KuaishouPublishTime|undefined){
  if(!previous||current?.kind==='exact')return current??previous;
  if(!current||previous.kind==='exact')return previous;
  const earliest=Math.max(previous.earliest,current.earliest),latest=Math.min(previous.latest,current.latest);
  if(earliest<=latest)return bounded(current.kind==='date'||previous.kind==='date'?'date':'relative',earliest,latest);
  if(current.kind==='date')return current;
  if(previous.kind==='date')return previous;
  // Inconsistent relative labels cannot establish a narrower publication range.
  return bounded('relative',Math.min(previous.earliest,current.earliest),Math.max(previous.latest,current.latest));
}
