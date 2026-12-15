/**
 * 订阅图标库的管理接口：yado_ai `/v1/admin/yadoa/subscription-icons/*`，结构以 yado_ai 的 openapi.json 为准。
 *
 * 芽豆账本按订阅名找服务图标，找到的记进图标库给所有人用。美国、广州各有一个图标库，每个接口都要指明查哪套服务器。
 * 这里看两组：「最近新增」是自动学到、还没人看过的；「已确认」是初始名单、人工指定的和看过确认的。
 */
import { AIS } from '../../lib/ai';
import type { ServerId } from '../../lib/config';
import { request } from '../../lib/http';

/** 两组：pending 最近新增，confirmed 已确认 */
export type IconGroup = 'pending' | 'confirmed';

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
  /** 是否等确认：自动学到且没确认过 */
  isPending: boolean;
  /** 确认的时刻；没确认过为 null */
  confirmedAt: string | null;
  /** 学到的时刻 */
  createdAt: string;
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
  /** 等确认的叫法里最近学到的时刻；已确认的服务为 null */
  latestPendingAt: string | null;
  /** 还在用的叫法，等确认的在前 */
  aliases: IIconAlias[];
}

/** 列表的一页 */
export interface IIconPage {
  items: IIconService[];
  /** 符合条件的总数 */
  total: number;
  /** 「最近新增」一共几个服务，不受分类和关键字影响 */
  pendingCount: number;
}

/** 列表筛选条件 */
export interface IIconFilter {
  group: IconGroup;
  /** 不传表示全部分类 */
  category?: IconCategoryFilter;
  /** 关键字：官方名、官网和叫法里包含它的 */
  q?: string;
  offset?: number;
  limit?: number;
}

/** 一页几项 */
export const PAGE_SIZE = 50;

/**
 * 查一页服务。
 *
 * @param server 哪套服务器
 * @param filter 分组与筛选条件
 */
export function listIcons(server: ServerId, filter: IIconFilter): Promise<IIconPage> {
  return request<IIconPage>(AIS[server], '/v1/admin/yadoa/subscription-icons/services', {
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
    `/v1/admin/yadoa/subscription-icons/services/${serviceId}/confirm`,
    { method: 'POST', body: { aliasKeys } },
  );
  return result.confirmedCount;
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
 * 图标从哪来的链接：App Store 的服务链到 App 页面，官网的服务链到官网。
 *
 * @param service 服务
 */
export function originHref(service: IIconService): string {
  if (service.appStoreId !== null) {
    return `https://apps.apple.com/${service.storefront}/app/id${service.appStoreId}`;
  }
  return `https://${service.website ?? ''}`;
}
