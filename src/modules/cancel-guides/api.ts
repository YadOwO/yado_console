/**
 * 「怎么退订」的管理接口与类型，结构与 yado_ai 的 /v1/admin/yadoa/cancel-guides 保持一致。
 */
import { AIS } from '../../lib/ai';
import type { ServerId } from '../../lib/config';
import { request } from '../../lib/http';

/** App 的界面语言，按页面上的顺序 */
export const LANGUAGES = [
  { id: 'zh-Hans', name: '简体' },
  { id: 'zh-Hant', name: '繁體' },
  { id: 'en', name: 'English' },
] as const;

/** 扣费渠道，名字和 App 里显示的一样，按页面上的顺序 */
export const CHANNELS = [
  { id: 'alipay', name: '支付宝' },
  { id: 'wechat', name: '微信支付' },
  { id: 'appStore', name: 'App Store' },
  { id: 'googlePlay', name: 'Google Play' },
  { id: 'card', name: '官网信用卡' },
  { id: 'other', name: '其他' },
] as const;

/** 一个渠道最多几步，和 yado_ai 的限制一致 */
export const MAX_STEPS = 6;

/** 一句话最多多少字，和 yado_ai 的限制一致 */
export const MAX_TEXT_LENGTH = 400;

export type Language = (typeof LANGUAGES)[number]['id'];
export type Channel = (typeof CHANNELS)[number]['id'];

/** 一句话，每种语言一份 */
export type LocalizedText = Record<Language, string>;

/** 一个渠道的做法 */
export interface IGuide {
  steps: LocalizedText[];
  /** 步骤下面的一句提醒 */
  note: LocalizedText;
}

/** 全部渠道的做法 */
export type Guides = Record<Channel, IGuide>;

/** 一套服务器现在用的和上一版 */
export interface IGuidesState {
  guides: Guides;
  /** 发布的时刻；没发布过为 null */
  updatedAt: string | null;
  /** 上一版；没发布过为 null */
  previous: Guides | null;
}

/**
 * 查现在用的，或者发布一份后返回新的。
 *
 * @param guides 不传时只查
 */
export function requestGuides(server: ServerId, guides?: Guides): Promise<IGuidesState> {
  return request<IGuidesState>(
    AIS[server],
    '/v1/admin/yadoa/cancel-guides',
    guides === undefined ? {} : { method: 'PUT', body: { guides } },
  );
}

/** 两份内容是不是一样；字段顺序都由 yado_ai 定好，改的时候也不动顺序 */
export function isSame(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 一个渠道里的每一句，带上叫法 */
function sentences(guide: IGuide): { label: string; text: LocalizedText }[] {
  return [...guide.steps.map((text, index) => ({ label: `第 ${index + 1} 步`, text })), { label: '提醒', text: guide.note }];
}

/** 还空着没填的，例如「支付宝第 2 步的 English」；有一处就不能发布 */
export function findBlanks(guides: Guides): string[] {
  return CHANNELS.flatMap(({ id, name }) =>
    sentences(guides[id]).flatMap(({ label, text }) =>
      LANGUAGES.filter((language) => text[language.id].trim() === '').map((language) => `${name}${label}的 ${language.name}`),
    ),
  );
}

/** 改了一种语言、别的语言没跟着改的，例如「支付宝第 2 步的 繁體、English」；只提醒。步数变了的渠道对不上，不查 */
export function findUntranslated(before: Guides, after: Guides): string[] {
  return CHANNELS.flatMap(({ id, name }) => {
    const old = sentences(before[id]);
    const now = sentences(after[id]);
    if (old.length !== now.length) return [];
    return now.flatMap(({ label, text }, index) => {
      const same = LANGUAGES.filter((language) => text[language.id] === old[index]?.text[language.id]);
      return same.length === 0 || same.length === LANGUAGES.length
        ? []
        : [`${name}${label}的 ${same.map((language) => language.name).join('、')}`];
    });
  });
}
