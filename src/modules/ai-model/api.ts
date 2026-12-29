/**
 * AI 模型的管理接口：yado_ai `/v1/admin/ai/tiers` 和 `/v1/admin/ai/pause`，结构以 yado_ai 的 openapi.json 为准。
 *
 * 各 App 的 AI 分几档（standard 普通、precise 精准、deepseek 会员专属、screenshot 截图记账专用，以后可能更多），每档用哪个模型、怎么调写成一段 JSON，美国、广州都能改。
 * 发布前要先拿这份 JSON 测试一次（文字记账、看图记账各调一次模型），通过后 10 分钟内可以发布这一份，JSON 改过要重新测；
 * 发布过的可以退回上一版，不用测试。截图记账档每张扣几点也能改，和 JSON 分开存，不用测试。
 *
 * 出事时可以暂停一台服务器的 AI：几秒内所有要调模型的请求都不调模型、不扣点，用户看到「AI 正在升级中，请稍后再试」。
 */
import { AIS } from '../../lib/ai';
import type { ServerId } from '../../lib/config';
import { request } from '../../lib/http';

/** 一档的配置从哪来：console 管理端发布的，default 代码里的默认值 */
export type TierSource = 'console' | 'default';

/** 一档的配置：一个 JSON 对象，能写哪些字段见 fieldsHelp */
export type TierConfig = Record<string, unknown>;

/** 一档每轮扣多少点，和模型配置分开存、分开改 */
export interface ITierPoints {
  /** 现在一轮扣的点数 */
  perTurn: number;
  /** 能在这里改时为能填的范围（含两端）；不能改的档位为 null */
  editRange: { min: number; max: number } | null;
  /** 最近一次在管理端改点数的时刻；从没改过（代码默认）为 null */
  updatedAt: string | null;
  /** 最近一次改点数的人（Logto 用户 ID）；从没改过为 null */
  updatedBy: string | null;
}

/** 一档 AI 的设置 */
export interface ITier {
  /** 档位代号：standard 普通、precise 精准、deepseek 会员专属、screenshot 截图记账专用；以后可能更多，原样显示 */
  tier: string;
  /** 现在在用的配置 */
  config: TierConfig;
  source: TierSource;
  /** 管理端发布的时刻；代码默认时为 null */
  updatedAt: string | null;
  /** 发布的人（Logto 用户 ID）；代码默认时为 null */
  updatedBy: string | null;
  /** 「退回上一版」会换回的配置；没有可退的为 null */
  previous: { config: TierConfig; source: TierSource } | null;
  /** 代码里这一档的默认配置 */
  defaultConfig: TierConfig;
  /** 能直接点选的模型和选了之后填的配置；没得选时为空，旧版后端没有 */
  choices?: { label: string; config: TierConfig }[];
  /** 每轮扣多少点；旧版后端没有 */
  points?: ITierPoints;
}

/** 测试图片能用的格式 */
export const PROBE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** 测试图片的格式 */
export type ProbeImageType = (typeof PROBE_IMAGE_TYPES)[number];

/** 测试图片最大多少字节：yado_ai 前面 nginx 限 5 MB，图片转成 base64 还要大三分之一 */
export const PROBE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;

/** 测试的话最多几个字 */
export const PROBE_TEXT_MAX = 500;

/** 测试用的图片 */
export interface IProbeImage {
  /** yado_ai 给的默认图也是这几种之一 */
  mediaType: ProbeImageType;
  /** base64，不带 data: 前缀 */
  data: string;
}

/** 测试用的内容 */
export interface IProbe {
  /** 文字测试：让模型按这句话记一笔，1～500 字 */
  text: string;
  /** 图片测试：和图片一起发的话，1～500 字 */
  imageText: string;
  image: IProbeImage;
}

/** 一台服务器上各档 AI 的设置 */
export interface ITierSettings {
  /** mainland 中国大陆（通义千问走阿里云百炼，DeepSeek 走官网），global 海外（OpenRouter） */
  region: 'mainland' | 'global';
  tiers: ITier[];
  /** 这台能写哪些字段、哪些是定死的，一行一句 */
  fieldsHelp: string[];
  /** 能用的模型 ID，只作参考；美国可能很长，也可能为空 */
  availableModels: string[];
  /** 测试内容的默认值 */
  probeDefaults: IProbe;
}

/** 测试里的一项：文字或图片 */
export interface IProbeResult {
  /** text 文字测试，vision 图片测试 */
  capability: 'text' | 'vision';
  modelId: string;
  isPassed: boolean;
  /** 模型调记账工具给的参数，JSON 字符串，如 {"amount":32,"note":"午饭"}；没调为 null */
  toolCallInput: string | null;
  /** 模型回的文字；没有为 null */
  reply: string | null;
  /** 模型的思考过程；未开启思考、供应商未返回或旧版后端时为空 */
  reasoning?: string | null;
  /** 没通过的原因；通过时为 null */
  error: string | null;
  durationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  /** 思考过程消耗的 token 数；未开启、供应商未返回或旧版后端时为空 */
  reasoningTokens?: number | null;
  /** 花了多少美元；一般只有美国（OpenRouter）有 */
  costUsd: number | null;
}

/** 一次测试的结果 */
export interface ITestResult {
  isPassed: boolean;
  /** 通过时，这份配置在这个时刻前可以发布（10 分钟）；没通过为 null */
  passedUntil: string | null;
  results: IProbeResult[];
}

/** 档位的显示名：认识的写中文，不认识的原样显示 */
export function tierLabel(tier: string): string {
  switch (tier) {
    case 'standard':
      return '普通';
    case 'precise':
      return '精准';
    case 'deepseek':
      return 'DeepSeek（会员专属）';
    case 'screenshot':
      return '截图记账（专用，用户选不到）';
    default:
      return tier;
  }
}

/** 档位代号放进地址 */
function tierPath(tier: string): string {
  return `/v1/admin/ai/tiers/${encodeURIComponent(tier)}`;
}

/**
 * 查某套服务器各档 AI 的设置。
 *
 * @param server 哪套服务器
 */
export function fetchTierSettings(server: ServerId): Promise<ITierSettings> {
  return request<ITierSettings>(AIS[server], '/v1/admin/ai/tiers');
}

/**
 * 测试一份配置：文字、图片各调一次模型，要几秒。通过后 10 分钟内可以发布这一份。
 *
 * @param server 哪套服务器
 * @param tier 档位代号
 * @param config 编辑框里解析出来的 JSON 对象
 * @param probe 测试用的内容
 * @throws ApiError JSON 不对（422 MODEL_CONFIG_INVALID）等
 */
export function testTier(server: ServerId, tier: string, config: object, probe: IProbe): Promise<ITestResult> {
  return request<ITestResult>(AIS[server], `${tierPath(tier)}/test`, {
    method: 'POST',
    body: { config, text: probe.text, imageText: probe.imageText, image: probe.image },
  });
}

/**
 * 发布一份测试通过的配置，返回发布后的全部设置。
 *
 * @param server 哪套服务器
 * @param tier 档位代号
 * @param config 要发布的 JSON 对象，要和测试的一模一样
 * @throws ApiError JSON 不对（422 MODEL_CONFIG_INVALID）、没测试或测试过期、测试后改过（409 MODEL_CONFIG_NOT_TESTED）等
 */
export function publishTier(server: ServerId, tier: string, config: object): Promise<ITierSettings> {
  return request<ITierSettings>(AIS[server], tierPath(tier), { method: 'PUT', body: { config } });
}

/**
 * 退回上一版（previous），不用测试，返回退回后的全部设置。
 *
 * @param server 哪套服务器
 * @param tier 档位代号
 * @throws ApiError 没有上一版（409 MODEL_CONFIG_NO_PREVIOUS）等
 */
export function revertTier(server: ServerId, tier: string): Promise<ITierSettings> {
  return request<ITierSettings>(AIS[server], `${tierPath(tier)}/revert`, { method: 'POST' });
}

/**
 * 改一档每轮扣的点数，马上生效，返回改后的全部设置。
 *
 * @param server 哪套服务器
 * @param tier 档位代号，要是 points.editRange 不为 null 的
 * @param points 改后的点数，在 editRange 范围内的整数
 */
export function updateTierPoints(server: ServerId, tier: string, points: number): Promise<ITierSettings> {
  return request<ITierSettings>(AIS[server], `${tierPath(tier)}/points`, { method: 'PUT', body: { points } });
}

/** 一台服务器 AI 暂停开关的状态 */
export interface IAiPause {
  /** mainland 中国大陆（广州），global 海外（美国） */
  region: ITierSettings['region'];
  /** 是否暂停 */
  isPaused: boolean;
  /** 最近一次暂停或恢复的时刻；从没切换过为 null */
  updatedAt: string | null;
  /** 最近一次暂停或恢复的人（Logto 用户 ID）；从没切换过为 null */
  updatedBy: string | null;
}

/**
 * 查某套服务器的 AI 是否暂停；传了 isPaused 时改成暂停或恢复（几秒内生效，和现在一样时 yado_ai 什么都不做）。返回之后的状态。
 *
 * @param server 哪套服务器
 * @param isPaused 不传只查；true 暂停，false 恢复
 */
export function requestAiPause(server: ServerId, isPaused?: boolean): Promise<IAiPause> {
  return request<IAiPause>(AIS[server], '/v1/admin/ai/pause', isPaused === undefined ? {} : { method: 'PUT', body: { isPaused } });
}
