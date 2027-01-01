/**
 * 「银行和钱包」的接口与类型，结构与 yado_ai 的 /v1/yadoa/account-institutions 保持一致（App 用的就是这个公开接口）。
 */
import { AIS } from '../../lib/ai';
import type { ServerId } from '../../lib/config';
import { request } from '../../lib/http';

/** 一家银行、钱包 */
export interface IInstitution {
  code: string;
  /** 是不是信用支付（花呗、月付这类）：和信用卡列在同一份里，App 分成两类；旧的后端不带 */
  isPayLater?: boolean;
  names: { 'zh-Hans': string; 'zh-Hant': string; en: string };
  /** logo 的文件名；没有图时为 null，App 显示通用图标 */
  logo: string | null;
}

/** 一个地区列出哪些，都是机构代码，按 App 里的顺序 */
export interface ILineup {
  wallets: string[];
  banks: string[];
  credits: string[];
}

/** App 拿到的整份名单 */
export interface IInstitutionList {
  institutions: IInstitution[];
  lineups: (ILineup & { region: string })[];
  /** 没有单独排的地区用这份 */
  defaultLineup: ILineup;
}

/** 各类，名字和 App 里新建账户时的一样，按页面上的顺序；lineup 是取名单里的哪一份 */
export const KINDS = [
  { id: 'wallets', name: '虚拟账户', lineup: 'wallets', isPayLater: false },
  { id: 'banks', name: '储蓄卡', lineup: 'banks', isPayLater: false },
  { id: 'credits', name: '信用卡', lineup: 'credits', isPayLater: false },
  { id: 'payLater', name: '信用支付', lineup: 'credits', isPayLater: true },
] as const;

/** 没有单独排的地区 */
export const OTHER_REGION = 'other';

const REGION_NAMES = new Intl.DisplayNames(['zh-Hans'], { type: 'region', style: 'short' });

/** 地区的显示名 */
export function regionName(region: string): string {
  if (region === OTHER_REGION) return '其他地区';
  return region === 'CN' ? '大陆' : (REGION_NAMES.of(region) ?? region);
}

/** 取一套服务器现在下发的名单 */
export function fetchInstitutions(server: ServerId): Promise<IInstitutionList> {
  return request<IInstitutionList>(AIS[server], '/v1/yadoa/account-institutions');
}

/** logo 的地址，不用登录就能看 */
export function logoSrc(server: ServerId, logo: string): string {
  return new URL(`/v1/yadoa/account-institutions/logos/${logo}`, AIS[server].baseUrl).href;
}
