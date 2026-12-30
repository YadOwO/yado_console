/**
 * 皮肤（节日装饰）的管理接口与类型，结构与 yado_hub 的 /v1/admin/skins 保持一致。
 */
import type { ProductCode, ServerId } from '../../lib/config';
import { HUBS } from '../../lib/hub';
import { request } from '../../lib/http';

/** 一套服务器现在的设置 */
export interface ISkinSetting {
  /** 皮肤代号；null 表示什么都不显示 */
  skin: string | null;
  /** 显示到哪一天（含），YYYY-MM-DD，按用户手机当地日期算；null 表示一直显示 */
  lastDay: string | null;
  /** 能选的皮肤代号 */
  options: string[];
  /** 最后改的时刻；从没设过为 null */
  updatedAt: string | null;
}

/** 一个皮肤在这一页上怎么写 */
interface ISkinInfo {
  name: string;
  detail: string;
  /** 一般收在哪一天（MM-DD），选中时先填上，可以改 */
  usualLastDay: string;
}

/** 皮肤的名字和说明；代号和 yado_hub 的 SKIN_IDS、yadoA 的 AppSkin 一致，加新皮肤时一起加 */
const SKINS: Readonly<Record<string, ISkinInfo>> = {
  christmas: { name: '圣诞', detail: '框顶落雪、插冬青，账户页挂彩灯，会员印和头像戴圣诞帽', usualLastDay: '01-15' },
  'new-year-2027': { name: '2027 新年', detail: '框线上站着「2027」，0 是一颗发芽的豆，会员印和头像戴派对帽', usualLastDay: '01-31' },
};

/** 皮肤的名字；这一页还不认识的写代号 */
export function skinName(skin: string | null): string {
  return skin === null ? '不显示' : (SKINS[skin]?.name ?? skin);
}

/** 皮肤长什么样 */
export function skinDetail(skin: string | null): string {
  return skin === null ? '什么装饰都没有，就是平时的样子' : (SKINS[skin]?.detail ?? '');
}

/** 今天的日期，YYYY-MM-DD，按浏览器当地时间 */
export function localToday(now: Date = new Date()): string {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

/** 选中一个皮肤时先填的最后一天：下一个「一般收在哪天」；不认识的不填 */
export function suggestedLastDay(skin: string | null, today: string = localToday()): string {
  const monthDay = skin === null ? undefined : SKINS[skin]?.usualLastDay;
  if (monthDay === undefined) {
    return '';
  }
  const year = Number(today.slice(0, 4));
  const thisYear = `${year}-${monthDay}`;
  return thisYear >= today ? thisYear : `${year + 1}-${monthDay}`;
}

/**
 * 查现在的设置，或者换皮肤后返回新的设置。
 *
 * @param change 不传时只查
 */
export function requestSkin(
  server: ServerId,
  product: ProductCode,
  change?: Pick<ISkinSetting, 'skin' | 'lastDay'>,
): Promise<ISkinSetting> {
  const path = `/v1/admin/skins/${product}`;
  return change === undefined
    ? request<ISkinSetting>(HUBS[server], path)
    : request<ISkinSetting>(HUBS[server], path, { method: 'POST', body: change });
}
