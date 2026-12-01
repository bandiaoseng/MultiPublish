import type { Account, Platform } from '../shared/types';
import type { InboxData, InboxKind } from '../shared/inbox';
import type { InboxResponse } from './inbox-adapters';

export function inboxFailure(platform: Platform, kind: InboxKind, error: unknown, responses: InboxResponse[] = []) {
  const message = (error instanceof Error ? error.message : String(error)).replace(/^Error:\s*/, '');
  if (message.includes('LOGIN_REQUIRED')) return { login: true, slowRetry: false, detail: '平台要求重新登录，账号数据仍保留' };
  if (platform === 'kuaishou' && kind === 'comment') {
    const failure = [...responses].reverse().find(r => r.path.endsWith('/comment/commentList') && r.data?.result !== undefined && Number(r.data.result) !== 1);
    if (failure) {
      const code = String(failure.data.result), reason = String(failure.data.error_msg || failure.data.message || '平台未接受评论读取').slice(0,80);
      // 119110 is a server rejection, not a confirmed empty comment list.
      // Its precise server-side cause is undocumented; do not assert logout or a ban.
      return { login: false, slowRetry: code === '119110', detail: `快手评论读取失败（${code}：${reason}）` };
    }
  }
  return { login: false, slowRetry: false, detail: message.slice(0,160) || '消息检查未完成' };
}

export function recordInboxFailure(data: InboxData, account: Account, kind: InboxKind, failure: ReturnType<typeof inboxFailure>, now = Date.now()) {
  let channel = data.channels.find(c => c.accountId === account.id && c.kind === kind);
  if (!channel) { channel = { accountId: account.id, kind, status: 'error', detail: '' }; data.channels.push(channel); }
  const count = Math.min(10, (channel.failureCount || 0) + 1);
  const delay = failure.login ? 300000 : failure.slowRetry ? Math.min(1800000, 300000 * 2 ** (count-1)) : 120000;
  channel.failureCount = count; channel.retryAt = now + delay; channel.lastAttempt = now;
  channel.status = failure.login ? 'login_required' : 'error';
  channel.detail = failure.detail + (failure.slowRetry ? `；${delay/60000} 分钟后自动重试，原评论已保留` : '');
  return channel.retryAt;
}
