import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePublishAt,scheduleText,validatePublishAt} from './publish-schedule.ts';
const now=Date.parse('2026-11-18T10:00:00Z');
test('native schedule uses one absolute minute with explicit Beijing display',()=>{
  assert.equal(validatePublishAt('2026-11-19T10:30:00+08:00',['douyin','weixin','xiaohongshu','kuaishou','baijiahao'],'video',now),'2026-11-19T02:30:00.000Z');
  assert.equal(scheduleText('2026-11-19T02:30:00.000Z'),'2026-11-19 10:30');
  assert.equal(parsePublishAt(undefined),undefined);
  // Stored times must remain readable even after the scheduled day.
  assert.equal(parsePublishAt('2020-01-01T00:00:00Z'),'2020-01-01T00:00:00.000Z');
});
test('reject unsafe timing before creating any task, never silently publish immediately',()=>{
  for(const time of [null,'bad','2026-11-19 10:30','2026-11-19T10:30:23Z','2026-11-18T10:02:00Z','2026-12-18T10:00:00Z'])assert.throws(()=>validatePublishAt(time,['douyin'],'video',now));
  assert.throws(()=>validatePublishAt('2026-11-19T10:00:00Z',['bilibili'],'video',now));
  assert.throws(()=>validatePublishAt('2026-11-19T10:00:00Z',['weixin'],'image_text',now));
});
