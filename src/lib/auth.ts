/**
 * 登录：以单页应用接入芽豆统一登录（Logto）。
 *
 * 美国、广州两套服务器各有一个 Logto，各登录各的：美国是管理端的主登录，进管理端就要登；
 * 广州只在意见反馈切到广州时才需要，另外登录一次。
 * token 由 Logto SDK 存在 localStorage，过期前自动用 refresh token 续期。
 * 这里只负责「是谁」，「是不是管理员」由各后端的管理接口判断。
 */
import LogtoClient, {
  BaseClient,
  BrowserStorage,
  generateCodeChallenge,
  generateCodeVerifier,
  generateState,
} from '@logto/browser';

import {
  AI_RESOURCE,
  HUB_RESOURCE,
  IS_AUTH_DEV_BYPASS,
  isServerId,
  LOGTO_APP_ID,
  LOGTO_ENDPOINT,
  SERVERS,
  type ServerId,
} from './config';

/** 登录回调路径；与 Logto 后台登记的 Redirect URI 一致，两套服务器共用 */
export const CALLBACK_PATH = '/callback';

/** 登录前所在页面的存储键，登录回来后跳回去 */
const RETURN_PATH_KEY = 'yado.console.returnPath';

/** 正在登录哪套服务器的存储键：两套共用一个回调地址，回来时靠它认出该交给哪个客户端 */
const SIGN_IN_SERVER_KEY = 'yado.console.signInServer';

/**
 * 先退了广州、回到首页后还要接着退美国时写下的标记。
 *
 * 放在本地存储里，中途关掉页面或跳转失败，下次打开管理端也会接着退美国。
 */
const PENDING_SIGN_OUT_KEY = 'yado.console.pendingSignOut';

/**
 * 一套服务器的 Logto 配置；以后接入其他后端时，把它的 API 资源加进 resources。
 *
 * 资源要在登录时就申请，登录之后才加进来的资源取不到 token（按登录失效处理），要退出再登录一次。
 */
function logtoConfig(id: ServerId): { endpoint: string; appId: string; resources: string[] } {
  // dev 没有广州：找不到时用本环境自己的 Logto，绝不连到线上
  const endpoint = SERVERS.find((item) => item.id === id)?.logtoEndpoint ?? LOGTO_ENDPOINT;
  return { endpoint, appId: LOGTO_APP_ID, resources: [HUB_RESOURCE, AI_RESOURCE] };
}

/**
 * 两套服务器的 Logto 客户端。
 *
 * SDK 按 App ID 在 localStorage 里存 token，两套的 App ID 相同，直接建两个客户端会互相覆盖。
 * 美国沿用 SDK 默认的存储名（已登录的不用重登），广州换一个带 :cn 的存储名。
 */
const clients: Record<ServerId, BaseClient> = {
  us: new LogtoClient(logtoConfig('us')),
  cn: new BaseClient(logtoConfig('cn'), {
    navigate: (url) => window.location.assign(url),
    storage: new BrowserStorage(`${LOGTO_APP_ID}:cn`),
    generateCodeChallenge,
    generateCodeVerifier,
    generateState,
  }),
};

/** 读会话存储或本地存储；无痕模式等场景存储不可用时返回 null */
function readStorage(area: 'session' | 'local', key: string): string | null {
  try {
    const storage = area === 'local' ? localStorage : sessionStorage;
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/** 写会话存储或本地存储；value 为 null 时删除。存储不可用时忽略 */
function writeStorage(area: 'session' | 'local', key: string, value: string | null): void {
  try {
    const storage = area === 'local' ? localStorage : sessionStorage;
    if (value === null) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, value);
    }
  } catch {
    // 存储不可用时，登录后回首页、退出时只退当前这套即可
  }
}

/**
 * 是否已登录。
 *
 * @param server 哪套服务器，默认美国
 */
export async function isAuthenticated(server: ServerId = 'us'): Promise<boolean> {
  if (IS_AUTH_DEV_BYPASS) {
    return true;
  }
  return clients[server].isAuthenticated();
}

/**
 * 跳转到统一登录页，记下当前页面以便登录后返回。
 *
 * @param server 登录哪套服务器，默认美国
 */
export async function signIn(server: ServerId = 'us'): Promise<void> {
  const path = location.pathname + location.search;
  writeStorage('session', RETURN_PATH_KEY, path === CALLBACK_PATH ? '/' : path);
  writeStorage('session', SIGN_IN_SERVER_KEY, server);
  await clients[server].signIn(location.origin + CALLBACK_PATH);
}

/**
 * 处理登录回调，换取 token。
 *
 * @returns 登录前所在的站内路径
 */
export async function handleSignInCallback(): Promise<string> {
  const stored = readStorage('session', SIGN_IN_SERVER_KEY);
  const server: ServerId = isServerId(stored) ? stored : 'us';
  writeStorage('session', SIGN_IN_SERVER_KEY, null);
  await clients[server].handleSignInCallback(location.href);
  const path = readStorage('session', RETURN_PATH_KEY) ?? '/';
  writeStorage('session', RETURN_PATH_KEY, null);
  // 只接受站内路径，避免被构造成跳去外站
  return path.startsWith('/') && !path.startsWith('//') ? path : '/';
}

/**
 * 退出登录：两套都退，清掉本地 token 并结束 Logto 会话，回到首页。
 *
 * 结束会话要整页跳到 Logto，一次只能退一套：登过广州时先退广州，回到首页后由 continuePendingSignOut 接着退美国；
 * 「还要退美国」的标记放在本地存储，中途关掉页面或跳转失败，下次启动也会补退。
 */
export async function signOut(): Promise<void> {
  if (IS_AUTH_DEV_BYPASS) {
    location.assign('/');
    return;
  }
  if (await clients.cn.isAuthenticated()) {
    writeStorage('local', PENDING_SIGN_OUT_KEY, 'us');
    await clients.cn.signOut(location.origin + '/');
    return;
  }
  await clients.us.signOut(location.origin + '/');
}

/**
 * 退完广州回到首页时接着退美国；启动时先调用它。
 *
 * @returns 是否已经跳去退美国（是的话页面马上会离开，不用再往下启动）
 */
export async function continuePendingSignOut(): Promise<boolean> {
  if (IS_AUTH_DEV_BYPASS || readStorage('local', PENDING_SIGN_OUT_KEY) !== 'us') {
    return false;
  }
  writeStorage('local', PENDING_SIGN_OUT_KEY, null);
  await clients.us.signOut(location.origin + '/');
  return true;
}

/**
 * 取调用某个后端用的 access token；SDK 有缓存，快过期时才续期。
 *
 * @param server 后端在哪套服务器
 * @param resource 后端在 Logto 中的 API 资源标识
 */
export async function getAccessToken(server: ServerId, resource: string): Promise<string> {
  if (IS_AUTH_DEV_BYPASS) {
    return 'dev';
  }
  return clients[server].getAccessToken(resource);
}

/** 当前账号（美国那套）的显示名：用户名，其次昵称，最后是 Logto 用户 ID */
export async function getDisplayName(): Promise<string> {
  if (IS_AUTH_DEV_BYPASS) {
    return 'dev-user';
  }
  const claims = await clients.us.getIdTokenClaims();
  return claims.username ?? claims.name ?? claims.sub;
}
