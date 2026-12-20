/**
 * yado_hub（芽豆公共服务）的连接信息与管理入口接口。
 *
 * 美国、广州各有一个 yado_hub，数据互不相通。各功能的管理接口写在 modules/<功能>/api.ts 里：
 * 意见反馈按所选服务器经 HUBS 发请求，Agent 只在美国，经 HUB 发请求。
 */
import { CN_HUB_API, HUB_API, HUB_RESOURCE, IS_LOCAL_AGENTD, type ServerId } from './config';
import { request, type IBackend } from './http';

/**
 * 两套服务器的 yado_hub；广州的 API 资源标识是从美国复制过去的，和美国相同。
 * 本机版的「美国」换成打开页面的 agentd：它提供和 hub 同名同结构的 Agent 接口。
 */
export const HUBS: Record<ServerId, IBackend> = {
  us: { server: 'us', baseUrl: IS_LOCAL_AGENTD ? location.origin : HUB_API, resource: HUB_RESOURCE },
  cn: { server: 'cn', baseUrl: CN_HUB_API, resource: HUB_RESOURCE },
};

/** 美国的 yado_hub：管理端的主后端，Agent 等只在美国的功能用它 */
export const HUB: IBackend = HUBS.us;

/** 管理入口状态 */
export interface IAdminStatus {
  /** 当前账号是否为管理员 */
  isAdmin: boolean;
  /** 全部产品的待处理反馈单数；非管理员为 null */
  pendingTicketCount: number | null;
  /** agent 待办数：交给你决定的问题与需要你看一下的运行；非管理员为 null */
  agentInboxCount: number | null;
  /** 产品探索还没处理的想法数；非管理员为 null，旧版 hub 没有这个字段 */
  agentIdeaCount?: number | null;
}

/**
 * 查询当前账号是否为管理员，以及待处理的反馈单数与 agent 待办数；非管理员也返回 200。
 *
 * @param server 哪套服务器，默认美国；agentd 只连美国，查广州时只用它的待处理反馈单数
 */
export function fetchAdminStatus(server: ServerId = 'us'): Promise<IAdminStatus> {
  return request<IAdminStatus>(HUBS[server], '/v1/admin/status');
}

/** 管理端查询到的单个 Logto 用户资料摘要 */
export interface IAdminUserProfile {
  id: string;
  username: string | null;
  name: string | null;
  primaryEmail: string | null;
  lastSignInAt: string | null;
  createdAt: string | null;
}

/** 批量查用户资料单次请求的上限，与 yado_hub 契约保持一致 */
const MAX_USER_LOOKUP_BATCH = 100;

/**
 * 按 Logto userId 批量查询用户资料（用户名、昵称、主邮箱、最近登录时间）。
 *
 * 自动去重并按每批 100 个分批请求；已注销或不存在的用户不会出现在返回的映射中。
 */
export async function lookupAdminUsers(
  server: ServerId,
  userIds: readonly string[],
): Promise<Record<string, IAdminUserProfile>> {
  const uniqueIds = [...new Set(userIds.filter((id) => id.trim() !== ''))];
  const merged: Record<string, IAdminUserProfile> = {};
  for (let offset = 0; offset < uniqueIds.length; offset += MAX_USER_LOOKUP_BATCH) {
    const batch = uniqueIds.slice(offset, offset + MAX_USER_LOOKUP_BATCH);
    const data = await request<{ users: Record<string, IAdminUserProfile> }>(HUBS[server], '/v1/admin/users/lookup', {
      method: 'POST',
      body: { userIds: batch },
    });
    Object.assign(merged, data.users);
  }
  return merged;
}
