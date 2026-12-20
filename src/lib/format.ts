/**
 * 时间显示，统一用浏览器内置的 Intl，不引入日期库。
 */

/** 时刻，如 14:32 */
const TIME = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

/** 月日，如 10月28日 */
const MONTH_DAY = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' });

/** 年月日，如 2025/10/28 */
const FULL_DATE = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });

/** 两个时间是否在本地时区的同一天 */
function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** 解析后端返回的 ISO 8601 时间，无法解析时返回 null，由调用方原样显示 */
function parseIso(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 是否是 now 在本地时区的前一天 */
function isYesterday(date: Date, now: Date): boolean {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return isSameDay(date, yesterday);
}

/**
 * 紧凑的时间：今天只显示时刻，昨天显示「昨天 时刻」，今年显示月日与时刻，更早只显示日期。
 *
 * @param iso 后端返回的 ISO 8601 时间
 * @param now 当前时间，测试时可传入
 */
export function formatTime(iso: string, now: Date = new Date()): string {
  const date = parseIso(iso);
  if (date === null) {
    return iso;
  }
  if (isSameDay(date, now)) {
    return TIME.format(date);
  }
  if (isYesterday(date, now)) {
    return `昨天 ${TIME.format(date)}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${MONTH_DAY.format(date)} ${TIME.format(date)}`;
  }
  return FULL_DATE.format(date);
}

/**
 * 只到日期的紧凑写法：今天、昨天、今年显示月日，更早显示年月日。用于不需要精确到时刻的地方，如创建日期。
 *
 * @param iso 后端返回的 ISO 8601 时间
 * @param now 当前时间，测试时可传入
 */
export function formatDate(iso: string, now: Date = new Date()): string {
  const date = parseIso(iso);
  if (date === null) {
    return iso;
  }
  if (isSameDay(date, now)) {
    return '今天';
  }
  if (isYesterday(date, now)) {
    return '昨天';
  }
  return date.getFullYear() === now.getFullYear() ? MONTH_DAY.format(date) : FULL_DATE.format(date);
}

/** 完整时间，用于悬停提示，如 2026/10/30 14:32:05 */
export function formatFullTime(iso: string): string {
  const date = parseIso(iso);
  return date === null ? iso : date.toLocaleString('zh-CN', { hour12: false });
}

/** 带年份的本地日期，如 2026/12/20；用于跨年的订阅开通/到期日，避免省去年份引起误解 */
export function formatYearDate(iso: string): string {
  const date = parseIso(iso);
  return date === null ? iso : FULL_DATE.format(date);
}

/** 当前浏览器的时区名称（如 Asia/Shanghai、America/Los_Angeles），用于在时间密集页面提示口径 */
export function localTimeZoneLabel(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || '本地时区';
}
