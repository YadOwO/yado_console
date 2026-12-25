<script lang="ts">
  /**
   * 管理端根组件：确认登录与管理员身份，再按路径显示页面。
   *
   * 侧栏按功能分组，每个功能覆盖全部产品，页面内再按产品筛选；以后加功能只需加一个导航项和对应页面。
   * 登录和管理员校验只看美国；意见反馈、会员、公告、订阅图标、AI 模型、AI 错题页默认看广州、可以切到美国，侧栏的待处理数是两套加起来的。
   * 本机版（由 agentd 提供）不登录，侧栏只有 Agent，也没有账号栏。
   */
  import { onMount, untrack } from 'svelte';

  import {
    adminStatus,
    iconIssues,
    pendingCountOf,
    refreshAdminStatus,
    refreshBadges,
    refreshCnPendingCount,
    refreshIconIssues,
  } from './lib/admin-status.svelte';
  import {
    continuePendingSignOut,
    getDisplayName,
    handleSignInCallback,
    isAuthenticated,
    signIn,
    signOut,
  } from './lib/auth';
  import { IS_AUTH_DEV_BYPASS, IS_LOCAL_AGENTD, LOGTO_APP_ID, SERVERS, type ServerId } from './lib/config';
  import { errorMessage, isUnauthorized } from './lib/http';
  import { pollWhileVisible } from './lib/poll';
  import { current, handleLinkClick, matchRoute, navigate, setScrollReader } from './lib/router.svelte';
  import AgentFlow from './modules/agents/Flow.svelte';
  import AgentIdeas from './modules/agents/Ideas.svelte';
  import AgentInbox from './modules/agents/Inbox.svelte';
  import AgentLessons from './modules/agents/Lessons.svelte';
  import AgentOverview from './modules/agents/Overview.svelte';
  import AgentRunDetail from './modules/agents/RunDetail.svelte';
  import AgentRunList from './modules/agents/RunList.svelte';
  import ImproveCases from './modules/ai-improve/ImproveCases.svelte';
  import TierSettings from './modules/ai-model/TierSettings.svelte';
  import AnnouncementDetail from './modules/announcements/Detail.svelte';
  import Announcements from './modules/announcements/List.svelte';
  import Conversation from './modules/feedback/Conversation.svelte';
  import TicketList from './modules/feedback/TicketList.svelte';
  import Memberships from './modules/memberships/Memberships.svelte';
  import IconLibrary from './modules/subscription-icons/IconLibrary.svelte';

  /** 启动阶段：确认登录与管理员身份后才进入 ready */
  type Phase =
    | { kind: 'loading' }
    | { kind: 'signedOut' }
    | { kind: 'forbidden' }
    | { kind: 'error'; message: string }
    | { kind: 'ready' };

  let phase = $state<Phase>({ kind: 'loading' });
  /** 当前账号的显示名 */
  let displayName = $state('');
  /** 页面滚动容器；新打开的页面回到顶部，按「返回」回来的恢复离开时的位置 */
  let main = $state<HTMLElement>();

  /** 页面名：本机版叫「本机 agentd」，和线上的管理端区分开 */
  const APP_TITLE = IS_LOCAL_AGENTD ? '本机 agentd' : '芽豆管理端';

  /** 侧栏底部的 Logto 管理后台直达入口（仅线上版显示；dev 的后台不对外，本机版无登录） */
  const LOGTO_ADMIN_LINKS: readonly { id: ServerId; name: string; url: string }[] = IS_LOCAL_AGENTD
    ? []
    : SERVERS.flatMap((server) =>
        server.logtoAdminUrl === null ? [] : [{ id: server.id, name: server.name, url: server.logtoAdminUrl }],
      );

  /** 侧栏角标多久自己刷新一次；在 Agent 页面时待办数还会跟着总览更新，这里只是兜底 */
  const STATUS_REFRESH_INTERVAL_MS = 60_000;

  const route = $derived(matchRoute(current.path));
  /** 美国和广州加起来的待处理反馈单数；没登录广州时只算美国 */
  const pendingCount = $derived((pendingCountOf('us') ?? 0) + (pendingCountOf('cn') ?? 0));
  const agentInboxCount = $derived(adminStatus.value?.agentInboxCount ?? 0);
  /** 订阅图标「图标不对」加「没找到」，美国和广州加起来 */
  const iconIssueCount = $derived(Object.values(iconIssues).reduce((sum, count) => sum + count, 0));
  const isAgentPage = $derived(route.name.startsWith('agent'));
  /** 账号头像上显示的首字 */
  const accountInitial = $derived(displayName.trim().slice(0, 1).toUpperCase());

  /** 处理登录回调，确认已登录且是管理员 */
  async function boot(): Promise<void> {
    phase = { kind: 'loading' };
    if (IS_LOCAL_AGENTD) {
      // 本机版不登录：能从 agentd 读到角标就进页面
      try {
        await refreshAdminStatus();
        phase = { kind: 'ready' };
      } catch (error) {
        phase = { kind: 'error', message: errorMessage(error) };
      }
      return;
    }
    if (!IS_AUTH_DEV_BYPASS && LOGTO_APP_ID === '') {
      phase = { kind: 'error', message: '未配置 Logto App ID（VITE_LOGTO_APP_ID）' };
      return;
    }
    try {
      // 退出时先退了广州，回到首页后接着退美国
      if (await continuePendingSignOut()) {
        return;
      }
      if (matchRoute(location.pathname).name === 'callback') {
        navigate(await handleSignInCallback(), { replace: true });
      }
      if (!(await isAuthenticated())) {
        phase = { kind: 'signedOut' };
        return;
      }
      const status = await refreshAdminStatus();
      void refreshCnPendingCount();
      void refreshIconIssues();
      displayName = await getDisplayName();
      phase = status.isAdmin ? { kind: 'ready' } : { kind: 'forbidden' };
    } catch (error) {
      if (matchRoute(location.pathname).name === 'callback') {
        // 回调失败（如刷新了回调页）时离开回调地址，避免重试时再次处理同一个授权码
        navigate('/', { replace: true });
      }
      phase = isUnauthorized(error) ? { kind: 'signedOut' } : { kind: 'error', message: errorMessage(error) };
    }
  }

  onMount(() => {
    document.title = APP_TITLE;
    void boot();
    setScrollReader(() => main?.scrollTop ?? 0);
    // 回到页面时刷新待处理数；页面一直开着时每分钟刷一次，有新反馈、新待办不用手动刷新才看得到
    return pollWhileVisible(() => {
      if (phase.kind === 'ready') {
        refreshBadges();
      }
    }, STATUS_REFRESH_INTERVAL_MS);
  });

  // 换页面时：新打开的回到顶部，按「返回」回来的恢复离开时的位置
  $effect(() => {
    void current.path;
    main?.scrollTo(0, untrack(() => current.scroll));
  });
</script>

<svelte:document onclick={handleLinkClick} />

{#if phase.kind === 'ready'}
  <div class="shell">
    <nav class="sidebar" aria-label="主导航">
      <a class="brand" href="/">
        <img src="/favicon.svg" alt="" width="22" height="22" />
        <span>{APP_TITLE}</span>
      </a>
      <div class="nav">
        {#if !IS_LOCAL_AGENTD}
          <a
            class="nav-item"
            href="/feedback"
            aria-current={route.name === 'tickets' || route.name === 'conversation' ? 'page' : undefined}
          >
            <span class="nav-label">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path d="M4.5 6.5A2.5 2.5 0 0 1 7 4h10a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 17 16h-6.5L5.5 20v-4H7a2.5 2.5 0 0 1-2.5-2.5z" stroke-linejoin="round" />
              </svg>
              <span>意见反馈</span>
            </span>
            {#if pendingCount > 0}
              <span class="badge" aria-label="{pendingCount} 条待处理">{pendingCount}</span>
            {/if}
          </a>
          <a class="nav-item" href="/memberships" aria-current={route.name === 'memberships' ? 'page' : undefined}>
            <span class="nav-label">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path d="M4.5 17.5h15L18.2 8.5l-3.7 3.2L12 6.5l-2.5 5.2-3.7-3.2z" stroke-linejoin="round" />
              </svg>
              <span>会员</span>
            </span>
          </a>
          <a
            class="nav-item"
            href="/announcements"
            aria-current={route.name === 'announcements' || route.name === 'announcement' ? 'page' : undefined}
          >
            <span class="nav-label">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path d="M4.5 10v4h3l8 4.5v-13l-8 4.5zM18.5 9.5a4 4 0 0 1 0 5" stroke-linejoin="round" stroke-linecap="round" />
              </svg>
              <span>公告</span>
            </span>
          </a>
          <a class="nav-item" href="/subscription-icons" aria-current={route.name === 'subscriptionIcons' ? 'page' : undefined}>
            <span class="nav-label">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <rect x="4.5" y="4.5" width="6.5" height="6.5" rx="1.8" />
                <rect x="13" y="4.5" width="6.5" height="6.5" rx="1.8" />
                <rect x="4.5" y="13" width="6.5" height="6.5" rx="1.8" />
                <rect x="13" y="13" width="6.5" height="6.5" rx="1.8" />
              </svg>
              <span>订阅图标</span>
            </span>
            {#if iconIssueCount > 0}
              <span class="badge" aria-label="{iconIssueCount} 个要处理">{iconIssueCount}</span>
            {/if}
          </a>
          <a class="nav-item" href="/ai-model" aria-current={route.name === 'aiModel' ? 'page' : undefined}>
            <span class="nav-label">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <rect x="7" y="7" width="10" height="10" rx="2" />
                <path d="M10 4v3M14 4v3M10 17v3M14 17v3M4 10h3M4 14h3M17 10h3M17 14h3" stroke-linecap="round" />
              </svg>
              <span>AI 模型</span>
            </span>
          </a>
          <a class="nav-item" href="/ai-improve" aria-current={route.name === 'aiImprove' ? 'page' : undefined}>
            <span class="nav-label">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path d="M6 4.5h12v15H6zM9.5 9.5l5 5M14.5 9.5l-5 5" stroke-linejoin="round" stroke-linecap="round" />
              </svg>
              <span>AI 错题</span>
            </span>
          </a>
        {/if}
        <a class="nav-item" href="/agents" aria-current={isAgentPage ? 'page' : undefined}>
          <span class="nav-label">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
              <rect x="4.5" y="8" width="15" height="11" rx="3" />
              <path d="M12 4v4M9 13h.01M15 13h.01M9.5 16h5" stroke-linecap="round" />
            </svg>
            <span>Agent</span>
          </span>
          {#if agentInboxCount > 0}
            <span class="badge" aria-label="{agentInboxCount} 条待办">{agentInboxCount}</span>
          {/if}
        </a>
        {#if LOGTO_ADMIN_LINKS.length > 0}
          <div class="ext-links" aria-label="Logto 管理后台">
            <span class="ext-label">Logto</span>
            <div class="ext-list">
              {#each LOGTO_ADMIN_LINKS as link (link.id)}
                <a class="ext-link" href={link.url} target="_blank" rel="noopener noreferrer" title="打开{link.name} Logto 后台">
                  <span>{link.name}</span>
                  <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                    <path d="M5.5 4.5h6v6M11.2 4.8L4.5 11.5" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </a>
              {/each}
            </div>
          </div>
        {/if}
      </div>
      {#if !IS_LOCAL_AGENTD}
        <div class="account">
          <span class="avatar" aria-hidden="true">{accountInitial}</span>
          <span class="account-name" title={displayName}>{displayName}</span>
          <button class="btn" type="button" onclick={() => void signOut()}>退出</button>
        </div>
      {/if}
    </nav>
    <main class="main" bind:this={main}>
      {#if route.name === 'tickets'}
        <TicketList />
      {:else if route.name === 'conversation'}
        {#key route.id}
          <Conversation id={route.id} />
        {/key}
      {:else if route.name === 'subscriptionIcons'}
        <IconLibrary />
      {:else if route.name === 'memberships'}
        <Memberships />
      {:else if route.name === 'announcements'}
        <Announcements />
      {:else if route.name === 'announcement'}
        {#key route.id}
          <AnnouncementDetail id={route.id} />
        {/key}
      {:else if route.name === 'aiModel'}
        <TierSettings />
      {:else if route.name === 'aiImprove'}
        <ImproveCases />
      {:else if route.name === 'agents'}
        <AgentOverview />
      {:else if route.name === 'agentInbox'}
        <AgentInbox />
      {:else if route.name === 'agentIdeas'}
        <AgentIdeas />
      {:else if route.name === 'agentRuns'}
        <AgentRunList />
      {:else if route.name === 'agentRun'}
        {#key `${route.machineId}/${route.runId}`}
          <AgentRunDetail machineId={route.machineId} runId={route.runId} />
        {/key}
      {:else if route.name === 'agentLessons'}
        <AgentLessons />
      {:else if route.name === 'agentFlow'}
        {#key route.flowType}
          <AgentFlow flowType={route.flowType} />
        {/key}
      {:else}
        {#if IS_LOCAL_AGENTD}
          <p class="empty">页面不存在，<a class="link" href="/agents">回到 Agent 总览</a></p>
        {:else}
          <p class="empty">页面不存在，<a class="link" href="/feedback">回到意见反馈</a></p>
        {/if}
      {/if}
    </main>
  </div>
{:else}
  <div class="gate">
    <img src="/favicon.svg" alt="" width="56" height="56" />
    <h1>{APP_TITLE}</h1>
    {#if phase.kind === 'loading'}
      <p class="muted">{IS_LOCAL_AGENTD ? '正在连接本机 agentd…' : '正在确认登录状态…'}</p>
    {:else if phase.kind === 'signedOut'}
      <p class="muted">使用管理员账号登录</p>
      <button class="btn btn-primary" type="button" onclick={() => void signIn()}>登录</button>
    {:else if phase.kind === 'forbidden'}
      <p class="muted">当前账号「{displayName}」不是管理员</p>
      <button class="btn" type="button" onclick={() => void signOut()}>换个账号</button>
    {:else}
      <p class="error-banner">{phase.message}</p>
      <div class="gate-actions">
        <button class="btn" type="button" onclick={() => void boot()}>重试</button>
        {#if !IS_LOCAL_AGENTD}
          <button class="btn" type="button" onclick={() => void signIn()}>重新登录</button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .shell {
    display: grid;
    grid-template-columns: 208px minmax(0, 1fr);
    height: 100%;
  }

  .sidebar {
    display: flex;
    flex-direction: column;
    gap: 22px;
    padding: 20px 14px;
    border-right: 1px solid var(--line);
    background: var(--surface);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
  }

  .nav-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    height: 36px;
    padding: 0 10px;
    border-radius: 9px;
    color: var(--muted);
    white-space: nowrap;
    transition: background-color 0.15s, color 0.15s;
  }

  .nav-label {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .nav-item svg {
    flex-shrink: 0;
    opacity: 0.75;
  }

  .nav-item:hover {
    background: var(--surface-sunken);
    color: var(--fg);
  }

  .nav-item[aria-current='page'] {
    background: var(--surface-sunken);
    box-shadow: inset 0 0 0 1px var(--line);
    color: var(--fg);
    font-weight: 500;
  }

  .nav-item[aria-current='page'] svg {
    opacity: 1;
  }

  .ext-links {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: auto;
    padding: 10px 8px 0;
    color: var(--muted);
    font-size: 12px;
  }

  .ext-label {
    flex-shrink: 0;
    font-weight: 500;
  }

  .ext-list {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .ext-link {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    height: 24px;
    padding: 0 7px;
    border-radius: 6px;
    color: var(--muted);
    white-space: nowrap;
    transition: background-color 0.15s, color 0.15s;
  }

  .ext-link:hover {
    background: var(--surface-sunken);
    color: var(--fg);
  }

  .ext-link:focus-visible {
    outline: 2px solid var(--field-focus);
    outline-offset: 1px;
  }

  .ext-link svg {
    flex-shrink: 0;
    opacity: 0.7;
  }

  .account {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 8px 0;
    border-top: 1px solid var(--line);
  }

  .avatar {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 24px;
    height: 24px;
    border: 1px solid var(--line);
    border-radius: 50%;
    background: var(--surface-sunken);
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
  }

  .account-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--muted);
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .account .btn {
    height: 28px;
    padding: 0 10px;
    font-size: 13px;
  }

  .main {
    min-height: 0;
    overflow-y: auto;
    scrollbar-color: var(--line-strong) transparent;
    scrollbar-width: thin;
  }

  .gate {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    height: 100%;
    padding: 24px 16px;
    text-align: center;
  }

  .gate h1 {
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.02em;
  }

  .gate-actions {
    display: flex;
    gap: 8px;
  }

  /* 手机：侧栏变成顶栏 */
  @media (max-width: 720px) {
    .shell {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }

    .sidebar {
      flex-direction: row;
      align-items: center;
      gap: 12px;
      padding: 8px 16px;
      border-right: 0;
      border-bottom: 1px solid var(--line);
    }

    .brand span,
    .account-name,
    .avatar {
      display: none;
    }

    .brand {
      padding: 0;
    }

    /* 导航项多了一行放不下：导航左右滑，退出按钮固定在右边 */
    .nav {
      flex-direction: row;
      gap: 2px;
      min-width: 0;
      overflow-x: auto;
      scrollbar-width: none;
    }

    .nav-item {
      height: 32px;
      padding: 0 8px;
      gap: 6px;
    }

    .nav-label {
      gap: 6px;
    }

    .ext-links {
      flex-shrink: 0;
      gap: 4px;
      margin-top: 0;
      margin-left: 4px;
      padding: 0 0 0 8px;
      border-left: 1px solid var(--line);
    }

    .account {
      padding: 0;
      border-top: 0;
    }
  }
</style>
