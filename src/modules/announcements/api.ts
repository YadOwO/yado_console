/**
 * 公告的管理接口与类型，结构与 yado_hub 的 /v1/admin/announcements 保持一致。
 */
import type { ProductCode, ServerId } from '../../lib/config';
import { HUBS } from '../../lib/hub';
import { request } from '../../lib/http';

/** 公告类型 */
export type AnnouncementType = 'feature' | 'notice' | 'greeting' | 'gift';

/** App 的界面语言 */
export type Language = 'zh-Hans' | 'zh-Hant' | 'en';

/** 外观 */
export type Appearance = 'light' | 'dark';

/** 一种语言的标题和正文 */
export interface IText {
  title: string;
  body: string | null;
}

/** 一种外观的视频和静态图 */
export interface IClip {
  videoUrl: string;
  imageUrl: string;
}

/** 一种语言的视频；没有深色时 App 用浅色 */
export interface IMedia {
  light: IClip;
  dark: IClip | null;
}

/** 主按钮去哪 */
export type Action = { kind: 'page'; page: string } | { kind: 'web'; url: string };

/** 礼物 */
export interface IGift {
  points: number;
  pointsValidDays: number;
  membershipDays: number;
  allowsNewAccounts: boolean;
}

/** 公告的内容 */
export interface IContent {
  texts: { 'zh-Hans': IText } & Partial<Record<Language, IText>>;
  media: Partial<Record<Language, IMedia>> | null;
  action: Action | null;
  gift: IGift | null;
}

/** 发布请求 */
export interface IPublishRequest extends IContent {
  id: string;
  product: ProductCode;
  type: AnnouncementType;
  minVersion: string | null;
  endsAt: string | null;
  recipients: string[] | null;
  /** 试发：只发给自己的账号看效果，固定一天后结束 */
  isTrial: boolean;
  /** 正式发布时是这台服务器上试发过的那条；内容和它不一样时后端会拒绝 */
  trialId: string | null;
}

/** 列表里的一条，带统计 */
export interface IAnnouncement extends IContent {
  id: string;
  seq: number;
  product: ProductCode;
  type: AnnouncementType;
  minVersion: string | null;
  audience: 'all' | 'users';
  recipientCount: number;
  createdAt: string;
  /** 是不是 agent 代发的；旧版 hub 没有这个字段 */
  isByAgent?: boolean;
  /** 是不是试发；旧版 hub 没有这个字段 */
  isTrial?: boolean;
  endsAt: string | null;
  stoppedAt: string | null;
  stats: {
    shown: number;
    primary: number;
    /** 点了「知道了」；旧版 hub 没有这个字段 */
    acknowledge?: number;
    /** 没点按钮、直接划掉；旧版 hub 没有这个字段 */
    swipe?: number;
    /** 老版本 App 关掉的，分不清点了「知道了」还是划掉 */
    dismiss: number;
    claimed: number;
    guestShown: number;
    guestPrimary: number;
    guestAcknowledge?: number;
    guestSwipe?: number;
    guestDismiss: number;
  };
}

/** 草稿的内容：允许没写完；不存点名发送的名单 */
export interface IDraftContent {
  product: ProductCode;
  type: AnnouncementType;
  /** 打算发到哪几台 */
  targets: ServerId[];
  texts: Partial<Record<Language, IText>>;
  /** 已经传好的视频和图片，每台服务器各有一份地址 */
  media: Partial<Record<ServerId, NonNullable<IContent['media']>>> | null;
  action: Action | null;
  gift: IGift | null;
  minVersion: string | null;
  endsAt: string | null;
  /** 这份内容在每台服务器上试发过的那条；改了内容就清掉 */
  trialIds: Partial<Record<ServerId, string>>;
}

/** 一份草稿；ID 就是发布后的公告 ID */
export interface IDraft extends IDraftContent {
  id: string;
  /** 是不是 agent 写的 */
  isByAgent: boolean;
  updatedAt: string;
}

/** 一个用户看这条公告的情况 */
export interface IReceipt {
  seq: number;
  userId: string;
  shownAt: string | null;
  action: 'primary' | 'acknowledge' | 'swipe' | 'dismiss' | null;
  actionAt: string | null;
  claimedAt: string | null;
  appVersion: string | null;
}

/** 看「谁看了」时的筛选：seen 看到了，unseen 名单里还没看到的 */
export type ReceiptFilter = 'seen' | 'unseen';

/** 核对名单的结果 */
export interface IResolvedUsers {
  found: { userId: string; label: string }[];
  missing: string[];
}

/** 类型的名字，也是弹层顶上的小字 */
export const TYPE_LABELS: Record<AnnouncementType, string> = { feature: '新功能', notice: '通知', greeting: '祝福', gift: '礼物' };

/** 语言的名字 */
export const LANGUAGES: readonly { id: Language; name: string }[] = [
  { id: 'zh-Hans', name: '简体' },
  { id: 'zh-Hant', name: '繁体' },
  { id: 'en', name: '英文' },
];

/** App 内能打开的页面，和 yadoA 的 AnnouncementPage 一致；新加的写明从哪个版本开始认识 */
export const APP_PAGES: readonly { id: string; name: string }[] = [
  { id: 'budget', name: '预算（1.8 起）' },
  { id: 'beanShelf', name: '豆架（1.8 起）' },
  { id: 'bills', name: '账单（1.8 起）' },
  { id: 'subscriptions', name: '订阅（1.8 起）' },
  { id: 'membership', name: '会员（1.8 起）' },
  { id: 'aiPoints', name: 'AI 点数（1.8 起）' },
  { id: 'checkIn', name: '签到（1.8 起）' },
  { id: 'smallLedgers', name: '多账本（1.10 起）' },
];

/** 接口路径 */
const PATH = '/v1/admin/announcements';

/** 一次核对多少个，和 yado_hub 的上限一致 */
const RESOLVE_BATCH = 100;

/** 默认试发给谁：自己手机上登录的账号，每台服务器都有这个用户名 */
export const DEFAULT_TRIAL_USER = 'yado';

/** 一次试发最多发给几个账号，和 yado_hub 的上限一致 */
export const MAX_TRIAL_RECIPIENTS = 5;

/** 一条公告最多点名发给多少人，和 yado_hub 的上限一致 */
export const MAX_RECIPIENTS = 1000;

/** 取一页公告，新的在前 */
export function fetchAnnouncements(
  server: ServerId,
  product: ProductCode,
  before?: number,
): Promise<{ items: IAnnouncement[]; nextBefore: number | null }> {
  return request(HUBS[server], PATH, { query: { product, before } });
}

/** 发布；同一 ID 重发返回原来那条 */
export function publishAnnouncement(server: ServerId, body: IPublishRequest): Promise<IAnnouncement> {
  return request(HUBS[server], PATH, { method: 'POST', body });
}

/** 草稿只存在美国 hub：进管理端一定登录了美国，不用管现在看的是哪台（dev 只有一台，代号也是 us） */
const DRAFT_HUB = HUBS.us;

/** 取全部草稿，最近改的在前 */
export async function fetchDrafts(product: ProductCode): Promise<IDraft[]> {
  return (await request<{ items: IDraft[] }>(DRAFT_HUB, `${PATH}/drafts`, { query: { product } })).items;
}

/** 存草稿：没有就新建，有就整份换掉 */
export function saveDraft(id: string, content: IDraftContent): Promise<IDraft> {
  return request(DRAFT_HUB, `${PATH}/drafts/${id}`, { method: 'POST', body: content });
}

/** 删草稿，可重复调用 */
export function deleteDraft(id: string): Promise<void> {
  return request(DRAFT_HUB, `${PATH}/drafts/${id}/delete`, { method: 'POST' });
}

/** 停用，不能恢复 */
export function stopAnnouncement(server: ServerId, id: string): Promise<IAnnouncement> {
  return request(HUBS[server], `${PATH}/${id}/stop`, { method: 'POST' });
}

/** 传一个视频或图片，返回公开地址 */
export async function uploadMedia(server: ServerId, product: ProductCode, file: File): Promise<string> {
  const { url } = await request<{ url: string }>(HUBS[server], `${PATH}/media`, { method: 'POST', query: { product }, file });
  return url;
}

/** 取一条公告和看过（或还没看到）的人 */
export function fetchReceipts(
  server: ServerId,
  id: string,
  filter: ReceiptFilter,
  before?: number,
): Promise<{ announcement: IAnnouncement; items: IReceipt[]; nextBefore: number | null }> {
  return request(HUBS[server], `${PATH}/${id}/receipts`, { query: { filter, before, limit: 50 } });
}

/** 把邮箱、用户名、用户 ID 换成用户，分批查 */
export async function resolveUsers(server: ServerId, entries: readonly string[]): Promise<IResolvedUsers> {
  const found = new Map<string, string>();
  const missing: string[] = [];
  for (let start = 0; start < entries.length; start += RESOLVE_BATCH) {
    const part = await request<IResolvedUsers>(HUBS[server], `${PATH}/resolve-users`, {
      method: 'POST',
      body: { entries: entries.slice(start, start + RESOLVE_BATCH) },
    });
    part.found.forEach((user) => found.set(user.userId, user.label));
    missing.push(...part.missing);
  }
  return { found: [...found].map(([userId, label]) => ({ userId, label })), missing };
}

/** 公告此刻的状态 */
export function stateOf(item: IAnnouncement): { label: string; tone: 'resolved' | 'neutral' } {
  if (item.stoppedAt !== null) {
    return { label: '已停用', tone: 'neutral' };
  }
  if (item.endsAt !== null && new Date(item.endsAt) <= new Date()) {
    return { label: '已结束', tone: 'neutral' };
  }
  return { label: '生效中', tone: 'resolved' };
}

/** 没点主按钮的人怎么关掉的，用在统计和名单里；dismiss 是老版本 App 报的，分不清 */
export const CLOSE_LABELS: Record<Exclude<NonNullable<IReceipt['action']>, 'primary'>, string> = {
  acknowledge: '点「知道了」',
  swipe: '划掉',
  dismiss: '用老版本关掉（分不清哪种）',
};

/** 各种关法各有多少，照这个顺序写；只有老版本的数时不写前两个 0，免得看成没人点「知道了」 */
export function closeCounts(acknowledge: number | undefined, swipe: number | undefined, dismiss: number): { label: string; count: number }[] {
  const known = [
    { label: CLOSE_LABELS.acknowledge, count: acknowledge ?? 0 },
    { label: CLOSE_LABELS.swipe, count: swipe ?? 0 },
  ];
  const unclear = { label: CLOSE_LABELS.dismiss, count: dismiss };
  if (dismiss === 0) {
    return known;
  }
  return known.some((item) => item.count > 0) ? [...known, unclear] : [unclear];
}

/** 主按钮的文字，和 App 里的一样；没有主按钮时为 null */
export function primaryLabel(hasGift: boolean, actionKind: Action['kind'] | null): string | null {
  if (hasGift) {
    return '领取';
  }
  return actionKind === null ? null : { page: '去看看', web: '查看详情' }[actionKind];
}

/** 礼物的一句话，如「60 点 + 7 天会员」 */
export function giftText(gift: IGift): string {
  return [gift.points > 0 ? `${gift.points} 点` : '', gift.membershipDays > 0 ? `${gift.membershipDays} 天会员` : '']
    .filter((part) => part !== '')
    .join(' + ');
}
