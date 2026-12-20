/**
 * 会员订阅管理接口与展示格式化，结构与 yado_ai 的 GET /v1/admin/memberships 保持一致。
 */
import { AIS } from '../../lib/ai';
import type { ServerId } from '../../lib/config';
import { request } from '../../lib/http';

/** 订阅计费周期 */
export type MembershipPeriod = 'month' | 'year';

/** 订阅当前状态 */
export type MembershipStatus = 'active' | 'expired' | 'revoked';

/** 付费来源分类 */
export type MembershipBillingKind = 'paid' | 'free' | 'unknown';

/** Apple 交易环境 */
export type MembershipEnvironment = 'Production' | 'Sandbox';

/** 按币种汇总的当期实付收入 */
export interface IMembershipCurrencyRevenue {
  currency: string;
  amount: string;
  count: number;
}

/** 顶部统计摘要（正式环境有效会员拆解，沙盒单独计数） */
export interface IMembershipSummary {
  activeCount: number;
  activeYearlyCount: number;
  activeMonthlyCount: number;
  activePaidCount: number;
  activePaidYearlyCount: number;
  activePaidMonthlyCount: number;
  activeFreeCount: number;
  activeUnknownCount: number;
  activePaidRevenue: IMembershipCurrencyRevenue[];
  sandboxActiveCount: number;
  expiredCount: number;
  revokedCount: number;
  totalCount: number;
}

/** 单条会员订阅记录 */
export interface IMembershipItem {
  originalTransactionId: string;
  latestTransactionId: string;
  userId: string;
  product: string;
  productId: string;
  period: MembershipPeriod | null;
  status: MembershipStatus;
  billingKind: MembershipBillingKind;
  environment: MembershipEnvironment;
  offerType: number | null;
  offerIdentifier: string | null;
  priceMilliunits: number | null;
  priceAmount: string | null;
  currency: string | null;
  storefront: string | null;
  periodStartedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
  grantCount: number;
}

/** 会员列表接口响应 */
export interface IMembershipListResponse {
  region: 'mainland' | 'global';
  generatedAt: string;
  summary: IMembershipSummary;
  items: IMembershipItem[];
  total: number;
  hasMore: boolean;
}

/** 列表查询参数 */
export interface IMembershipQuery {
  status: MembershipStatus | 'all';
  period: MembershipPeriod | 'all';
  billingKind: MembershipBillingKind | 'all';
  environment: MembershipEnvironment | 'all';
  limit?: number;
  offset?: number;
}

/** 常见币种的货币符号映射，未收录时原样展示三位币种码 */
const CURRENCY_SYMBOLS: Record<string, string> = {
  CNY: '¥',
  USD: 'US$',
  HKD: 'HK$',
  TWD: 'NT$',
  EUR: '€',
  GBP: '£',
  JPY: 'JP¥',
};

/**
 * 查询某套服务器的会员订阅统计与列表。
 */
export function fetchMemberships(server: ServerId, query: IMembershipQuery): Promise<IMembershipListResponse> {
  return request<IMembershipListResponse>(AIS[server], '/v1/admin/memberships', {
    query: {
      status: query.status,
      period: query.period,
      billingKind: query.billingKind,
      environment: query.environment,
      limit: query.limit,
      offset: query.offset,
    },
  });
}

/** 把后端返回的十进制金额字符串与币种码拼成易读的价格，如 ¥88、US$24.99 */
export function formatMoney(amount: string | null, currency: string | null): string {
  if (amount === null) {
    return '未记录';
  }
  if (currency === null || currency === 'UNKNOWN') {
    return amount;
  }
  const symbol = CURRENCY_SYMBOLS[currency];
  return symbol !== undefined ? `${symbol}${amount}` : `${currency} ${amount}`;
}

/** 订阅周期显示文案 */
export function periodLabel(period: MembershipPeriod | null): string {
  if (period === 'year') return '年付';
  if (period === 'month') return '月付';
  return '其他方案';
}

/** 订阅状态显示文案 */
export function statusLabel(status: MembershipStatus): string {
  if (status === 'active') return '有效';
  if (status === 'revoked') return '已退款';
  return '已过期';
}

/** Apple offerType 的中文说明；无优惠或未知类型返回 null */
export function offerTypeLabel(offerType: number | null): string | null {
  if (offerType === 1) return '首购优惠';
  if (offerType === 2) return '促销优惠';
  if (offerType === 3) return '兑换码';
  if (offerType === 4) return '赢回优惠';
  return null;
}
