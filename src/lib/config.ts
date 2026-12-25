/**
 * 管理端的全局配置。
 *
 * 这些值都会打进前端代码，不是秘密：Logto 的单页应用没有 App Secret，能否调用管理接口由各后端校验 token 决定。
 * 本地开发可以在 .env.local 里用 VITE_* 变量覆盖（见 .env.example）。
 */

/** 统一登录（Logto）地址 */
export const LOGTO_ENDPOINT: string = import.meta.env.VITE_LOGTO_ENDPOINT ?? 'https://accounts.yado1225.top';

/**
 * 是不是 mini 上的 dev 环境：dev 的 Logto 地址是 dev- 开头（dev-accounts.yado1225.top）。
 * dev 只有一套服务（mini 上的 dev-*），没有广州；广州的地址默认是线上的，dev 管理端绝不能连过去。
 */
export const IS_DEV_ENV: boolean = /^https?:\/\/dev-/.test(LOGTO_ENDPOINT);

/** Logto 后台「芽豆管理端」单页应用（yado_console）的 App ID */
export const LOGTO_APP_ID: string = import.meta.env.VITE_LOGTO_APP_ID ?? 'n2pvxn8lkz9mh2i51lxrg';

/** yado_hub 在 Logto 中的 API 资源标识，用于换取调用 yado_hub 的 access token */
export const HUB_RESOURCE = 'https://api.yado1225.top/hub';

/** yado_hub 地址 */
export const HUB_API: string = import.meta.env.VITE_HUB_API ?? 'https://hub-api.yado1225.top';

/** yado_ai（AI 服务，订阅图标库在这里）在 Logto 中的 API 资源标识；广州的 Logto 是从美国复制的，标识相同 */
export const AI_RESOURCE = 'https://api.yado1225.top/ai';

/** yado_ai 地址 */
export const AI_API: string = import.meta.env.VITE_AI_API ?? 'https://ai-api.yado1225.top';

/** 广州那套的统一登录（Logto）地址 */
export const CN_LOGTO_ENDPOINT: string = IS_DEV_ENV ? LOGTO_ENDPOINT : (import.meta.env.VITE_CN_LOGTO_ENDPOINT ?? 'https://cn-accounts.yado1225.top');

/** 广州那套的 yado_hub 地址 */
export const CN_HUB_API: string = IS_DEV_ENV ? HUB_API : (import.meta.env.VITE_CN_HUB_API ?? 'https://cn-hub-api.yado1225.top');

/** 广州那套的 yado_ai 地址；dev 里和 dev 自己的一样（下同），保证 dev 管理端连不到线上 */
export const CN_AI_API: string = IS_DEV_ENV ? AI_API : (import.meta.env.VITE_CN_AI_API ?? 'https://cn-ai-api.yado1225.top');

/** 美国那套的 Logto 管理后台地址；dev 的后台只绑在 mini 本机，不对外 */
export const LOGTO_ADMIN_URL: string | null = IS_DEV_ENV
  ? null
  : (import.meta.env.VITE_LOGTO_ADMIN_URL?.trim() || 'https://admin.yado1225.top/console');

/** 广州那套的 Logto 管理后台地址；dev 环境不提供 */
export const CN_LOGTO_ADMIN_URL: string | null = IS_DEV_ENV
  ? null
  : (import.meta.env.VITE_CN_LOGTO_ADMIN_URL?.trim() || 'https://cn-admin.yado1225.top/console');

/**
 * 线上的两套服务器：美国放中国大陆以外的账号，广州放中国大陆的账号，账号和数据互不相通，各有一套 Logto 和 yado_hub。
 *
 * 管理端以美国为主：登录、管理员校验和 Agent 都只看美国；意见反馈、会员、公告、订阅图标、AI 模型、AI 错题默认看广州、可以切到美国，广州要另外登录一次。
 * 页面上按这里的顺序排（切换按钮、公告发到哪、AI 暂停、侧栏的 Logto 入口），广州在前，默认打开的也是它，见 DEFAULT_SERVER。
 * 广州的 Logto 是从美国复制出来的，「芽豆管理端」应用的 App ID、回调地址和 API 资源标识都和美国相同。
 */
const ALL_SERVERS = [
  { id: 'cn', name: '广州', logtoEndpoint: CN_LOGTO_ENDPOINT, logtoAdminUrl: CN_LOGTO_ADMIN_URL },
  { id: 'us', name: '美国', logtoEndpoint: LOGTO_ENDPOINT, logtoAdminUrl: LOGTO_ADMIN_URL },
] as const;

/** 服务器代号：us 美国，cn 广州 */
export type ServerId = (typeof ALL_SERVERS)[number]['id'];

/** 一套服务器：代号、显示名、Logto 地址与管理后台地址 */
export interface IServer {
  id: ServerId;
  name: string;
  logtoEndpoint: string;
  /** Logto 管理后台地址；不对外（如 dev）时为 null */
  logtoAdminUrl: string | null;
}

/** 这个管理端能连的服务器：线上是美国、广州两套；dev 只有 dev 自己一套（代号沿用 us），界面上叫 dev，也不显示切换 */
export const SERVERS: readonly IServer[] = IS_DEV_ENV
  ? [{ id: 'us', name: 'dev', logtoEndpoint: LOGTO_ENDPOINT, logtoAdminUrl: null }]
  : ALL_SERVERS;

/** 是否有多套服务器可以切换；dev 只有一套，页面不显示「广州 / 美国」切换 */
export const HAS_SERVER_SWITCH: boolean = SERVERS.length > 1;

/** 判断是否为这个管理端能连的服务器代号；dev 里 cn 不算，地址栏带 ?server=cn 也会回到 dev */
export function isServerId(value: string | null): value is ServerId {
  return SERVERS.some((server) => server.id === value);
}

/** 能切换服务器的页面默认看哪套：广州；dev 只有一套，就是它自己 */
export const DEFAULT_SERVER: ServerId = isServerId('cn') ? 'cn' : 'us';

/** 地址栏 ?server= 里的服务器；没写或认不出时按默认那套 */
export function parseServer(value: string | null): ServerId {
  return isServerId(value) ? value : DEFAULT_SERVER;
}

/** 给不带查询参数的站内地址加上 ?server=；默认那套不写 */
export function withServer(path: string, server: ServerId): string {
  return server === DEFAULT_SERVER ? path : `${path}?server=${server}`;
}

/** 服务器的显示名 */
export function serverName(id: ServerId): string {
  return SERVERS.find((server) => server.id === id)?.name ?? id;
}

/**
 * 本机版：由 Mac 上的 agentd 在它自己的端口上提供（pnpm build:local 打进 dist-local，agentd 读这个目录），
 * 只有 Agent 页面，不登录，接口直接发给打开页面的 agentd，操作当场执行，不经过 hub。
 * 构建时定死；线上版里恒为 false，相关分支会被整段删掉。
 */
export const IS_LOCAL_AGENTD: boolean = import.meta.env.VITE_LOCAL_AGENTD === 'true';

/** 本地开发跳过登录：只在 pnpm dev 下生效，生产构建里恒为 false，相关分支会被整段删掉 */
export const IS_AUTH_DEV_BYPASS: boolean = import.meta.env.DEV && import.meta.env.VITE_AUTH_DEV_BYPASS === 'true';

/** 已接入的产品；代号与 yado_hub 的 PRODUCT_CODES 一致 */
export const PRODUCTS = [
  { code: 'yadoa', name: 'yadoA' },
  { code: 'yadoi', name: 'yadoI' },
] as const;

/** 产品代号 */
export type ProductCode = (typeof PRODUCTS)[number]['code'];

/** 判断是否为已接入的产品代号 */
export function isProductCode(value: string | null): value is ProductCode {
  return PRODUCTS.some((product) => product.code === value);
}

/** 产品代号对应的显示名；未知代号（如已下线的产品）原样显示 */
export function productName(code: string): string {
  return PRODUCTS.find((product) => product.code === code)?.name ?? code;
}
