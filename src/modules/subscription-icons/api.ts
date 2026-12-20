/**
 * 订阅图标库的管理接口：yado_ai `/v1/admin/yadoa/subscription-icons/*`，结构以 yado_ai 的 openapi.json 为准。
 *
 * 芽豆账本按订阅名找服务图标，找到的记进图标库给所有人用。美国、广州各有一个图标库，每个接口都要指明查哪套服务器。
 * 这里看三组：「图标不对」是用户报过错或派了 agent 去找的；「最近新增」是自动学到、还没人看过的；
 * 「已确认」是初始名单、人工指定的和看过确认的。图标不对时可以换成库里已有的、上传图片、让管理员 Mac 上的 agent 去找，
 * 或停用（App 显示分类图标）、认定没错。
 * 另有「没找到」：App 查图标没找到的名字（不记是谁查的），可以同样换成已有的、上传、派 agent，或「不用找」。
 */
import { AIS } from '../../lib/ai';
import type { ServerId } from '../../lib/config';
import { request } from '../../lib/http';

/** 三组：reported 图标不对，pending 最近新增，confirmed 已确认 */
export type IconGroup = 'reported' | 'pending' | 'confirmed';

/** 服务的分类，与 App 的订阅分类一致 */
export type IconCategory = 'media' | 'ai' | 'software' | 'cloud' | 'membership' | 'other';

/** 分类筛选：多一个「还没有分类」 */
export type IconCategoryFilter = IconCategory | 'none';

/** 来源：seed 初始名单，search 按名字搜 App Store，ai 模型认出，manual 人工指定，web 图标取自官网（只用于服务） */
export type IconSource = 'seed' | 'search' | 'ai' | 'manual' | 'web';

/** 分类筛选项，顺序与 App 一致 */
export const CATEGORY_FILTERS: { value: IconCategoryFilter; label: string }[] = [
  { value: 'media', label: '影音' },
  { value: 'ai', label: 'AI' },
  { value: 'software', label: '软件工具' },
  { value: 'cloud', label: '云存储' },
  { value: 'membership', label: '生活会员' },
  { value: 'other', label: '其他' },
  { value: 'none', label: '未分类' },
];

/** 判断是否为分类筛选值 */
export function isCategoryFilter(value: string | null): value is IconCategoryFilter {
  return CATEGORY_FILTERS.some((option) => option.value === value);
}

/** 分类的显示名；没有分类时为 null */
export function categoryLabel(category: IconCategory | null): string | null {
  return category === null ? null : (CATEGORY_FILTERS.find((option) => option.value === category)?.label ?? category);
}

/** 来源的显示名 */
export function sourceLabel(source: IconSource): string {
  switch (source) {
    case 'seed':
      return '初始名单';
    case 'search':
      return '按名字搜到';
    case 'ai':
      return '模型认出';
    case 'manual':
      return '人工指定';
    case 'web':
      return '官网';
  }
}

/** 一个叫法 */
export interface IIconAlias {
  /** 归一化后的叫法（小写，去掉了空格、符号和「会员」「Plus」这类套餐说法） */
  key: string;
  source: IconSource;
  /** 是否等确认：自动学到、还在用、没确认过 */
  isPending: boolean;
  /** 确认的时刻；没确认过为 null */
  confirmedAt: string | null;
  /** 停用的时刻（报错人数到了或管理员停用）；还在用为 null */
  disabledAt: string | null;
  /** 几个不同的人报过「图标不对」 */
  reportCount: number;
  /** 最近一次报错的时刻 */
  latestReportAt: string | null;
  /** 学到的时刻 */
  createdAt: string;
}

/** agent 找到的一个候选 */
export interface IIconCandidate {
  name: string;
  /** App Store App ID；取自官网的为 null */
  appStoreId: number | null;
  storefront: string;
  /** 官网；App Store 的为 null */
  website: string | null;
  /** 图标地址；官网的是 yado_ai 上的路径，用 iconSrc 补全 */
  iconUrl: string;
  category: IconCategory | null;
  /** agent 的一句说明 */
  note: string | null;
}

/** 找图标任务的状态：排队中、正在找、找到了、没找到 */
export type IconTaskStatus = 'queued' | 'running' | 'done' | 'failed';

/** 还没处理完的找图标任务 */
export interface IIconTask {
  id: string;
  status: IconTaskStatus;
  aliasKeys: string[];
  note: string | null;
  candidates: IIconCandidate[];
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** 开着「自动派 agent」时自动派的；管理员手动派的为 false */
  isAuto: boolean;
}

/** 图标库里的一个服务 */
export interface IIconService {
  id: string;
  /** 官方名 */
  name: string;
  /** 图标地址；官网的服务是 yado_ai 上的路径，用 iconSrc 补全 */
  iconUrl: string;
  source: IconSource;
  /** App Store App ID；官网的服务为 null */
  appStoreId: number | null;
  /** 查到这个 App 的 App Store 地区，两位小写 */
  storefront: string;
  /** 图标取自官网时的官网（不带 https:// 和 www.）；App Store 的服务为 null */
  website: string | null;
  category: IconCategory | null;
  /** 写进库的时刻 */
  createdAt: string;
  /** 等确认的叫法里最近学到的时刻；没有等确认的为 null */
  latestPendingAt: string | null;
  /** 最近出事的时刻（报错、派任务、找完）；不在「图标不对」里为 null */
  latestIssueAt: string | null;
  /** 还在用的叫法，加上停用了但有人报过的；有人报过的在前，再是等确认的 */
  aliases: IIconAlias[];
  /** 还没处理完的找图标任务 */
  task: IIconTask | null;
}

/** 列表的一页 */
export interface IIconPage {
  items: IIconService[];
  /** 符合条件的总数 */
  total: number;
  /** 「最近新增」一共几个服务，不受分类和关键字影响 */
  pendingCount: number;
  /** 「图标不对」一共几个服务，不受分类和关键字影响 */
  reportedCount: number;
  /** 「没找到」一共几个名字 */
  missedCount: number;
}

/** 「没找到」里的一个名字：App 查图标没找到的订阅名，不记是谁查的 */
export interface IIconMiss {
  /** 归一化后的叫法；改图标、派 agent、不用找都用它 */
  key: string;
  /** 最近一次查询时用户写的名字 */
  name: string;
  /** 最近一次查询的 App Store 地区，两位小写 */
  storefront: string;
  /** 查了几次 */
  lookupCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  /** 最近一次有用户说图标不对的时刻（名字带了别的字，查到的图标不在库里）；只是没找到时为 null */
  reportedAt: string | null;
  /** 用户说不对的那个图标所属的服务；不知道或只是没找到时为 null */
  reportedService: { id: string; name: string; iconUrl: string } | null;
  /** 还没处理完的找图标任务 */
  task: IIconTask | null;
}

/** 「没找到」的一页 */
export interface IIconMissPage {
  /** 最近查过的在前 */
  items: IIconMiss[];
  /** 符合关键字的总数 */
  total: number;
  /** 「没找到」一共几个名字，不受关键字影响 */
  missedCount: number;
}

/** 列表筛选条件 */
export interface IIconFilter {
  /** all：全部还有在用叫法的服务（挑服务用） */
  group: IconGroup | 'all';
  /** 不传表示全部分类 */
  category?: IconCategoryFilter;
  /** 关键字：官方名、官网和叫法里包含它的 */
  q?: string;
  offset?: number;
  limit?: number;
}

/** 一页几项 */
export const PAGE_SIZE = 50;

/** 服务端路径前缀 */
const BASE = '/v1/admin/yadoa/subscription-icons';

/**
 * 查一页服务。
 *
 * @param server 哪套服务器
 * @param filter 分组与筛选条件
 */
export function listIcons(server: ServerId, filter: IIconFilter): Promise<IIconPage> {
  return request<IIconPage>(AIS[server], `${BASE}/services`, {
    query: {
      group: filter.group,
      category: filter.category,
      q: filter.q,
      offset: filter.offset,
      limit: filter.limit ?? PAGE_SIZE,
    },
  });
}

/**
 * 查一页「没找到」的名字。
 *
 * @param server 哪套服务器
 * @param q 关键字：名字里包含它的；不传表示全部
 * @param offset 跳过前几项
 */
export function listMisses(server: ServerId, q: string | undefined, offset: number): Promise<IIconMissPage> {
  return request<IIconMissPage>(AIS[server], `${BASE}/misses`, { query: { q, offset, limit: PAGE_SIZE } });
}

/**
 * 「不用找」：名字不再出现在「没找到」里，它的任务关掉。
 *
 * @param server 哪套服务器
 * @param keys 名字的 key
 */
export function dismissMisses(server: ServerId, keys: string[]): Promise<unknown> {
  return request<unknown>(AIS[server], `${BASE}/misses/dismiss`, { method: 'POST', body: { keys } });
}

/**
 * 确认一个服务的新叫法：只确认传入的（看到的）叫法，期间新学到的留在「最近新增」。
 *
 * @param server 哪套服务器
 * @param serviceId 服务 ID
 * @param aliasKeys 看到的、等确认的叫法
 * @returns 这次确认了几个叫法
 */
export async function confirmIcon(server: ServerId, serviceId: string, aliasKeys: string[]): Promise<number> {
  const result = await request<{ confirmedCount: number }>(
    AIS[server],
    `${BASE}/services/${serviceId}/confirm`,
    { method: 'POST', body: { aliasKeys } },
  );
  return result.confirmedCount;
}

/** 改图标的结果 */
interface IFixResult {
  /** 叫法现在指向的服务 */
  serviceId: string;
  /** 改了几个叫法 */
  fixedCount: number;
}

/**
 * 把叫法改指向库里已有的服务。改过的叫法算人工指定、确认过，报错清掉。
 * aliasKeys 也可以是「没找到」里名字的 key（上传、用候选也一样）：给它建叫法，从「没找到」拿掉。
 *
 * @param server 哪套服务器
 * @param aliasKeys 要改的叫法
 * @param serviceId 改指向的服务
 */
export function relinkIcon(server: ServerId, aliasKeys: string[], serviceId: string): Promise<IFixResult> {
  return request<IFixResult>(AIS[server], `${BASE}/aliases/relink`, { method: 'POST', body: { aliasKeys, serviceId } });
}

/** 上传图标的内容 */
export interface IIconUpload {
  aliasKeys: string[];
  /** 服务的官方名 */
  name: string;
  /** 官网；库里已有这个官网的服务时换掉它的图标 */
  website: string;
  category: IconCategory | null;
  /** 图片的 data: 地址或 base64（方形 PNG/JPEG） */
  image: string;
}

/**
 * 上传图标，把叫法改指向它。
 *
 * @param server 哪套服务器
 * @param upload 叫法、官方名、官网、分类和图片
 */
export function uploadIcon(server: ServerId, upload: IIconUpload): Promise<IFixResult> {
  return request<IFixResult>(AIS[server], `${BASE}/aliases/upload`, { method: 'POST', body: upload });
}

/**
 * 用 agent 找到的某个候选。
 *
 * @param server 哪套服务器
 * @param taskId 任务 ID
 * @param candidateIndex 第几个候选，从 0 开始
 */
export function applyCandidate(server: ServerId, taskId: string, candidateIndex: number): Promise<IFixResult> {
  return request<IFixResult>(AIS[server], `${BASE}/tasks/${taskId}/apply`, { method: 'POST', body: { candidateIndex } });
}

/**
 * 停用叫法（不要图标）：App 显示分类图标。
 *
 * @param server 哪套服务器
 * @param aliasKeys 叫法
 * @returns 停用了几个
 */
export async function disableAliases(server: ServerId, aliasKeys: string[]): Promise<number> {
  const result = await request<{ count: number }>(AIS[server], `${BASE}/aliases/disable`, {
    method: 'POST',
    body: { aliasKeys },
  });
  return result.count;
}

/**
 * 认定报错不成立（其实没错）：清掉报错、恢复使用、算确认过。
 *
 * @param server 哪套服务器
 * @param aliasKeys 叫法
 * @returns 处理了几个
 */
export async function dismissReports(server: ServerId, aliasKeys: string[]): Promise<number> {
  const result = await request<{ count: number }>(AIS[server], `${BASE}/aliases/dismiss`, {
    method: 'POST',
    body: { aliasKeys },
  });
  return result.count;
}

/**
 * 让管理员 Mac 上的 agent 去找对的图标。之前没处理完的任务会被关掉。
 *
 * @param server 哪套服务器
 * @param serviceId 图标不对的服务
 * @param aliasKeys 要改的叫法
 * @param note 给 agent 的提示
 */
export async function createIconTask(
  server: ServerId,
  serviceId: string,
  aliasKeys: string[],
  note: string,
): Promise<string> {
  const result = await request<{ taskId: string }>(AIS[server], `${BASE}/services/${serviceId}/tasks`, {
    method: 'POST',
    body: { aliasKeys, note: note === '' ? undefined : note },
  });
  return result.taskId;
}

/**
 * 让 agent 去认「没找到」里的名字并找图标。之前没处理完的任务会被关掉。
 *
 * @param server 哪套服务器
 * @param key 名字的 key
 * @param note 给 agent 的提示
 */
export function createMissTask(server: ServerId, key: string, note: string): Promise<unknown> {
  return request<unknown>(AIS[server], `${BASE}/misses/tasks`, {
    method: 'POST',
    body: { key, note: note === '' ? undefined : note },
  });
}

/** 「没找到」自动派 agent 的开关 */
export interface IAutoTaskState {
  /** 开着时，第一次没找到的名字自动派 agent 去找 */
  isEnabled: boolean;
  /** 最近一次切换的时刻；从没切换过为 null */
  updatedAt: string | null;
  /** 最近一次切换的管理员（Logto 用户 ID） */
  updatedBy: string | null;
  /** 今天（北京时间）已经自动派了几条 */
  todayCount: number;
  /** 每天最多自动派几条 */
  dailyLimit: number;
}

/**
 * 查「自动派 agent」开关；传了 isEnabled 时打开或关掉。返回之后的状态。
 *
 * @param server 哪套服务器
 * @param isEnabled 不传只查
 */
export function requestAutoTask(server: ServerId, isEnabled?: boolean): Promise<IAutoTaskState> {
  return request<IAutoTaskState>(AIS[server], `${BASE}/auto-task`, isEnabled === undefined ? {} : { method: 'PUT', body: { isEnabled } });
}

/**
 * 侧栏角标的数：「图标不对」加「没找到」，都是要人处理的。
 *
 * @param server 哪套服务器
 */
export async function countIconIssues(server: ServerId): Promise<number> {
  const page = await listIcons(server, { group: 'reported', limit: 1 });
  return page.reportedCount + page.missedCount;
}

/**
 * 图标的完整地址：官网的服务存的是 yado_ai 上的路径，按这套服务器的 yado_ai 地址补全。
 *
 * @param server 哪套服务器
 * @param iconUrl 接口给的图标地址
 */
export function iconSrc(server: ServerId, iconUrl: string): string {
  return iconUrl.startsWith('/') ? new URL(iconUrl, AIS[server].baseUrl).toString() : iconUrl;
}

/**
 * 找出一个服务里「有问题」的叫法（有人报过、已停用，或正在找图标任务里的叫法）。
 *
 * @param service 服务
 */
export function issueAliasKeys(service: Pick<IIconService, 'aliases' | 'task'>): string[] {
  const taskKeys = new Set(service.task?.aliasKeys ?? []);
  return service.aliases
    .filter((alias) => alias.reportCount > 0 || alias.disabledAt !== null || taskKeys.has(alias.key))
    .map((alias) => alias.key);
}

/**
 * 图标从哪来的链接：App Store 的服务链到 App 页面，官网的服务链到官网。
 *
 * @param service 服务
 */
export function originHref(service: Pick<IIconService, 'appStoreId' | 'storefront' | 'website'>): string {
  if (service.appStoreId !== null) {
    return `https://apps.apple.com/${service.storefront}/app/id${service.appStoreId}`;
  }
  return `https://${service.website ?? ''}`;
}

/**
 * 图标从哪来的文字：App Store 的服务写「App Store（地区）」，官网的服务写官网。
 *
 * @param service 服务
 */
export function originLabel(service: Pick<IIconService, 'appStoreId' | 'storefront' | 'website'>): string | null {
  return service.appStoreId !== null ? `App Store（${service.storefront.toUpperCase()}）` : service.website;
}
