import {samePublication} from '../shared/publish-flow.ts';
import { draftForPlatform } from '../shared/platform-options.ts';
import type { AppData, PublishDraft, PublishTask } from '../shared/types';


/** Consult the latest store, including successes in later batches, before any upload. */
export function findSuccessfulPublication(data: Pick<AppData, 'tasks' | 'drafts'>, task: PublishTask, draft: PublishDraft) {
  return data.tasks.find(candidate => ['success','scheduled','schedule_unconfirmed','submission_unconfirmed'].includes(candidate.status) && candidate.accountId === task.accountId &&
    candidate.platform === task.platform && (candidate.id === task.id ||
      data.drafts.some(previous => previous.id === candidate.draftId && samePublication(draftForPlatform(previous, task.platform), draftForPlatform(draft, task.platform)))));
}

export function recoverInterruptedTask(task:PublishTask, draft?:PublishDraft) {
  if (!['pending','opening','uploading','publishing','awaiting_review','review_ready'].includes(task.status)) return false;
  if (task.submitStartedAt || task.status==='publishing') {
    task.status=draft?.publishAt?'schedule_unconfirmed':'submission_unconfirmed';
    task.message='提交过程中助手已退出，请先在平台作品管理核对结果。';
  } else if (['awaiting_review','review_ready'].includes(task.status)) {
    task.status='review_expired';
    task.message='助手已重启，原设置已保留，请重新准备高级编辑。';
  } else {
    task.status='failed';
    task.message='助手在提交前退出，可从发布记录重新准备。';
  }
  task.updatedAt=new Date().toISOString();
  return true;
}

/** Coalesce repeated clicks and serialize work sharing one logged-in account. */
export class PublishTaskQueue {
  private accounts = new Map<string, Promise<void>>();
  private tasks = new Map<string, Promise<void>>();

  get busy(){return this.tasks.size>0}

  run(accountId: string, taskId: string, work: () => Promise<void>): Promise<void> {
    const running = this.tasks.get(taskId);
    if (running) return running;
    const previous = this.accounts.get(accountId) || Promise.resolve();
    const next = previous.catch(() => {}).then(work);
    this.accounts.set(accountId, next);
    this.tasks.set(taskId, next);
    const clean = () => {
      if (this.accounts.get(accountId) === next) this.accounts.delete(accountId);
      if (this.tasks.get(taskId) === next) this.tasks.delete(taskId);
    };
    next.then(clean, clean);
    return next;
  }
}
