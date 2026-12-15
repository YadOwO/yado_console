/**
 * AI 模型的管理接口：yado_ai `/v1/admin/ai/model`，结构以 yado_ai 的 openapi.json 为准。
 *
 * 只有广州（中国大陆，阿里云百炼）能在这里换模型，换完几秒内生效，不用重启；
 * 美国用 OpenRouter，模型写在代码里，接口只读（isSwitchable 为 false，切换返回 409）。
 * 切换前 yado_ai 会先拿新模型试一次调用工具和看图，通过才保存，没通过返回 422，message 是给人看的原因。
 */
import { AIS } from '../../lib/ai';
import type { ServerId } from '../../lib/config';
import { request } from '../../lib/http';

/** 当前模型从哪来：console 管理端设置的，env 服务器 .env 里配的，default 代码里的默认值 */
export type ModelSource = 'console' | 'env' | 'default';

/** 当前在用的模型 */
export interface ICurrentModel {
  /** 百炼的模型 ID，如 qwen4-35b-a3b */
  modelId: string;
  source: ModelSource;
  /** 管理端最近一次设置的时刻；不是管理端设置的为 null */
  updatedAt: string | null;
  /** 最近一次设置的人（Logto 用户 ID）；不是管理端设置的为 null */
  updatedBy: string | null;
}

/** 模型设置 */
export interface IModelSetting {
  /** mainland 中国大陆（百炼），global 海外（OpenRouter） */
  region: 'mainland' | 'global';
  /** 能不能在管理端换；美国为 false */
  isSwitchable: boolean;
  current: ICurrentModel;
  /** 清掉管理端设置后用的模型：服务器 .env 的 AI_MAINLAND_MODEL，没配就是代码默认值 */
  fallbackModelId: string;
  /** 百炼自己托管的模型 ID，已排序；列不出来或不能换时为空 */
  available: string[];
}

/** 来源的显示名 */
export function sourceLabel(source: ModelSource): string {
  switch (source) {
    case 'console':
      return 'console 设置';
    case 'env':
      return '服务器配置';
    case 'default':
      return '代码默认';
  }
}

/** 模型 ID 的写法：小写字母、数字、点和横线，不能有 /（带 / 的是别家转售的） */
const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9.-]*$/;

/** 判断是不是合法的模型 ID 写法；只查格式，能不能用由 yado_ai 试过才知道 */
export function isValidModelId(value: string): boolean {
  return MODEL_ID_PATTERN.test(value);
}

/**
 * 查某套服务器当前的模型设置。
 *
 * @param server 哪套服务器
 */
export function fetchModelSetting(server: ServerId): Promise<IModelSetting> {
  return request<IModelSetting>(AIS[server], '/v1/admin/ai/model');
}

/**
 * 换模型：yado_ai 先试用（要几秒），通过才保存，返回保存后的设置。
 *
 * @param server 哪套服务器，只有广州能换
 * @param modelId 新模型 ID；null 表示清掉管理端设置，回到 fallbackModelId
 * @throws ApiError 试用没通过（422 MODEL_PROBE_FAILED）、这套不能换（409）等
 */
export function updateModel(server: ServerId, modelId: string | null): Promise<IModelSetting> {
  return request<IModelSetting>(AIS[server], '/v1/admin/ai/model', { method: 'PUT', body: { modelId } });
}
