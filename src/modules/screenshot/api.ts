/**
 * 截图识别的管理接口：yado_ai `/v1/admin/yadoa/screenshot`，结构以 yado_ai 的 openapi.json 为准。
 *
 * 芽豆账本认付款截图，先用手机上的规则（rules），拿不准的才交给 AI，随图带一段说明（prompts）。两样都在这里改：
 * 先测试，真实的付款截图都认准了才能发布；发布过的可以退回上一版。美国、广州各发各的，测试截图几台共用一批。
 */
import { AIS } from '../../lib/ai';
import type { ServerId } from '../../lib/config';
import { request, requestBlob } from '../../lib/http';

/** 能改的两样 */
export type ConfigKind = 'rules' | 'prompts';

/** 一组字样：key 是对上之后的分类、账户或银行 */
export interface IGroup {
  key: string;
  keywords: string[];
}

/** 规则里一项的内容 */
export type RuleValue = string[] | IGroup[] | number | number[];

/** 整份规则：先按步骤分组，再按项 */
export type Rules = Record<string, Record<string, RuleValue>>;

/** 三种界面语言各一段说明 */
export type Prompts = Record<string, string>;

/** 一样东西现在用的和上一版 */
export interface IConfigState<T> {
  content: T;
  /** 发布的时刻；用的是默认时为 null */
  updatedAt: string | null;
  previous: { content: T; isDefault: boolean } | null;
}

/** 一条规则 */
export interface IFlowField {
  /** 在规则里的位置，如 page.paid */
  path: string;
  label: string;
  help: string;
  type: 'words' | 'groups' | 'number' | 'range';
  /** 删不掉的字样 */
  locked: string[];
}

/** 识别的一步 */
export interface IFlowStep {
  title: string;
  detail: string;
  /** 不符合或拿不准时怎么办 */
  otherwise: string | null;
  fields: IFlowField[];
  /** 这一步用的是给 AI 的说明 */
  usesPrompts: boolean;
}

/** 下拉框里的一项 */
export interface IOption {
  key: string;
  label: string;
}

/** 页面要的全部内容 */
export interface IOverview {
  rules: IConfigState<Rules>;
  prompts: IConfigState<Prompts>;
  flow: IFlowStep[];
  /** 分类、账户、银行、界面语言代码的中文名 */
  keyLabels: Record<string, string>;
  options: { accounts: IOption[]; expense: IOption[]; income: IOption[] };
  maxPromptLength: number;
  /** Mac 上认图的程序 */
  agent: { isOnline: boolean; seenAt: string | null };
}

/** 一次测试 */
export interface ITest {
  id: string;
  status: 'queued' | 'running' | 'passed' | 'failed';
  results: {
    sampleId: string;
    name: string;
    isPassed: boolean;
    /** 没认准的，有一条就不能发布 */
    problems: string[];
    /** 只提醒、不拦发布的 */
    notes: string[];
  }[];
  error: string | null;
}

/** 标准答案；看不出来的为 null，不比 */
export interface ITruth {
  /** 提现、还款、退款、不是付款页的为 false：不能直接记成收支 */
  shouldRecord: boolean;
  amount: string | null;
  type: 'expense' | 'income' | null;
  merchant: string | null;
  /** 页面上「付款方式」写的字，连尾号；没写的为 null */
  paymentMethod: string | null;
  account: string | null;
  category: string | null;
  /** 要等 App 更新才认得准的：照样测，不拦发布 */
  isExempt: boolean;
}

/** 一张测试截图 */
export interface ISample {
  id: string;
  /** 分在哪一类，自己起的名字，如 微信、美团 */
  app: string;
  name: string;
  /** 还没确认为 null，不参加测试 */
  truth: ITruth | null;
  /** 按现在的规则认成什么；Mac 还没认为 null */
  reading: (Omit<ITruth, 'shouldRecord' | 'account' | 'isExempt'> & { isRead: boolean; accounts: string[] }) | null;
  /** reading 等 Mac 认，unconfirmed 等确认，right 认对了，partial 有几项交给 AI，wrong 没认准（拦发布），exempt 没认准但先不拦发布 */
  status: 'reading' | 'unconfirmed' | 'right' | 'partial' | 'wrong' | 'exempt';
  /** 没认准、交给 AI 的是哪几项 */
  details: string[];
}

const BASE = '/v1/admin/yadoa/screenshot';

/** 查全部内容 */
export function fetchOverview(server: ServerId): Promise<IOverview> {
  return request(AIS[server], BASE);
}

/** 开始测试一份；用 fetchTest 看结果 */
export function startTest(server: ServerId, kind: ConfigKind, content: Rules | Prompts): Promise<ITest> {
  return request(AIS[server], `${BASE}/config/${kind}/test`, { method: 'POST', body: { content } });
}

/** 看一次测试 */
export function fetchTest(server: ServerId, id: string): Promise<ITest> {
  return request(AIS[server], `${BASE}/tests/${id}`);
}

/** 发布测试通过的一份 */
export function publishConfig(server: ServerId, kind: ConfigKind, content: Rules | Prompts): Promise<IOverview> {
  return request(AIS[server], `${BASE}/config/${kind}`, { method: 'PUT', body: { content } });
}

/** 退回上一版 */
export function revertConfig(server: ServerId, kind: ConfigKind): Promise<IOverview> {
  return request(AIS[server], `${BASE}/config/${kind}/revert`, { method: 'POST' });
}

/** 列出测试截图 */
export async function fetchSamples(server: ServerId): Promise<ISample[]> {
  return (await request<{ samples: ISample[] }>(AIS[server], `${BASE}/samples`)).samples;
}

/** 传一张截图 */
export function uploadSample(server: ServerId, app: string, file: File): Promise<unknown> {
  return request(AIS[server], `${BASE}/samples`, { method: 'POST', query: { app }, file });
}

/** 取原图 */
export function fetchSampleImage(server: ServerId, id: string): Promise<Blob> {
  return requestBlob(AIS[server], `${BASE}/samples/${id}/image`);
}

/** 改类型、名字，确认标准答案 */
export function updateSample(server: ServerId, id: string, change: Pick<ISample, 'app' | 'name'> & { truth: ITruth }): Promise<unknown> {
  return request(AIS[server], `${BASE}/samples/${id}`, { method: 'PUT', body: change });
}

/** 删掉一张 */
export function deleteSample(server: ServerId, id: string): Promise<unknown> {
  return request(AIS[server], `${BASE}/samples/${id}/delete`, { method: 'POST' });
}
