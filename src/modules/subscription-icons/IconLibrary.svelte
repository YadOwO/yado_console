<script lang="ts">
  /**
   * 订阅图标库：芽豆账本按订阅名找到的服务图标，分「图标不对」「最近新增」「已确认」三组看。
   *
   * 图标不对是用户在 App 里点过「图标不对」的（含报错人数到了、已停用的），或派了 agent 去找还没处理完的，最近出事的在前。
   * 最近新增是服务端自动学到、还没人看过的（按名字搜 App Store、模型认出或取自官网），最近学到的在前；
   * 看过图标和叫法都对就点「确认」，之后这些叫法不会再因用户报错停用。确认过的服务又学到新叫法时会回到最近新增。
   * 每个服务都能「改图标」（见 FixPanel.svelte）：换成库里已有的、上传图片、让 Air 上的 agent 去找，或停用、认定没错。
   * agent 找到的候选显示在那一行，点「用这个」才生效；有任务在排队或在找时每 15 秒自动刷新一次。
   *
   * 筛选条件放在地址栏（?server=&group=&category=&q=），刷新也不丢。美国、广州的图标库各学各的，顶上切换；
   * 广州要用广州的管理员账号另外登录一次。接入这一页之前登录的，要重新登录一次才能取到 yado_ai 的 token。
   */
  import { onMount, untrack } from 'svelte';

  import { isAuthenticated, signIn } from '../../lib/auth';
  import { isServerId, SERVERS, serverName, type ServerId } from '../../lib/config';
  import { formatFullTime, formatTime } from '../../lib/format';
  import { ApiError, errorMessage, isUnauthorized } from '../../lib/http';
  import { navigate, queryParam } from '../../lib/router.svelte';
  import {
    applyCandidate,
    CATEGORY_FILTERS,
    categoryLabel,
    confirmIcon,
    iconSrc,
    isCategoryFilter,
    listIcons,
    originHref,
    sourceLabel,
    type IconCategoryFilter,
    type IconGroup,
    type IIconService,
    type IIconTask,
  } from './api';
  import FixPanel from './FixPanel.svelte';

  /** 页面地址 */
  const PAGE_PATH = '/subscription-icons';

  /** 地址栏里的筛选条件 */
  interface IFilter {
    server: ServerId;
    group: IconGroup;
    category: IconCategoryFilter | 'all';
    keyword: string;
  }

  const server = $derived(parseServer(queryParam('server')));
  const group = $derived(parseGroup(queryParam('group')));
  const category = $derived(parseCategory(queryParam('category')));
  const keyword = $derived(queryParam('q')?.trim() ?? '');

  let items = $state<IIconService[]>([]);
  let total = $state(0);
  /** 「最近新增」一共几个；还没查到时为 null */
  let pendingCount = $state<number | null>(null);
  /** 「图标不对」一共几个；还没查到时为 null */
  let reportedCount = $state<number | null>(null);
  let isLoading = $state(true);
  let isLoadingMore = $state(false);
  let errorText = $state<string | null>(null);
  /** 没登录这套服务器，或登录时还没申请 yado_ai 的权限：显示登录按钮，不显示列表 */
  let needsSignIn = $state(false);
  /** 搜索框里正在输入的关键字；按回车才生效 */
  let keywordDraft = $state('');
  /** 正在确认的服务 ID */
  let confirmingIds = $state<string[]>([]);
  /** 展开了「改图标」面板的服务 ID */
  let openFixId = $state<string | null>(null);
  /** 正在用 agent 候选的任务 ID */
  let applyingTaskId = $state<string | null>(null);
  /** 改完后的一句提示 */
  let noticeText = $state<string | null>(null);
  /** 图标加载失败的服务 ID：换成灰块，不显示破图 */
  let brokenIconIds = $state<string[]>([]);
  /** 每次从第一页加载时递增；筛选切换后丢弃旧请求的结果 */
  let loadVersion = 0;

  /** 地址栏里的分组，缺省或认不出时按「最近新增」 */
  function parseGroup(value: string | null): IconGroup {
    return value === 'reported' || value === 'confirmed' ? value : 'pending';
  }

  /** 地址栏里的服务器，缺省或认不出时按美国 */
  function parseServer(value: string | null): ServerId {
    return isServerId(value) ? value : 'us';
  }

  /** 地址栏里的分类，认不出时按「全部」 */
  function parseCategory(value: string | null): IconCategoryFilter | 'all' {
    return isCategoryFilter(value) ? value : 'all';
  }

  /** 修改筛选条件，写回地址栏；默认值不写 */
  function setFilter(next: IFilter): void {
    const params = new URLSearchParams();
    if (next.server !== 'us') {
      params.set('server', next.server);
    }
    if (next.group !== 'pending') {
      params.set('group', next.group);
    }
    if (next.category !== 'all') {
      params.set('category', next.category);
    }
    if (next.keyword !== '') {
      params.set('q', next.keyword);
    }
    const search = params.toString();
    navigate(search === '' ? PAGE_PATH : `${PAGE_PATH}?${search}`, { replace: true });
  }

  /** 当前的筛选条件 */
  function currentFilter(): IFilter {
    return { server, group, category, keyword };
  }

  /** 接口出错时给人看的说明 */
  function describeError(error: unknown, target: ServerId): string {
    if (error instanceof ApiError && error.code === 'FORBIDDEN') {
      return `这个账号不在${serverName(target)}的 yado_ai 管理员名单里（ADMIN_USER_IDS），要和 yado_hub 的名单填成一样`;
    }
    return errorMessage(error);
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
      items = [];
      total = 0;
    }
    errorText = null;
    const target = server;
    try {
      if (target !== 'us' && !(await isAuthenticated(target))) {
        if (version === loadVersion) {
          needsSignIn = true;
          items = [];
        }
        return;
      }
      const page = await listIcons(target, {
        group,
        category: category === 'all' ? undefined : category,
        q: keyword === '' ? undefined : keyword,
      });
      if (version !== loadVersion) {
        return;
      }
      needsSignIn = false;
      items = page.items;
      total = page.total;
      pendingCount = page.pendingCount;
      reportedCount = page.reportedCount;
    } catch (error) {
      if (version === loadVersion) {
        // 取不到 yado_ai 的 token（没登录广州，或登录时还没有这个后端）都要重新登录这套服务器
        needsSignIn = isUnauthorized(error);
        errorText = needsSignIn ? null : describeError(error, target);
      }
    } finally {
      if (version === loadVersion) {
        isLoading = false;
      }
    }
  }

  /** 加载下一页 */
  async function loadMore(): Promise<void> {
    if (items.length >= total || isLoadingMore) {
      return;
    }
    const version = loadVersion;
    isLoadingMore = true;
    try {
      const page = await listIcons(server, {
        group,
        category: category === 'all' ? undefined : category,
        q: keyword === '' ? undefined : keyword,
        offset: items.length,
      });
      if (version !== loadVersion) {
        return;
      }
      const known = new Set(items.map((item) => item.id));
      items = [...items, ...page.items.filter((item) => !known.has(item.id))];
      total = page.total;
      pendingCount = page.pendingCount;
      reportedCount = page.reportedCount;
    } catch (error) {
      errorText = describeError(error, server);
    } finally {
      isLoadingMore = false;
    }
  }

  /** 确认一个服务：只确认这里看到的、等确认的叫法 */
  async function confirm(item: IIconService): Promise<void> {
    const keys = item.aliases.filter((alias) => alias.isPending).map((alias) => alias.key);
    if (keys.length === 0 || confirmingIds.includes(item.id)) {
      return;
    }
    const target = server;
    confirmingIds = [...confirmingIds, item.id];
    errorText = null;
    try {
      await confirmIcon(target, item.id, keys);
      if (target === server) {
        // 确认完就离开「最近新增」；期间又学到新叫法的，下次刷新会回来
        items = items.filter((other) => other.id !== item.id);
        total = Math.max(0, total - 1);
        pendingCount = pendingCount === null ? null : Math.max(0, pendingCount - 1);
      }
    } catch (error) {
      errorText = describeError(error, target);
    } finally {
      confirmingIds = confirmingIds.filter((id) => id !== item.id);
    }
  }

  /** 改图标面板里改完了：收起、提示、刷新 */
  function fixed(message: string): void {
    openFixId = null;
    noticeText = message;
    void reload(true);
  }

  /** 用 agent 找到的某个候选 */
  async function useCandidate(item: IIconService, task: IIconTask, index: number): Promise<void> {
    if (applyingTaskId !== null) {
      return;
    }
    const target = server;
    applyingTaskId = task.id;
    errorText = null;
    try {
      await applyCandidate(target, task.id, index);
      if (target === server) {
        fixed(`「${item.name}」已换成「${task.candidates[index]?.name ?? ''}」的图标`);
      }
    } catch (error) {
      errorText = describeError(error, target);
    } finally {
      applyingTaskId = null;
    }
  }

  /** 任务状态的说明 */
  function taskText(task: IIconTask): string {
    switch (task.status) {
      case 'queued':
        return '已交给 agent，等 Air 来领';
      case 'running':
        return 'agent 正在找…';
      case 'done':
        return `agent 找到 ${task.candidates.length} 个，挑一个：`;
      case 'failed':
        return `agent 没找到：${task.error ?? '原因不明'}`;
    }
  }

  /** 这一行右上角显示的时刻 */
  function shownTime(item: IIconService): string {
    return item.latestIssueAt ?? item.latestPendingAt ?? item.createdAt;
  }

  /** 叫法后面的状态：几人报过、已停用 */
  function aliasNote(alias: IIconService['aliases'][number]): string {
    const parts: string[] = [];
    if (alias.reportCount > 0) {
      parts.push(`${alias.reportCount} 人报错`);
    }
    if (alias.disabledAt !== null) {
      parts.push('已停用');
    }
    return parts.join(' · ');
  }

  /** 图标加载失败（图片地址失效）时记下，换成灰块 */
  function markBrokenIcon(id: string): void {
    if (!brokenIconIds.includes(id)) {
      brokenIconIds = [...brokenIconIds, id];
    }
  }

  // 筛选条件变化时从第一页重新加载
  $effect(() => {
    void server;
    void group;
    void category;
    void keyword;
    untrack(() => void reload());
  });

  // 有任务在排队或在找时，每 15 秒在后台刷新一次，等 agent 交回结果
  const hasActiveTask = $derived(items.some((item) => item.task?.status === 'queued' || item.task?.status === 'running'));
  $effect(() => {
    if (!hasActiveTask) {
      return;
    }
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void reload(true);
      }
    }, 15_000);
    return () => clearInterval(timer);
  });

  // 切换服务器、分组时收起面板、清掉提示
  $effect(() => {
    void server;
    void group;
    openFixId = null;
    noticeText = null;
  });

  // 地址栏里的关键字变了（切换、后退）时，搜索框跟着变
  $effect(() => {
    keywordDraft = keyword;
  });

  onMount(() => {
    // 回到页面时在后台刷新，期间可能学到了新图标
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') {
        void reload(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  });
</script>

<section class="page">
  <header class="page-header wraps">
    <div class="page-title">
      <h1>订阅图标</h1>
      <p class="page-sub">芽豆账本按订阅名找到的服务图标；美国、广州两台的图标库各学各的</p>
    </div>
    <div class="filters">
      <div class="segmented" role="group" aria-label="服务器">
        {#each SERVERS as option (option.id)}
          <button
            type="button"
            aria-pressed={server === option.id}
            onclick={() => setFilter({ ...currentFilter(), server: option.id })}
          >
            {option.name}
          </button>
        {/each}
      </div>
      <button class="btn" type="button" onclick={() => void reload()} disabled={isLoading}>刷新</button>
    </div>
  </header>

  <div class="filters">
    <div class="segmented" role="group" aria-label="分组">
      <button
        type="button"
        aria-pressed={group === 'reported'}
        onclick={() => setFilter({ ...currentFilter(), group: 'reported' })}
      >
        图标不对{#if reportedCount !== null && reportedCount > 0}<span class="count alert">{reportedCount}</span>{/if}
      </button>
      <button
        type="button"
        aria-pressed={group === 'pending'}
        onclick={() => setFilter({ ...currentFilter(), group: 'pending' })}
      >
        最近新增{#if pendingCount !== null && pendingCount > 0}<span class="count">{pendingCount}</span>{/if}
      </button>
      <button
        type="button"
        aria-pressed={group === 'confirmed'}
        onclick={() => setFilter({ ...currentFilter(), group: 'confirmed' })}
      >
        已确认
      </button>
    </div>
    <select
      aria-label="分类"
      value={category}
      onchange={(event) => setFilter({ ...currentFilter(), category: parseCategory(event.currentTarget.value) })}
    >
      <option value="all">全部分类</option>
      {#each CATEGORY_FILTERS as option (option.value)}
        <option value={option.value}>{option.label}</option>
      {/each}
    </select>
    <form
      class="search"
      role="search"
      onsubmit={(event) => {
        event.preventDefault();
        setFilter({ ...currentFilter(), keyword: keywordDraft.trim() });
      }}
    >
      <input type="search" aria-label="搜索服务名、官网或叫法" placeholder="服务名、官网或叫法，回车搜索" bind:value={keywordDraft} />
    </form>
  </div>

  {#if errorText !== null}
    <p class="error-banner">{errorText}</p>
  {/if}
  {#if noticeText !== null}
    <p class="notice">{noticeText}</p>
  {/if}

  {#if needsSignIn}
    <div class="empty sign-in">
      <p>
        {#if server === 'us'}
          图标库在 AI 服务上，要重新登录一次才能看
        {:else}
          {serverName(server)}的图标库要用{serverName(server)}的管理员账号再登录一次
        {/if}
      </p>
      <button class="btn btn-primary" type="button" onclick={() => void signIn(server)}>登录{serverName(server)}</button>
    </div>
  {:else if isLoading}
    <p class="empty">加载中…</p>
  {:else if items.length === 0 && errorText === null}
    <p class="empty">
      {#if keyword !== '' || category !== 'all'}
        没有符合条件的服务
      {:else if group === 'reported'}
        没有人报图标不对，也没有在找的
      {:else if group === 'pending'}
        没有等确认的新图标
      {:else}
        还没有确认过的服务
      {/if}
    </p>
  {:else}
    <p class="muted total">共 {total} 个服务</p>
    <ul class="list">
      {#each items as item (item.id)}
        {@const label = categoryLabel(item.category)}
        {@const shownAt = shownTime(item)}
        <li class="row">
          <img
            class="icon"
            class:broken={brokenIconIds.includes(item.id)}
            src={iconSrc(server, item.iconUrl)}
            alt=""
            width="44"
            height="44"
            loading="lazy"
            referrerpolicy="no-referrer"
            onerror={() => markBrokenIcon(item.id)}
          />
          <div class="body">
            <div class="inline-row">
              <span class="name">{item.name}</span>
              {#if label !== null}<span class="tag">{label}</span>{/if}
            </div>
            <p class="origin muted">
              <a class="link" href={originHref(item)} target="_blank" rel="noreferrer">
                {item.appStoreId !== null ? `App Store（${item.storefront.toUpperCase()}）` : item.website}
              </a>
              · {sourceLabel(item.source)}
            </p>
            <div class="aliases" aria-label="叫法">
              {#each item.aliases as alias (alias.key)}
                {@const note = aliasNote(alias)}
                <span
                  class="alias"
                  class:new={alias.isPending}
                  class:reported={alias.reportCount > 0}
                  class:disabled={alias.disabledAt !== null}
                  title="{alias.isPending ? '等确认 · ' : ''}{sourceLabel(alias.source)} · {formatFullTime(alias.createdAt)}"
                >
                  {alias.key}{#if note !== ''}<span class="alias-note"> · {note}</span>{/if}
                </span>
              {/each}
            </div>
            {#if item.task !== null}
              {@const task = item.task}
              <div class="task">
                <p class="task-status" class:failed={task.status === 'failed'}>{taskText(task)}</p>
                {#if task.status === 'done'}
                  <ul class="candidates">
                    {#each task.candidates as candidate, index (index)}
                      <li class="candidate">
                        <img
                          class="candidate-icon"
                          src={iconSrc(server, candidate.iconUrl)}
                          alt=""
                          width="36"
                          height="36"
                          referrerpolicy="no-referrer"
                        />
                        <div class="candidate-body">
                          <span class="name">{candidate.name}</span>
                          <span class="muted origin">
                            <a class="link" href={originHref(candidate)} target="_blank" rel="noreferrer">
                              {candidate.appStoreId !== null ? `App Store（${candidate.storefront.toUpperCase()}）` : candidate.website}
                            </a>
                            {#if candidate.note !== null}· {candidate.note}{/if}
                          </span>
                        </div>
                        <button
                          class="btn"
                          type="button"
                          disabled={applyingTaskId !== null}
                          onclick={() => void useCandidate(item, task, index)}
                        >
                          用这个
                        </button>
                      </li>
                    {/each}
                  </ul>
                {/if}
              </div>
            {/if}
          </div>
          <div class="side">
            <time class="muted time" datetime={shownAt} title={formatFullTime(shownAt)}>{formatTime(shownAt)}</time>
            <div class="actions">
              {#if group === 'pending'}
                <button
                  class="btn"
                  type="button"
                  onclick={() => void confirm(item)}
                  disabled={confirmingIds.includes(item.id)}
                >
                  {confirmingIds.includes(item.id) ? '确认中…' : '确认'}
                </button>
              {/if}
              <button
                class="btn"
                type="button"
                aria-expanded={openFixId === item.id}
                onclick={() => (openFixId = openFixId === item.id ? null : item.id)}
              >
                改图标
              </button>
            </div>
          </div>
          {#if openFixId === item.id}
            <FixPanel {server} {item} onDone={fixed} onClose={() => (openFixId = null)} />
          {/if}
        </li>
      {/each}
    </ul>
    {#if items.length < total}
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
    font-variant-numeric: tabular-nums;
    opacity: 0.7;
  }

  .count.alert {
    color: var(--danger);
    opacity: 1;
  }

  .notice {
    padding: 8px 12px;
    border-radius: 8px;
    background: var(--resolved-bg);
    color: var(--resolved);
  }

  .search {
    flex: 1;
    min-width: 180px;
    max-width: 320px;
  }

  .search input {
    width: 100%;
  }

  .sign-in {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .total {
    font-size: 13px;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 14px;
    padding: 14px 16px;
  }

  .icon {
    flex-shrink: 0;
    border-radius: 10px;
    background: var(--surface-sunken);
    box-shadow: inset 0 0 0 1px var(--line);
    object-fit: cover;
  }

  .icon.broken {
    opacity: 0;
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .name {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .origin {
    font-size: 12px;
    overflow-wrap: anywhere;
  }

  .aliases {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding-top: 2px;
  }

  .alias {
    padding: 0 6px;
    border-radius: 5px;
    background: var(--chip-bg);
    color: var(--muted);
    font-size: 12px;
    line-height: 20px;
    overflow-wrap: anywhere;
  }

  .alias.new {
    background: var(--pending-bg);
    color: var(--pending);
  }

  .alias.reported {
    background: var(--danger-bg);
    color: var(--danger);
  }

  .alias.disabled {
    text-decoration: line-through;
  }

  .alias-note {
    text-decoration: none;
    display: inline-block;
  }

  .task {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 6px;
    font-size: 13px;
  }

  .task-status {
    color: var(--info);
  }

  .task-status.failed {
    color: var(--danger);
  }

  .candidates {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .candidate {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .candidate-icon {
    flex-shrink: 0;
    border-radius: 9px;
    box-shadow: inset 0 0 0 1px var(--line);
    object-fit: cover;
  }

  .candidate-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .side {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    align-items: flex-end;
    gap: 8px;
  }

  .time {
    font-size: 12px;
    white-space: nowrap;
  }

  .actions {
    display: flex;
    gap: 6px;
  }

  @media (max-width: 720px) {
    .row {
      flex-wrap: wrap;
    }

    .side {
      flex-direction: row;
      align-items: center;
      width: 100%;
      justify-content: space-between;
    }
  }
</style>
