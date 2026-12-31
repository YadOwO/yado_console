<script module lang="ts">
  /** 「App 内容」顶部的标签 */
  export type AppContentTab = 'subscriptionIcons' | 'skins' | 'screenshotRules' | 'cancelGuides' | 'accountInstitutions';
</script>

<script lang="ts">
  /**
   * 「App 内容」各标签页共用的外壳：App 从后端拿的内容都放在这里，一类一个标签。
   *
   * 订阅图标排第一：只有它有要处理的，点侧栏带角标的「App 内容」进来就能看到。
   * 新增一类：在这里加标签，在 router.svelte.ts 加路径，在 App.svelte 的 isAppContentPage 和页面分支里各加一处。
   */
  import type { Snippet } from 'svelte';

  import { iconIssueCount } from '../../lib/admin-status.svelte';
  import TabPage, { type IPageTab } from '../../lib/TabPage.svelte';

  let {
    active,
    sub,
    actions,
    children,
  }: {
    /** 当前所在的标签 */
    active: AppContentTab;
    /** 标题下面的一句说明 */
    sub: string;
    /** 右上角的控件：切换服务器、刷新等 */
    actions?: Snippet;
    children: Snippet;
  } = $props();

  const tabs = $derived<IPageTab[]>([
    { href: '/subscription-icons', label: '订阅图标', isActive: active === 'subscriptionIcons', count: iconIssueCount() },
    { href: '/skins', label: '皮肤', isActive: active === 'skins' },
    { href: '/screenshot-rules', label: '截图识别', isActive: active === 'screenshotRules' },
    { href: '/cancel-guides', label: '怎么退订', isActive: active === 'cancelGuides' },
    { href: '/account-institutions', label: '银行和钱包', isActive: active === 'accountInstitutions' },
  ]);
</script>

<TabPage title="App 内容" {tabs} {sub} isWrapping {actions} {children} />
