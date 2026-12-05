/** 时间与数字格式化工具（列表 / 抽屉 / 导出共用） */

function pad(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

export function formatClock(ts: number): string {
  const d = new Date(ts);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

/** 2026-12-06 02:08 */
export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  return (
    d.getFullYear() +
    '-' +
    pad(d.getMonth() + 1) +
    '-' +
    pad(d.getDate()) +
    ' ' +
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes())
  );
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 列表里的相对时间：刚刚 / 5 分钟前 / 3 小时前 / 昨天 / 3 天前 / 12月3日 */
export function formatRelativeTime(ts: number, now: number = Date.now()): string {
  const diff = now - ts;
  if (!Number.isFinite(ts) || diff < 60_000) return '刚刚';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return minutes + ' 分钟前';
  const today = startOfDay(now);
  const day = startOfDay(ts);
  if (day === today) {
    const hours = Math.floor(diff / 3_600_000);
    return (hours < 1 ? 1 : hours) + ' 小时前';
  }
  if (day === today - 86_400_000) return '昨天';
  const days = Math.round((today - day) / 86_400_000);
  if (days < 7) return days + ' 天前';
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return sameYear
    ? d.getMonth() + 1 + '月' + d.getDate() + '日'
    : d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
}

/** 12800 → 12.8k */
export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return (n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '') + 'k';
  return (n / 1_000_000).toFixed(2).replace(/\.00$/, '') + 'M';
}

/** 截断长文本，按字符数 */
export function truncate(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return t.slice(0, max) + '…';
}

/** 从异常里取出可读文案 */
export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return '未知错误';
}
