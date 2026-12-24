/**
 * AI 错题的管理接口：yado_ai `/v1/admin/yadoa/ai-improve/*`，结构以 yado_ai 的 openapi.json 为准。
 *
 * 用户点踩、或自己改掉了 AI 刚记的，服务器上的 AI 把那句话改写成错题（人名、金额都换过），重做一遍还会错才列出来。
 * **看不到用户的原话**：yado_ai 没有这样的接口，这里也不要加；隐私政策写了没有人看原文。
 */
import { AIS } from '../../lib/ai';
import type { ServerId } from '../../lib/config';
import { request } from '../../lib/http';

/** 错题的状态：open 待改，fixed 改好了，ignored 不改 */
export type CaseStatus = 'open' | 'fixed' | 'ignored';

/** 一笔流水，账户、分类用题目里的编号 */
export interface ICaseEntry {
  type: 'expense' | 'income';
  amount: string;
  /** 外币才有 */
  currency: string | null;
  categoryId: string;
  accountId: string | null;
  date: string;
  note: string | null;
}

/** 做了什么事；action 为 record 时是记账，entries 是记的几笔 */
export interface IOutcome {
  action: string;
  entries: ICaseEntry[];
}

/** 一道错题 */
export interface IImproveCase {
  id: string;
  /** 错在哪一类，见 KIND_LABELS */
  kind: string;
  title: string;
  content: {
    scene: {
      currency: string;
      today: string;
      accounts: { id: string; name: string; type: string }[];
      defaultAccountId: string | null;
      categories: { id: string; name: string; type: 'expense' | 'income' }[];
      /** 上一句和 AI 的追问；这一句在回答追问时才有 */
      previousText: string | null;
      question: string | null;
      text: string;
    };
    expected: IOutcome;
    actual: IOutcome;
    tier: string;
  };
  status: CaseStatus;
  hitCount: number;
  firstSeenOn: string;
  lastSeenOn: string;
  /** 最近一次重跑对没对；没跑过为 null */
  isLastCheckPassed: boolean | null;
  lastCheckedAt: string | null;
}

/** 一项计数 */
export interface ICount {
  key: string;
  count: number;
}

/** 重跑对了几条、错了几条；两者加起来小于总数时是还没跑到或模型出错 */
export interface IReplayCount {
  total: number;
  passed: number;
  failed: number;
}

/** 近几天的数字和最近一次重跑 */
export interface IImproveSummary {
  days: number;
  ratings: ICount[];
  reasons: ICount[];
  corrections: ICount[];
  changedFields: ICount[];
  outcomes: ICount[];
  pendingSamples: number;
  replay: {
    isRunning: boolean;
    startedAt: string | null;
    finishedAt: string | null;
    cases: IReplayCount;
    samples: IReplayCount;
  };
}

/** 接口前缀 */
const BASE = '/v1/admin/yadoa/ai-improve';

/**
 * 近几天的数字。
 *
 * @param server 哪套服务器
 * @param days 近几天
 */
export function fetchImproveSummary(server: ServerId, days: number): Promise<IImproveSummary> {
  return request<IImproveSummary>(AIS[server], `${BASE}/summary`, { query: { days } });
}

/**
 * 某个状态的错题，出现次数多的在前。
 *
 * @param server 哪套服务器
 * @param status 状态
 */
export async function fetchImproveCases(server: ServerId, status: CaseStatus): Promise<IImproveCase[]> {
  return (await request<{ cases: IImproveCase[] }>(AIS[server], `${BASE}/cases`, { query: { status } })).cases;
}

/**
 * 改一道错题的状态。
 *
 * @param server 哪套服务器
 * @param id 错题
 * @param status 改成什么
 */
export async function updateImproveCase(server: ServerId, id: string, status: CaseStatus): Promise<void> {
  await request<null>(AIS[server], `${BASE}/cases/${id}`, { method: 'PUT', body: { status } });
}

/**
 * 改完提示词后重跑一遍，后台进行，进度在 summary 的 replay 里。
 *
 * @param server 哪套服务器
 * @throws ApiError 正在跑、AI 暂停或当天额度用完（409 IMPROVE_REPLAY_UNAVAILABLE）
 */
export async function startImproveReplay(server: ServerId): Promise<void> {
  await request<null>(AIS[server], `${BASE}/replay`, { method: 'POST' });
}

/** 错在哪一类、点踩原因、改了哪一项的中文；不认识的原样显示 */
const LABELS: Record<string, string> = {
  amount: '金额',
  category: '分类',
  account: '账户',
  date: '日期',
  direction: '收支弄反',
  note: '备注',
  missing_entry: '少记了',
  extra_entry: '多记了',
  misunderstood: '没听懂',
  other: '其他',
  up: '赞',
  down: '踩',
  edited: '自己改了',
  undone: '撤销了',
  deleted: '删了',
  case: '成了错题',
  not_reproduced: '原因不明',
  not_mistake: '不是 AI 的错',
  failed: '没整理成',
};

/** 各种代号的中文 */
export function improveLabel(key: string): string {
  return LABELS[key] ?? key;
}

/** 做的事的中文，record 之外的 */
const ACTION_LABELS: Record<string, string> = {
  record: '记账',
  update: '改记录',
  delete: '删记录',
  query: '查账',
  transfer: '转账',
  account: '改账户或余额',
  recurring: '周期记账',
  subscription: '订阅',
  ask: '追问',
  reply: '只回了话',
};

/** 把一笔写成一行：「支出 63，餐饮，微信，12-24，火锅」 */
function describeEntry(entry: ICaseEntry, item: IImproveCase): string {
  const { scene } = item.content;
  const category = scene.categories.find((candidate) => candidate.id === entry.categoryId && candidate.type === entry.type);
  const account = scene.accounts.find((candidate) => candidate.id === entry.accountId);
  return [
    `${entry.type === 'income' ? '收入' : '支出'} ${entry.amount}${entry.currency === null ? '' : ` ${entry.currency}`}`,
    category?.name ?? entry.categoryId,
    account?.name ?? '没选账户',
    entry.date.slice(5),
    ...(entry.note === null ? [] : [entry.note]),
  ].join('，');
}

/** 应该怎么处理、AI 怎么处理的，一笔一行 */
export function describeOutcome(outcome: IOutcome, item: IImproveCase): string[] {
  return outcome.entries.length > 0
    ? outcome.entries.map((entry) => describeEntry(entry, item))
    : [ACTION_LABELS[outcome.action] ?? outcome.action];
}

/** 把几道错题写成一段文字，贴给 Claude 改提示词；题目不含真实信息，可以往外贴 */
export function toPromptText(cases: readonly IImproveCase[]): string {
  return cases
    .map((item, index) => {
      const { scene, expected, actual, tier } = item.content;
      return [
        `${index + 1}. ${item.title}（${improveLabel(item.kind)}，出现 ${item.hitCount} 次，档位 ${tier}）`,
        `   今天：${scene.today}；账户：${scene.accounts.map((account) => account.name).join('、')}`,
        ...(scene.question === null ? [] : [`   上一句：${scene.previousText ?? '（没有）'}`, `   AI 追问：${scene.question}`]),
        `   用户说：${scene.text}`,
        `   应该：${describeOutcome(expected, item).join('；')}`,
        `   AI 做的：${describeOutcome(actual, item).join('；')}`,
      ].join('\n');
    })
    .join('\n\n');
}
