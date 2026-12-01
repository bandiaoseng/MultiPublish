import type {Observation, TeamPost} from './team-stats';
import type {PublicRef} from './public-team';
import {recentPublication} from './team-window.ts';

export const twoDays = 48 * 60 * 60_000;
export const onTimeWindow = 5 * 60_000;
const retryInterval = 10 * 60_000;
export interface TwoDaySample {
  dueAt: number;
  at: number;
  counts: Observation['counts'];
  approximate: Observation['approximate'];
}
export function twoDayDue(post: Pick<Observation,'published'|'preciseTime'>) {
  return post.preciseTime && post.published !== null && post.published > 0 && Number.isFinite(post.published)
    ? post.published + twoDays : undefined;
}
export function firstTwoDaySample(post: TeamPost, fresh: Observation, at: number) {
  if (post.dayTwo) return post.dayTwo;
  const dueAt = twoDayDue(post);
  if (dueAt === undefined || at < dueAt || !Number.isFinite(at)) return;
  if (!Object.values(fresh.counts).some(n => typeof n === 'number' && Number.isFinite(n))) return;
  // Capture the same reading for every metric. A retained count from a previous visit is not a 48-hour observation.
  return {dueAt, at, counts:{...fresh.counts}, approximate:[...fresh.approximate]};
}

export function dueCaptureKeys(posts: TeamPost[], refs: PublicRef[], now: number) {
  const known = new Map(refs.map(ref => [ref.key, ref]));
  const due: {key:string; time:number}[] = [];
  for (const post of posts) {
    const time = twoDayDue(post);
    const ref = known.get(post.key);
    if (post.dayTwo || !time || time > now || !ref || !recentPublication(post.published,now)) continue;
    if (ref.attempted && ref.attempted >= time && now - ref.attempted < retryInterval) continue;
    due.push({key:post.key, time});
  }
  // First protect deadlines we can still meet, then catch up the older ones.
  due.sort((a,b) => Number(now-a.time > onTimeWindow) - Number(now-b.time > onTimeWindow) || a.time-b.time);
  return due.map(item => item.key);
}
