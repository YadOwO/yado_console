<script module lang="ts">
  /** Agent 顶部的标签 */
  export type AgentTab = 'overview' | 'inbox' | 'ideas' | 'runs' | 'lessons';
</script>

<script lang="ts">
  /**
   * Agent 顶部标签各页面（总览 / 待办 / 想法 / 运行记录 / 经验）共用的外壳，以及底部的指令进度提示条。
   * 待办和想法是每天要处理的，标签上带没处理的条数。各流程自己的设置（实例）在流程页里，从总览的流程卡进。
   */
  import type { Snippet } from 'svelte';

  import { adminStatus } from '../../lib/admin-status.svelte';
  import TabPage, { type IPageTab } from '../../lib/TabPage.svelte';
  import CommandToast from './CommandToast.svelte';

  let {
    active,
    sub,
    isWrapping = false,
    actions,
    children,
  }: {
    /** 当前所在的标签 */
    active: AgentTab;
    /** 标题下面的一句说明 */
    sub: string;
    /** 右上角控件多时为 true，见 TabPage */
    isWrapping?: boolean;
    /** 右上角的控件：刷新、筛选等 */
    actions?: Snippet;
    children: Snippet;
  } = $props();

  const tabs = $derived<IPageTab[]>([
    { href: '/agents', label: '总览', isActive: active === 'overview' },
    { href: '/agents/inbox', label: '待办', isActive: active === 'inbox', count: adminStatus.value?.agentInboxCount },
    { href: '/agents/ideas', label: '想法', isActive: active === 'ideas', count: adminStatus.value?.agentIdeaCount },
    { href: '/agents/runs', label: '运行记录', isActive: active === 'runs' },
    { href: '/agents/lessons', label: '经验', isActive: active === 'lessons' },
  ]);
</script>

<TabPage title="Agent" {tabs} {sub} {isWrapping} {actions} {children} />
<CommandToast />
