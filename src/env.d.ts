/// <reference types="svelte" />
/// <reference types="vite/client" />

/** 构建时注入的配置，均可选；不配置时使用 src/lib/config.ts 中的线上值 */
interface ImportMetaEnv {
  /** 统一登录（Logto）地址 */
  readonly VITE_LOGTO_ENDPOINT?: string;
  /** 美国那套的 Logto 管理后台地址（仅线上版使用，dev 后台不对外） */
  readonly VITE_LOGTO_ADMIN_URL?: string;
  /** Logto 后台「芽豆管理端」单页应用的 App ID */
  readonly VITE_LOGTO_APP_ID?: string;
  /** yado_hub 地址 */
  readonly VITE_HUB_API?: string;
  /** yado_ai 地址 */
  readonly VITE_AI_API?: string;
  /** 广州那套的统一登录（Logto）地址 */
  readonly VITE_CN_LOGTO_ENDPOINT?: string;
  /** 广州那套的 Logto 管理后台地址（仅线上版使用） */
  readonly VITE_CN_LOGTO_ADMIN_URL?: string;
  /** 广州那套的 yado_hub 地址 */
  readonly VITE_CN_HUB_API?: string;
  /** 广州那套的 yado_ai 地址 */
  readonly VITE_CN_AI_API?: string;
  /** 为 'true' 时跳过登录，仅 pnpm dev 下生效 */
  readonly VITE_AUTH_DEV_BYPASS?: string;
  /** 为 'true' 时打成本机版：由 agentd 提供，只有 Agent 页面、不登录（pnpm build:local） */
  readonly VITE_LOCAL_AGENTD?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
