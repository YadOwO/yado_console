/**
 * 意见反馈页面之间的导航记忆，以及地址栏里服务器参数的读写。
 *
 * 所选服务器放在地址栏（?server=cn，美国不写），列表页、对话页和登录回来后都从这里读，刷新也不丢。
 */
import { isServerId, type ServerId } from '../../lib/config';

/** 最近一次列表页的地址（带筛选条件）；对话页的「返回」回到这里，而不是丢掉筛选的 /feedback */
export const feedbackNav = { listHref: '/feedback' };

/** 地址栏 ?server= 里的服务器；缺省或认不出时按美国 */
export function parseServer(value: string | null): ServerId {
  return isServerId(value) ? value : 'us';
}

/**
 * 对话页的地址：/feedback/conversations/<对话 ID>，广州的再带上 ?server=cn。
 *
 * @param server 对话所在的服务器
 * @param conversationId 对话 ID
 */
export function conversationHref(server: ServerId, conversationId: string): string {
  const path = `/feedback/conversations/${conversationId}`;
  return server === 'us' ? path : `${path}?server=${server}`;
}

/** 对话页「返回」用的列表地址：记下的列表地址属于同一套服务器时用它，保留筛选条件，否则回到这套服务器的默认列表 */
export function listHrefFor(server: ServerId): string {
  const query = feedbackNav.listHref.split('?')[1] ?? '';
  if (parseServer(new URLSearchParams(query).get('server')) === server) {
    return feedbackNav.listHref;
  }
  return server === 'us' ? '/feedback' : `/feedback?server=${server}`;
}
