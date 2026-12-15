/**
 * yado_ai（AI 服务）的连接信息。
 *
 * 美国、广州各有一个 yado_ai，数据互不相通（订阅图标库各学各的）。各功能的管理接口写在 modules/<功能>/api.ts 里，
 * 按所选服务器经 AIS 发请求。管理员名单在各 yado_ai 的 ADMIN_USER_IDS，与同一台的 yado_hub 是同一份。
 */
import { AI_API, AI_RESOURCE, CN_AI_API, serverName, type ServerId } from './config';
import { ApiError, errorMessage, type IBackend } from './http';

/** 两套服务器的 yado_ai */
export const AIS: Record<ServerId, IBackend> = {
  us: { server: 'us', baseUrl: AI_API, resource: AI_RESOURCE },
  cn: { server: 'cn', baseUrl: CN_AI_API, resource: AI_RESOURCE },
};

/**
 * yado_ai 管理接口出错时给人看的说明：不在管理员名单里时说清楚要改哪台的名单，其他错误用后端的提示。
 *
 * @param error 捕获到的错误
 * @param server 请求的是哪套服务器
 */
export function describeAiError(error: unknown, server: ServerId): string {
  if (error instanceof ApiError && error.code === 'FORBIDDEN') {
    return `这个账号不在${serverName(server)}的 yado_ai 管理员名单里（ADMIN_USER_IDS），要和 yado_hub 的名单填成一样`;
  }
  return errorMessage(error);
}
