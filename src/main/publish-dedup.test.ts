import assert from 'node:assert/strict';
import test from 'node:test';
import { findSuccessfulPublication, PublishTaskQueue } from './publish-dedup.ts';
import type { PublishDraft, PublishTask } from '../shared/types';

const draft: PublishDraft = { id: 'first', type: 'video', title: '同一个视频', description: '', topics: [], mediaPaths: ['F:\\Videos\\example.mp4'], accountIds: [], createdAt: '' };
const task: PublishTask = { id: 'failed-in-first-batch', draftId: draft.id, accountId: 'weixin-account', platform: 'weixin', title: draft.title, status: 'manual_required', message: '', createdAt: '', updatedAt: '' };
const laterDraft = { ...draft, id: 'second', topics: ['changed-topic'], mediaPaths: ['f:/videos/example.mp4'] };
const success: PublishTask = { ...task, id: 'success-in-second-batch', draftId: laterDraft.id, status: 'success' };

test('later-batch success prevents retrying the earlier failed batch for the same account and video', () => {
  assert.equal(findSuccessfulPublication({drafts: [draft, laterDraft], tasks: [task, success]}, task, draft)?.id, success.id);
});
test('different account or media and non-submitted outcomes do not count as success', () => {
  for (const changed of [{accountId: 'other-account'}, {platform: 'douyin' as const}, {status: 'manual_required' as const}, {status: 'publishing' as const}]) {
    assert.equal(findSuccessfulPublication({drafts: [draft, laterDraft], tasks: [{...success, ...changed}]}, task, draft), undefined);
  }
  for (const changed of [{mediaPaths: ['F:/Videos/other.mp4']}, {mediaPaths: []}]) {
    assert.equal(findSuccessfulPublication({drafts: [draft, {...laterDraft, ...changed}], tasks: [success]}, task, draft), undefined);
  }
});
test('an already successful task remains protected even if its original draft was removed', () => {
  assert.equal(findSuccessfulPublication({drafts: [], tasks: [success]}, success, laterDraft)?.id, success.id);
});

test('native scheduled and uncertain submitted tasks cannot be duplicated',()=>{
  for(const status of ['scheduled','schedule_unconfirmed','submission_unconfirmed'] as const){
    const item={...success,status};assert.equal(findSuccessfulPublication({drafts:[draft,laterDraft],tasks:[item]},task,draft)?.id,item.id);
  }
});
test('dedup uses the effective platform title and preserves other platforms',()=>{
  const previous={...laterDraft,title:'统一标题不同',platformOptions:{weixin:{title:draft.title}}};
  assert.equal(findSuccessfulPublication({drafts:[previous],tasks:[success]},task,draft)?.id,success.id);
  assert.equal(findSuccessfulPublication({drafts:[{...previous,platformOptions:{weixin:{title:'平台实际标题不同'}}}],tasks:[success]},task,draft)?.id,success.id);
});
test('concurrent repeated requests are coalesced and queued jobs see the preceding success', async () => {
  const queue = new PublishTaskQueue();
  const data = {drafts: [draft, laterDraft], tasks: [{...task}, {...success, status: 'pending' as PublishTask['status']}]};
  let release!: () => void, uploads = 0;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const run = (candidate: PublishTask, content: PublishDraft, slow = false) => queue.run(candidate.accountId, candidate.id, async () => {
    if (findSuccessfulPublication(data, candidate, content)) return;
    uploads++;
    if (slow) await wait;
    data.tasks.find(x => x.id === candidate.id)!.status = 'success';
  });
  const first = run(task, draft, true);
  const repeated = run(task, draft);
  assert.equal(first, repeated);
  const later = run(success, laterDraft);
  await Promise.resolve();
  release();
  await Promise.all([first, repeated, later]);
  assert.equal(uploads, 1);
});
test('a rejected job releases the account queue and does not block other accounts', async () => {
  const queue = new PublishTaskQueue(), seen: string[] = [];
  const failed = queue.run('a', '1', async () => { throw new Error('fixture'); });
  const next = queue.run('a', '2', async () => { seen.push('a'); });
  const other = queue.run('b', '3', async () => { seen.push('b'); });
  await assert.rejects(failed, /fixture/);
  await Promise.all([next, other]);
  assert.deepEqual(seen.sort(), ['a', 'b']);
});
