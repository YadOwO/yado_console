/**
 * 管理入口状态的共享副本：侧栏的待处理角标读它，列表页和对话页在数据变化后刷新它。
 *
 * 美国的状态决定能不能进管理端；广州只在登录过广州后查它的待处理反馈单数，查不到不影响使用。
 * 订阅图标的角标是「图标不对」加「没找到」的个数，两台加起来；同样只在登录过广州后查广州的。
 */
import { countIconIssues } from '../modules/subscription-icons/api';
import { isAuthenticated } from './auth';
import { IS_LOCAL_AGENTD, isServerId, SERVERS, type ServerId } from './config';
import { fetchAdminStatus, type IAdminStatus } from './hub';

/**
 * 最近一次查到的状态。
 * - value：美国的管理入口状态；启动前为 null；
 * - cnPendingTicketCount：广州的待处理反馈单数；没登录广州、不是广州的管理员或查询失败时为 null。
 */
export const adminStatus = $state<{ value: IAdminStatus | null; cnPendingTicketCount: number | null }>({
  value: null,
  cnPendingTicketCount: null,
});

/** 每套服务器订阅图标要处理的个数；没登录、查不到时没有这一项 */
export const iconIssues = $state<Partial<Record<ServerId, number>>>({});

/** 订阅图标要处理的一共几个：「图标不对」加「没找到」，各套服务器加起来 */
export function iconIssueCount(): number {
  return Object.values(iconIssues).reduce((sum, count) => sum + count, 0);
}

/** 重新查各套服务器订阅图标要处理的个数；没登录的不查，失败的去掉，不抛错 */
async function refreshIconIssues(): Promise<void> {
  // 本机版只有 Agent，没有订阅图标页
  if (IS_LOCAL_AGENTD) {
    return;
  }
  await Promise.all(
    SERVERS.map(async ({ id }) => {
      try {
        if (await isAuthenticated(id)) {
          iconIssues[id] = await countIconIssues(id);
          return;
        }
      } catch {
        // 角标下次还会刷
      }
      delete iconIssues[id];
    }),
  );
}

/** 某套服务器的待处理反馈单数；美国还没查到、广州没登录或查不到时为 null */
export function pendingCountOf(server: ServerId): number | null {
  return server === 'us' ? (adminStatus.value?.pendingTicketCount ?? null) : adminStatus.cnPendingTicketCount;
}

/** 重新查询美国的状态并更新共享状态 */
export async function refreshAdminStatus(): Promise<IAdminStatus> {
  const status = await fetchAdminStatus();
  adminStatus.value = status;
  return status;
}

/** 重新查询广州的待处理反馈单数；没登录广州时不发请求，失败时清空，不抛错 */
async function refreshCnPendingCount(): Promise<void> {
  // 本机版只有 Agent，没有广州
  if (IS_LOCAL_AGENTD) {
    return;
  }
  try {
    // dev 没有广州，不能拿线上广州的数
    if (!isServerId('cn') || !(await isAuthenticated('cn'))) {
      adminStatus.cnPendingTicketCount = null;
      return;
    }
    const status = await fetchAdminStatus('cn');
    adminStatus.cnPendingTicketCount = status.isAdmin ? status.pendingTicketCount : null;
  } catch {
    adminStatus.cnPendingTicketCount = null;
  }
}

/** 刷新要另外查的角标（广州的待处理反馈、订阅图标），不含美国的状态；失败不抛错。以后新增要另外查的角标加在这里，启动时和定时刷新都会用到 */
export function refreshExtraBadges(): void {
  void refreshCnPendingCount();
  void refreshIconIssues();
}

/** 数据变了之后顺手刷新侧栏角标（两套服务器都刷）；失败不用管，角标下次还会刷 */
export function refreshBadges(): void {
  refreshAdminStatus().catch(() => undefined);
  refreshExtraBadges();
}
