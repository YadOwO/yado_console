<script lang="ts">
  /**
   * 反馈单列表：全部产品的反馈单，按状态与产品筛选，按最新消息倒序。
   *
   * 筛选条件放在地址栏（?server=&status=&product=），刷新或从对话页返回时保持不变。
   * 美国、广州两套服务器的反馈分开存放，顶上切换；广州要用广州的管理员账号另外登录一次。
   */
  import { onMount, untrack } from 'svelte';

  import { adminStatus, refreshBadges } from '../../lib/admin-status.svelte';
  import { isAuthenticated, signIn } from '../../lib/auth';
  import {
    isProductCode,
    PRODUCTS,
    productName,
    SERVERS,
    serverName,
    type ProductCode,
    type ServerId,
  } from '../../lib/config';
  import { formatFullTime, formatTime } from '../../lib/format';
  import { errorMessage, isUnauthorized } from '../../lib/http';
  import { current, navigate, queryParam } from '../../lib/router.svelte';
  import { listTickets, statusLabel, type ITicketListItem, type TicketStatus } from './api';
  import { conversationHref, feedbackNav, parseServer } from './nav';

  /** 状态筛选：多一个「全部」 */
  type StatusFilter = TicketStatus | 'all';

  /** 状态筛选项，默认看待处理 */
  const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
    { value: 'pending', label: '待处理' },
    { value: 'resolved', label: '已处理' },
    { value: 'all', label: '全部' },
  ];

  const server = $derived(parseServer(queryParam('server')));
  const status = $derived(parseStatus(queryParam('status')));
  const product = $derived(parseProduct(queryParam('product')));

  let tickets = $state<ITicketListItem[]>([]);
  let nextBefore = $state<number | null>(null);
  let isLoading = $state(true);
  let isLoadingMore = $state(false);
  let errorText = $state<string | null>(null);
  /** 选了广州但还没登录广州（或广州的登录已失效）：显示登录按钮，不显示列表 */
  let needsSignIn = $state(false);
  /** 每次从第一页加载时递增；筛选切换后丢弃旧请求的结果 */
  let loadVersion = 0;

  /** 地址栏里的状态，非法值按默认的「待处理」处理 */
  function parseStatus(value: string | null): StatusFilter {
    return value === 'resolved' || value === 'all' ? value : 'pending';
  }

  /** 地址栏里的产品，未接入的代号按「全部」处理 */
  function parseProduct(value: string | null): ProductCode | 'all' {
    return isProductCode(value) ? value : 'all';
  }

  /** 侧栏角标同一份数据里的待处理数；广州没登录或查不到时为 null */
  function pendingCountOf(id: ServerId): number | null {
    return id === 'us' ? (adminStatus.value?.pendingTicketCount ?? null) : adminStatus.cnPendingTicketCount;
  }

  /** 修改筛选条件，写回地址栏；服务器选美国时不写，和以前的地址一致 */
  function setFilter(nextServer: ServerId, nextStatus: StatusFilter, nextProduct: ProductCode | 'all'): void {
    const params = new URLSearchParams();
    if (nextServer !== 'us') {
      params.set('server', nextServer);
    }
    if (nextStatus !== 'pending') {
      params.set('status', nextStatus);
    }
    if (nextProduct !== 'all') {
      params.set('product', nextProduct);
    }
    const search = params.toString();
    navigate(search === '' ? '/feedback' : `/feedback?${search}`, { replace: true });
  }

  /** 当前的筛选条件，「全部」不传 */
  function currentFilter(): { status?: TicketStatus; product?: ProductCode } {
    return {
      status: status === 'all' ? undefined : status,
      product: product === 'all' ? undefined : product,
    };
  }

  /**
   * 从第一页重新加载。
   *
   * @param isSilent 为 true 时保留当前列表、不显示加载中，用于回到页面时的后台刷新
   */
  async function reload(isSilent = false): Promise<void> {
    const version = ++loadVersion;
    if (!isSilent) {
      isLoading = true;
      needsSignIn = false;
      tickets = [];
      nextBefore = null;
    }
    errorText = null;
    const target = server;
    try {
      if (target !== 'us' && !(await isAuthenticated(target))) {
        if (version === loadVersion) {
          needsSignIn = true;
          tickets = [];
          nextBefore = null;
        }
        return;
      }
      const page = await listTickets(target, currentFilter());
      if (version !== loadVersion) {
        return;
      }
      needsSignIn = false;
      tickets = page.tickets;
      nextBefore = page.nextBefore;
    } catch (error) {
      if (version === loadVersion) {
        // 美国的登录失效由侧栏和其他页面处理；广州的失效在这里提示重新登录广州
        needsSignIn = target !== 'us' && isUnauthorized(error);
        errorText = needsSignIn ? null : errorMessage(error);
      }
    } finally {
      if (version === loadVersion) {
        isLoading = false;
      }
    }
  }

  /** 加载下一页 */
  async function loadMore(): Promise<void> {
    if (nextBefore === null || isLoadingMore) {
      return;
    }
    const version = loadVersion;
    isLoadingMore = true;
    try {
      const page = await listTickets(server, { ...currentFilter(), before: nextBefore });
      if (version !== loadVersion) {
        return;
      }
      const known = new Set(tickets.map((ticket) => ticket.id));
      tickets = [...tickets, ...page.tickets.filter((ticket) => !known.has(ticket.id))];
      nextBefore = page.nextBefore;
    } catch (error) {
      errorText = errorMessage(error);
    } finally {
      isLoadingMore = false;
    }
  }

  // 筛选条件变化时从第一页重新加载
  $effect(() => {
    void server;
    void status;
    void product;
    untrack(() => void reload());
  });

  // 记下带筛选条件的列表地址，对话页返回时回到这里
  $effect(() => {
    feedbackNav.listHref = `/feedback${current.search}`;
  });

  onMount(() => {
    // 回到页面时在后台刷新，期间可能有新反馈
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') {
        void reload(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    refreshBadges();
    return () => document.removeEventListener('visibilitychange', onVisible);
  });
</script>

<section class="page">
  <header class="page-header wraps">
    <div class="page-title">
      <h1>意见反馈</h1>
      <p class="page-sub">用户从各产品发来的反馈；美国、广州两台服务器的反馈分开存放</p>
    </div>
    <div class="filters">
      <div class="segmented" role="group" aria-label="服务器">
        {#each SERVERS as option (option.id)}
          {@const count = pendingCountOf(option.id)}
          <button
            type="button"
            aria-pressed={server === option.id}
            onclick={() => setFilter(option.id, status, product)}
          >
            {option.name}{#if count !== null && count > 0}<span class="count">{count}</span>{/if}
          </button>
        {/each}
      </div>
      <div class="segmented" role="group" aria-label="状态">
        {#each STATUS_FILTERS as option (option.value)}
          <button
            type="button"
            aria-pressed={status === option.value}
            onclick={() => setFilter(server, option.value, product)}
          >
            {option.label}
          </button>
        {/each}
      </div>
      <select
        aria-label="产品"
        value={product}
        onchange={(event) => setFilter(server, status, parseProduct(event.currentTarget.value))}
      >
        <option value="all">全部产品</option>
        {#each PRODUCTS as option (option.code)}
          <option value={option.code}>{option.name}</option>
        {/each}
      </select>
      <button class="btn" type="button" onclick={() => void reload()} disabled={isLoading}>刷新</button>
    </div>
  </header>

  {#if errorText !== null}
    <p class="error-banner">{errorText}</p>
  {/if}

  {#if needsSignIn}
    <div class="empty sign-in">
      <p>{serverName(server)}服务器上的反馈要用{serverName(server)}的管理员账号再登录一次</p>
      <button class="btn btn-primary" type="button" onclick={() => void signIn(server)}>登录{serverName(server)}</button>
    </div>
  {:else if isLoading}
    <p class="empty">加载中…</p>
  {:else if tickets.length === 0 && errorText === null}
    <p class="empty">{status === 'pending' ? '没有待处理的反馈' : '没有反馈'}</p>
  {:else}
    <ul class="list">
      {#each tickets as ticket (ticket.id)}
        <li>
          <a class="ticket" href={conversationHref(server, ticket.conversationId)}>
            <div class="ticket-meta">
              <span class="tag">{productName(ticket.product)}</span>
              <span class="mono muted user" title="Logto 用户 ID">{ticket.userId}</span>
              <span class="status status-{ticket.status}">{statusLabel(ticket.status)}</span>
              <time class="muted time" datetime={ticket.lastMessageAt} title={formatFullTime(ticket.lastMessageAt)}>
                {formatTime(ticket.lastMessageAt)}
              </time>
            </div>
            <p class="preview">
              {#if ticket.lastMessage === null}
                <span class="muted">（没有消息）</span>
              {:else}
                {#if ticket.lastMessage.sender === 'admin'}<span class="muted">我们：</span>{/if}{ticket.lastMessage.content}
              {/if}
            </p>
          </a>
        </li>
      {/each}
    </ul>
    {#if nextBefore !== null}
      <div class="more">
        <button class="btn" type="button" onclick={() => void loadMore()} disabled={isLoadingMore}>
          {isLoadingMore ? '加载中…' : '加载更多'}
        </button>
      </div>
    {/if}
  {/if}
</section>

<style>
  .count {
    margin-left: 6px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }

  .sign-in {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .ticket {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 12px 16px;
  }

  .ticket:hover {
    background: var(--surface-hover);
  }

  .ticket-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .user {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .time {
    font-size: 12px;
    white-space: nowrap;
  }

  .preview {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow-wrap: anywhere;
  }
</style>
