/**
 * yado_ai（AI 服务）的连接信息。
 *
 * 美国、广州各有一个 yado_ai，数据互不相通（订阅图标库各学各的）。各功能的管理接口写在 modules/<功能>/api.ts 里，
 * 按所选服务器经 AIS 发请求。管理员名单在各 yado_ai 的 ADMIN_USER_IDS，与同一台的 yado_hub 是同一份。
 */
import { AI_API, AI_RESOURCE, CN_AI_API, type ServerId } from './config';
import type { IBackend } from './http';

/** 两套服务器的 yado_ai */
export const AIS: Record<ServerId, IBackend> = {
  us: { server: 'us', baseUrl: AI_API, resource: AI_RESOURCE },
  cn: { server: 'cn', baseUrl: CN_AI_API, resource: AI_RESOURCE },
};
