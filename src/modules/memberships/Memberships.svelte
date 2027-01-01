<script lang="ts">
  /**
   * 会员订阅列表：查看美国、广州两套服务器的会员用户，重点分清「实付」与「免费兑换码/赠送」。
   *
   * 订阅数据来自 yado_ai（GET /v1/admin/memberships），用户身份（昵称、用户名、邮箱、最近登录）
   * 经同一台服务器的 yado_hub（POST /v1/admin/users/lookup）补充；若 hub 暂不可用，页面仍正常显示 userId。
   * 筛选条件和页码放在地址栏（?server=&status=&period=&billing=&env=&page=），刷新不丢；默认只看当前有效。
   */
  import { onDestroy, untrack } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import { isAuthenticated } from '../../lib/auth';
  import { COPY_FEEDBACK_MS, copyText } from '../../lib/clipboard';
  import { DEFAULT_SERVER, parseServer, productName, serverName, type ServerId } from '../../lib/config';
  import { formatFullTime, formatTime, formatYearDate, localTimeZoneLabel } from '../../lib/format';
  import { isUnauthorized } from '../../lib/http';
  import { lookupAdminUsers, type IAdminUserProfile } from '../../lib/hub';
  import { navigate, queryParam } from '../../lib/router.svelte';
  import ServerSwitch from '../../lib/ServerSwitch.svelte';
  import SignInPrompt from '../../lib/SignInPrompt.svelte';
  import {
    fetchMemberships,
    formatMoney,
    offerTypeLabel,
    periodLabel,
    statusLabel,
    type IMembershipItem,
    type IMembershipQuery,
    type IMembershipSummary,
  } from './api';

  /** 页面地址 */
  const PAGE_PATH = '/memberships';

  /** 每页条数 */
  const PAGE_SIZE = 50;

  type StatusFilter = IMembershipQuery['status'];
  type PeriodFilter = IMembershipQuery['period'];
  type BillingFilter = IMembershipQuery['billingKind'];
  type EnvironmentFilter = IMembershipQuery['environment'];

  interface IFilter {
    server: ServerId;
    status: StatusFilter;
    period: PeriodFilter;
    billingKind: BillingFilter;
    environment: EnvironmentFilter;
  }

  const STATUS_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
    { value: 'active', label: '有效' },
    { value: 'all', label: '全部' },
    { value: 'expired', label: '已过期' },
    { value: 'revoked', label: '已退款' },
  ];

  const PERIOD_OPTIONS: readonly { value: PeriodFilter; label: string }[] = [
    { value: 'all', label: '全部方案' },
    { value: 'year', label: '年付' },
    { value: 'month', label: '月付' },
  ];

  const BILLING_OPTIONS: readonly { value: BillingFilter; label: string }[] = [
    { value: 'all', label: '全部来源' },
    { value: 'paid', label: '实付' },
    { value: 'free', label: '兑换码 / 赠送' },
    { value: 'unknown', label: '未记录' },
  ];

  const ENV_OPTIONS: readonly { value: EnvironmentFilter; label: string }[] = [
    { value: 'all', label: '全部环境' },
    { value: 'Production', label: '正式' },
    { value: 'Sandbox', label: '沙盒' },
  ];

  const server = $derived(parseServer(queryParam('server')));
  const status = $derived(parseStatus(queryParam('status')));
  const period = $derived(parsePeriod(queryParam('period')));
  const billingKind = $derived(parseBilling(queryParam('billing')));
  const environment = $derived(parseEnv(queryParam('env')));
  const page = $derived(parsePage(queryParam('page')));

  const timeZoneLabel = localTimeZoneLabel();

  let summary = $state<IMembershipSummary | null>(null);
  let items = $state<IMembershipItem[]>([]);
  let total = $state(0);
  const pageCount = $derived(Math.max(1, Math.ceil(total / PAGE_SIZE)));
  let users = $state<Record<string, IAdminUserProfile>>({});
  /** 资料查询已实际返回的用户 ID；只有这些用户查不到资料时才标为「Logto 无资料或已注销」 */
  let lookedUpIds = $state<Record<string, true>>({});
  /** 查 Logto 资料失败时的轻提示，不影响展示会员列表 */
  let userLookupNotice = $state<string | null>(null);
  let isLoading = $state(true);
  let errorText = $state<string | null>(null);
  let needsSignIn = $state(false);
  /** 刚刚复制成功的文本键（用于按钮短暂显示「已复制」） */
  let copiedKey = $state<string | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let loadVersion = 0;
  /** 上次加载用的筛选条件；没变就只是翻页，统计和已查到的用户资料留着 */
  let loadedFilterKey: string | null = null;
  /** 筛选栏，翻页后滚回这里，从新一页的第一条看起 */
  let filterBar = $state<HTMLElement | null>(null);

  function parseStatus(value: string | null): StatusFilter {
    return value === 'all' || value === 'expired' || value === 'revoked' ? value : 'active';
  }

  function parsePeriod(value: string | null): PeriodFilter {
    return value === 'year' || value === 'month' ? value : 'all';
  }

  function parseBilling(value: string | null): BillingFilter {
    return value === 'paid' || value === 'free' || value === 'unknown' ? value : 'all';
  }

  function parseEnv(value: string | null): EnvironmentFilter {
    return value === 'Production' || value === 'Sandbox' ? value : 'all';
  }

  /** 页码从 1 开始，写错的按第 1 页 */
  function parsePage(value: string | null): number {
    return value !== null && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : 1;
  }

  function currentFilter(): IFilter {
    return { server, status, period, billingKind, environment };
  }

  /** 把筛选条件和页码写回地址栏，默认值省略；换筛选条件时不传页码，回到第 1 页 */
  function setFilter(next: IFilter, nextPage: number = 1): void {
    const params = new URLSearchParams();
    if (next.server !== DEFAULT_SERVER) params.set('server', next.server);
    if (next.status !== 'active') params.set('status', next.status);
    if (next.period !== 'all') params.set('period', next.period);
    if (next.billingKind !== 'all') params.set('billing', next.billingKind);
    if (next.environment !== 'all') params.set('env', next.environment);
    if (nextPage > 1) params.set('page', String(nextPage));
    const search = params.toString();
    navigate(search === '' ? PAGE_PATH : `${PAGE_PATH}?${search}`, { replace: true });
  }

  /** 按当前页的 userId 去同一台 yado_hub 补查 Logto 资料；失败只记提示，不阻断列表 */
  async function loadUserProfiles(target: ServerId, userIds: readonly string[], version: number): Promise<void> {
    if (userIds.length === 0) {
      userLookupNotice = null;
      return;
    }
    try {
      const fetched = await lookupAdminUsers(target, userIds);
      if (version !== loadVersion) {
        return;
      }
      users = { ...users, ...fetched };
      const nextLookedUp: Record<string, true> = { ...lookedUpIds };
      for (const id of userIds) {
        nextLookedUp[id] = true;
      }
      lookedUpIds = nextLookedUp;
      userLookupNotice = null;
    } catch {
      if (version !== loadVersion) {
        return;
      }
      userLookupNotice = `未能从${serverName(target)} yado_hub 拉取 Logto 用户资料，暂只显示用户 ID`;
    }
  }

  /** 翻到某一页，并滚回列表开头 */
  function goToPage(nextPage: number): void {
    setFilter(currentFilter(), nextPage);
    filterBar?.scrollIntoView({ block: 'start' });
  }

  /**
   * 加载当前页。
   *
   * @param isPageChange 只是翻页：统计、总数和已查到的用户资料留着，只换列表
   */
  async function load(isPageChange: boolean): Promise<void> {
    const version = ++loadVersion;
    isLoading = true;
    needsSignIn = false;
    errorText = null;
    userLookupNotice = null;
    items = [];
    if (!isPageChange) {
      lookedUpIds = {};
      users = {};
      summary = null;
      total = 0;
    }

    const target = server;
    const filter = currentFilter();
    const targetPage = page;
    try {
      if (target !== 'us' && !(await isAuthenticated(target))) {
        if (version === loadVersion) {
          needsSignIn = true;
        }
        return;
      }
      const data = await fetchMemberships(target, {
        status: filter.status,
        period: filter.period,
        billingKind: filter.billingKind,
        environment: filter.environment,
        limit: PAGE_SIZE,
        offset: (targetPage - 1) * PAGE_SIZE,
      });
      if (version !== loadVersion) {
        return;
      }
      summary = data.summary;
      total = data.total;
      if (targetPage > pageCount) {
        // 记录变少了，或地址栏里的页码太大：改看最后一页
        setFilter(filter, pageCount);
        return;
      }
      items = data.items;
      const missingIds = data.items.map((item) => item.userId).filter((id) => lookedUpIds[id] !== true);
      void loadUserProfiles(target, missingIds, version);
    } catch (error) {
      if (version === loadVersion) {
        needsSignIn = isUnauthorized(error);
        errorText = needsSignIn ? null : describeAiError(error, target);
      }
    } finally {
      if (version === loadVersion) {
        isLoading = false;
      }
    }
  }

  /** 复制 ID 并短暂高亮提示 */
  async function handleCopy(key: string, value: string): Promise<void> {
    if (!(await copyText(value))) {
      return;
    }
    copiedKey = key;
    if (copyTimer !== null) {
      clearTimeout(copyTimer);
    }
    copyTimer = setTimeout(() => {
      copiedKey = null;
    }, COPY_FEEDBACK_MS);
  }

  /** 列表左侧色条风格：实付有效绿，免费有效蓝，已退款红，已过期灰 */
  function rowTone(item: IMembershipItem): string {
    if (item.status === 'revoked') return 'tone-danger';
    if (item.status === 'expired') return 'tone-muted';
    if (item.billingKind === 'paid') return 'tone-resolved';
    if (item.billingKind === 'free') return 'tone-info';
    return 'tone-pending';
  }

  /** 状态角标样式 */
  function statusClass(itemStatus: IMembershipItem['status']): string {
    if (itemStatus === 'active') return 'status-resolved';
    if (itemStatus === 'revoked') return 'status-danger';
    return 'status-neutral';
  }

  /** 展示用户主名：优先昵称，其次用户名，再次主邮箱 */
  function profileTitle(profile: IAdminUserProfile): string | null {
    return profile.name ?? profile.username ?? profile.primaryEmail ?? null;
  }

  $effect(() => {
    void page;
    const filterKey = JSON.stringify(currentFilter());
    const isPageChange = filterKey === loadedFilterKey;
    loadedFilterKey = filterKey;
    untrack(() => void load(isPageChange));
  });

  onDestroy(() => {
    // 作废还没回来的请求，免得离开后又改地址栏、跳回会员页
    loadVersion += 1;
    if (copyTimer !== null) {
      clearTimeout(copyTimer);
    }
  });
</script>

<section class="page">
  <header class="page-header wraps">
    <div class="page-title">
      <h1>会员</h1>
      <p class="page-sub">
        查看美国、广州两套服务器的会员订阅，区分实付和兑换码赠送；日期按本地时区显示（{timeZoneLabel}）
      </p>
    </div>
    <div class="filters">
      <ServerSwitch {server} onSelect={(id) => setFilter({ ...currentFilter(), server: id })} />
      <button class="btn" type="button" onclick={() => void load(false)} disabled={isLoading}>刷新</button>
    </div>
  </header>

  {#if errorText !== null}
    <p class="error-banner">{errorText}</p>
  {/if}

  {#if needsSignIn}
    <SignInPrompt {server} />
  {:else}
    {#if summary !== null}
      <div class="stats-grid" aria-label="当前服务器正式有效会员统计">
        <div class="card stat-card">
          <span class="stat-label">有效会员（正式）</span>
          <strong class="stat-value">{summary.activeCount}</strong>
          <span class="stat-sub">
            年付 {summary.activeYearlyCount} · 月付 {summary.activeMonthlyCount}
            {#if summary.sandboxActiveCount > 0}
              · 沙盒 {summary.sandboxActiveCount}
            {/if}
          </span>
        </div>
        <div class="card stat-card">
          <span class="stat-label">实付有效人数</span>
          <strong class="stat-value">{summary.activePaidCount}</strong>
          <span class="stat-sub">年付 {summary.activePaidYearlyCount} · 月付 {summary.activePaidMonthlyCount}</span>
        </div>
        <div class="card stat-card">
          <span class="stat-label">当期实付收入</span>
          <strong class="stat-value">
            {#if summary.activePaidRevenue.length === 0}
              ¥0
            {:else}
              {summary.activePaidRevenue.map((entry) => formatMoney(entry.amount, entry.currency)).join(' · ')}
            {/if}
          </strong>
          <span class="stat-sub">仅统计当前有效正式订阅</span>
        </div>
        <div class="card stat-card">
          <span class="stat-label">兑换码 / 赠送</span>
          <strong class="stat-value">{summary.activeFreeCount}</strong>
          <span class="stat-sub">
            {#if summary.activeUnknownCount > 0}
              未记录 {summary.activeUnknownCount} · 已退款 {summary.revokedCount}
            {:else}
              已过期 {summary.expiredCount} · 已退款 {summary.revokedCount}
            {/if}
          </span>
        </div>
      </div>
    {/if}

    <div class="filters" bind:this={filterBar}>
      <div class="segmented" role="group" aria-label="订阅状态">
        {#each STATUS_OPTIONS as option (option.value)}
          <button
            type="button"
            aria-pressed={status === option.value}
            onclick={() => setFilter({ ...currentFilter(), status: option.value })}
          >
            {option.label}
          </button>
        {/each}
      </div>
      <div class="segmented" role="group" aria-label="方案周期">
        {#each PERIOD_OPTIONS as option (option.value)}
          <button
            type="button"
            aria-pressed={period === option.value}
            onclick={() => setFilter({ ...currentFilter(), period: option.value })}
          >
            {option.label}
          </button>
        {/each}
      </div>
      <div class="segmented" role="group" aria-label="付费来源">
        {#each BILLING_OPTIONS as option (option.value)}
          <button
            type="button"
            aria-pressed={billingKind === option.value}
            onclick={() => setFilter({ ...currentFilter(), billingKind: option.value })}
          >
            {option.label}
          </button>
        {/each}
      </div>
      <div class="segmented" role="group" aria-label="交易环境">
        {#each ENV_OPTIONS as option (option.value)}
          <button
            type="button"
            aria-pressed={environment === option.value}
            onclick={() => setFilter({ ...currentFilter(), environment: option.value })}
          >
            {option.label}
          </button>
        {/each}
      </div>
      {#if !isLoading && errorText === null}
        <span class="pill">共 {total} 条</span>
      {/if}
    </div>

    {#if userLookupNotice !== null}
      <p class="muted lookup-note">{userLookupNotice}</p>
    {/if}

    {#if isLoading}
      <p class="empty">加载中…</p>
    {:else if items.length > 0}
      <ul class="list">
        {#each items as item (item.originalTransactionId)}
          {@const profile = users[item.userId]}
          {@const primaryName = profile === undefined ? null : profileTitle(profile)}
          {@const offerLabel = offerTypeLabel(item.offerType)}
          <li class="member-row bar {rowTone(item)}">
            <div class="member-main">
              <div class="inline-row">
                {#if primaryName !== null}
                  <strong class="member-name">{primaryName}</strong>
                  {#if profile?.username && profile.username !== primaryName}
                    <span class="muted">@{profile.username}</span>
                  {/if}
                  {#if profile?.primaryEmail && profile.primaryEmail !== primaryName}
                    <span class="muted member-email">{profile.primaryEmail}</span>
                  {/if}
                {/if}
                <button
                  type="button"
                  class="copy-chip mono"
                  title="点击复制 Logto 用户 ID：{item.userId}"
                  onclick={() => void handleCopy(`u:${item.originalTransactionId}`, item.userId)}
                >
                  {copiedKey === `u:${item.originalTransactionId}` ? '已复制 ID' : item.userId}
                </button>
                {#if lookedUpIds[item.userId] === true && profile === undefined}
                  <span class="muted small-meta">（Logto 无资料或已注销）</span>
                {/if}
              </div>

              <div class="inline-row">
                <span class="tag">{productName(item.product)}</span>
                <span class="tag">{periodLabel(item.period)}</span>
                <span class="status {statusClass(item.status)}">{statusLabel(item.status)}</span>
                {#if item.environment === 'Sandbox'}
                  <span class="status status-pending">沙盒</span>
                {:else}
                  <span class="tag">正式</span>
                {/if}
                {#if item.storefront !== null}
                  <span class="tag" title="App Store 商店地区">{item.storefront}</span>
                {/if}
              </div>

              <div class="member-dates muted">
                <span title="当期开始：{formatFullTime(item.periodStartedAt)} → 到期：{formatFullTime(item.expiresAt)}">
                  {formatYearDate(item.periodStartedAt)} → {formatYearDate(item.expiresAt)}
                </span>
                {#if item.revokedAt !== null}
                  <span class="revoked-text" title={formatFullTime(item.revokedAt)}>
                    · 退款于 {formatYearDate(item.revokedAt)}
                  </span>
                {/if}
                {#if profile?.lastSignInAt}
                  <span title="最近登录：{formatFullTime(profile.lastSignInAt)}">
                    · 最近登录 {formatTime(profile.lastSignInAt)}
                  </span>
                {/if}
                <span>· 已发 {item.grantCount} 次月度点数</span>
                <button
                  type="button"
                  class="copy-inline mono"
                  title="点击复制最新交易 ID：{item.latestTransactionId}"
                  onclick={() => void handleCopy(`t:${item.originalTransactionId}`, item.latestTransactionId)}
                >
                  {copiedKey === `t:${item.originalTransactionId}` ? '已复制交易号' : `#${item.latestTransactionId}`}
                </button>
              </div>
            </div>

            <div class="member-billing">
              {#if item.billingKind === 'paid'}
                <strong class="price-paid">{formatMoney(item.priceAmount, item.currency)}</strong>
                <span class="billing-meta">
                  实付{#if item.offerIdentifier} · {item.offerIdentifier}{:else if offerLabel} · {offerLabel}{/if}
                </span>
              {:else if item.billingKind === 'free'}
                <span class="price-free">{item.offerIdentifier ?? offerLabel ?? '免费赠送'}</span>
                <span class="billing-meta">
                  {offerLabel ?? '赠送'} · {formatMoney(item.priceAmount ?? '0', item.currency)}
                </span>
              {:else}
                <span class="price-unknown">未记录</span>
                <span class="billing-meta">历史交易无价格</span>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {:else if errorText === null}
      <p class="empty">当前筛选条件下没有会员记录</p>
    {/if}

    {#if total > PAGE_SIZE}
      <nav class="more pager" aria-label="翻页">
        <button class="btn" type="button" onclick={() => goToPage(page - 1)} disabled={isLoading || page <= 1}>
          上一页
        </button>
        <span class="pill">第 {page} / {pageCount} 页</span>
        <button class="btn" type="button" onclick={() => goToPage(page + 1)} disabled={isLoading || page >= pageCount}>
          下一页
        </button>
      </nav>
    {/if}
  {/if}
</section>

<style>
  .stats-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
  }

  .stat-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 12px 14px;
  }

  .stat-label {
    color: var(--muted);
    font-size: 12px;
  }

  .stat-value {
    font-size: 20px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    overflow-wrap: anywhere;
  }

  .stat-sub {
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .lookup-note {
    font-size: 12px;
  }

  .pager {
    align-items: center;
    gap: 12px;
  }

  .member-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 16px 12px 18px;
  }

  .member-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .member-name {
    font-size: 14px;
    overflow-wrap: anywhere;
  }

  .member-email {
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .copy-chip {
    max-width: 100%;
    padding: 1px 6px;
    border: 0;
    border-radius: 5px;
    background: var(--chip-bg);
    color: var(--muted);
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .copy-chip:hover,
  .copy-inline:hover {
    color: var(--fg);
  }

  .small-meta {
    font-size: 12px;
  }

  .member-dates {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .revoked-text {
    color: var(--danger);
  }

  .copy-inline {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--muted);
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  .member-billing {
    display: flex;
    flex-shrink: 0;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    min-width: 108px;
    text-align: right;
  }

  .price-paid {
    color: var(--resolved);
    font-size: 17px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .price-free {
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--info-bg);
    color: var(--info);
    font-size: 12px;
    font-weight: 500;
  }

  .price-unknown {
    color: var(--muted);
    font-size: 13px;
    font-weight: 500;
  }

  .billing-meta {
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  @media (max-width: 720px) {
    .stats-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .member-row {
      flex-direction: column;
      gap: 8px;
    }

    .member-billing {
      align-items: flex-start;
      min-width: 0;
      text-align: left;
    }
  }
</style>
