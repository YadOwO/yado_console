<script lang="ts">
  /**
   * 订阅图标库：芽豆账本按订阅名找到的服务图标，分「图标不对」「最近新增」「已确认」三组看。
   *
   * 图标不对是用户在 App 里点过「图标不对」的（含报错人数到了、已停用的），或派了 agent 去找还没处理完的，最近出事的在前。
   * 最近新增是服务端自动学到、还没人看过的（按名字搜 App Store、模型认出或取自官网），最近学到的在前；
   * 看过图标和叫法都对就点「确认」，之后这些叫法不会再因用户报错停用。确认过的服务又学到新叫法时会回到最近新增。
   * 每个服务都能「改图标」（见 FixPanel.svelte）：换成库里已有的、上传图片、让 Air 上的 agent 去找，或停用、继续用现在的图标。
   * agent 找到的候选显示在那一行，点「用这个」才生效；「图标不对」里也可直接点「还用这个」保留原图标并关掉任务。有任务在排队或在找时每 15 秒自动刷新一次。
   * 「没找到」是 App 查图标没找到的订阅名（不记是谁查的），最近查过的在前：「找图标」用同一个面板（默认让 agent 去找），
   * 不是线上服务的（房租、健身房）点「不用找」。指定了图标的名字成了叫法，用户的 App 过几天重新查时就有图标。
   * 「没找到」顶上有「自动派 agent」开关（每台各一个）：开着时第一次没找到的名字自动派 agent，每天有上限，候选仍要人挑。
   * 「没找到」里也有用户说过图标不对的名字（「格力空调」这类带了别的字、图标不在库里的），写明原来给的是哪个，
   * 「其实没错」把名字指向原来的服务（之前说不对的用户 App 会恢复显示）。
   * 「图标不对」加「没找到」的个数同时更新侧栏角标。
   *
   * 筛选条件放在地址栏（?server=&group=&category=&q=），刷新也不丢。美国、广州的图标库各学各的，顶上切换；
   * 广州要用广州的管理员账号另外登录一次。接入这一页之前登录的，要重新登录一次才能取到 yado_ai 的 token。
   */
  import { onMount, untrack } from 'svelte';

  import { iconIssues } from '../../lib/admin-status.svelte';
  import { describeAiError } from '../../lib/ai';
  import { isAuthenticated, signIn } from '../../lib/auth';
  import { DEFAULT_SERVER, parseServer, serverName, type ServerId } from '../../lib/config';
  import { formatFullTime, formatTime } from '../../lib/format';
  import { isUnauthorized } from '../../lib/http';
  import { navigate, queryParam } from '../../lib/router.svelte';
  import ServerSwitch from '../../lib/ServerSwitch.svelte';
  import {
    applyCandidate,
    CATEGORY_FILTERS,
    categoryLabel,
    confirmIcon,
    dismissMisses,
    dismissReports,
    iconSrc,
    isCategoryFilter,
    issueAliasKeys,
    listIcons,
    listMisses,
    originHref,
    originLabel,
    relinkIcon,
    requestAutoTask,
    sourceLabel,
    type IAutoTaskState,
    type IconCategoryFilter,
    type IconGroup,
    type IIconMiss,
    type IIconMissPage,
    type IIconPage,
    type IIconService,
    type IIconTask,
  } from './api';
  import FixPanel from './FixPanel.svelte';

  /** 页面地址 */
  const PAGE_PATH = '/subscription-icons';

  /** 页面上的分组：图标库的三组，加上「没找到」的名字 */
  type Group = IconGroup | 'missed';

  /** 地址栏里的筛选条件 */
  interface IFilter {
    server: ServerId;
    group: Group;
    category: IconCategoryFilter | 'all';
    keyword: string;
  }

  const server = $derived(parseServer(queryParam('server')));
  const group = $derived(parseGroup(queryParam('group')));
  const category = $derived(parseCategory(queryParam('category')));
  const keyword = $derived(queryParam('q')?.trim() ?? '');

  let items = $state<IIconService[]>([]);
  /** 「没找到」的名字（在「没找到」组时用，这时 items 为空） */
  let misses = $state<IIconMiss[]>([]);
  let total = $state(0);
  /** 「最近新增」一共几个；还没查到时为 null */
  let pendingCount = $state<number | null>(null);
  /** 「图标不对」一共几个；还没查到时为 null */
  let reportedCount = $state<number | null>(null);
  /** 「没找到」一共几个；还没查到时为 null */
  let missedCount = $state<number | null>(null);
  let isLoading = $state(true);
  let isLoadingMore = $state(false);
  let errorText = $state<string | null>(null);
  /** 没登录这套服务器，或登录时还没申请 yado_ai 的权限：显示登录按钮，不显示列表 */
  let needsSignIn = $state(false);
  /** 搜索框里正在输入的关键字；按回车才生效 */
  let keywordDraft = $state('');
  /** 正在确认的服务 ID、正在点「不用找」的名字的 key */
  let busyIds = $state<string[]>([]);
  /** 展开了「改图标」面板的服务 ID */
  let openFixId = $state<string | null>(null);
  /** 正在用 agent 候选的任务 ID */
  let applyingTaskId = $state<string | null>(null);
  /** 改完后的一句提示 */
  let noticeText = $state<string | null>(null);
  /** 图标加载失败的图片地址：换成灰块，不显示破图；换了新地址就重新显示 */
  let brokenIconSrcs = $state<string[]>([]);
  /** 「自动派 agent」开关（在「没找到」组时查）；还没查到时为 null */
  let autoTask = $state<IAutoTaskState | null>(null);
  /** 正在切换「自动派 agent」 */
  let isSwitchingAuto = $state(false);
  /** 每次从第一页加载时递增；筛选切换后丢弃旧请求的结果 */
  let loadVersion = 0;

  /** 地址栏里的分组，缺省或认不出时按「最近新增」 */
  function parseGroup(value: string | null): Group {
    return value === 'reported' || value === 'confirmed' || value === 'missed' ? value : 'pending';
  }

  /** 地址栏里的分类，认不出时按「全部」 */
  function parseCategory(value: string | null): IconCategoryFilter | 'all' {
    return isCategoryFilter(value) ? value : 'all';
  }

  /** 修改筛选条件，写回地址栏；默认值不写 */
  function setFilter(next: IFilter): void {
    const params = new URLSearchParams();
    if (next.server !== DEFAULT_SERVER) {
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
      misses = [];
      total = 0;
    }
    errorText = null;
    const target = server;
    try {
      if (target !== 'us' && !(await isAuthenticated(target))) {
        if (version === loadVersion) {
          needsSignIn = true;
          items = [];
          misses = [];
        }
        return;
      }
      const page = await fetchPage(target, 0);
      if (version !== loadVersion) {
        return;
      }
      needsSignIn = false;
      showPage(page, false);
    } catch (error) {
      if (version === loadVersion) {
        // 取不到 yado_ai 的 token（没登录广州，或登录时还没有这个后端）都要重新登录这套服务器
        needsSignIn = isUnauthorized(error);
        errorText = needsSignIn ? null : describeAiError(error, target);
      }
    } finally {
      if (version === loadVersion) {
        isLoading = false;
      }
    }
  }

  /** 按当前分组查一页：「没找到」查名字，其余查服务 */
  function fetchPage(target: ServerId, offset: number): Promise<IIconPage | IIconMissPage> {
    const q = keyword === '' ? undefined : keyword;
    return group === 'missed'
      ? listMisses(target, q, offset)
      : listIcons(target, { group, category: category === 'all' ? undefined : category, q, offset });
  }

  /**
   * 显示查到的一页。
   *
   * @param isAppend 为 true 时接在已有的后面（加载更多），去掉重复的
   */
  function showPage(page: IIconPage | IIconMissPage, isAppend: boolean): void {
    total = page.total;
    missedCount = page.missedCount;
    if ('pendingCount' in page) {
      pendingCount = page.pendingCount;
      reportedCount = page.reportedCount;
      const known = new Set(isAppend ? items.map((item) => item.id) : []);
      items = [...(isAppend ? items : []), ...page.items.filter((item) => !known.has(item.id))];
      misses = [];
    } else {
      const known = new Set(isAppend ? misses.map((miss) => miss.key) : []);
      misses = [...(isAppend ? misses : []), ...page.items.filter((miss) => !known.has(miss.key))];
      items = [];
    }
  }

  /** 加载下一页 */
  async function loadMore(): Promise<void> {
    const shown = items.length + misses.length;
    if (shown >= total || isLoadingMore) {
      return;
    }
    const version = loadVersion;
    isLoadingMore = true;
    try {
      const page = await fetchPage(server, shown);
      if (version === loadVersion) {
        showPage(page, true);
      }
    } catch (error) {
      errorText = describeAiError(error, server);
    } finally {
      isLoadingMore = false;
    }
  }

  /**
   * 做一件处理完这一行就离开当前列表的事（确认、不用找）：期间这一行的按钮不可点，出错显示在页面上。
   *
   * @param id 服务 ID 或名字的 key
   * @param action 要做的事
   * @returns 做成了、且还在同一套服务器上时为 true
   */
  async function settle(id: string, action: (target: ServerId) => Promise<unknown>): Promise<boolean> {
    if (busyIds.includes(id)) {
      return false;
    }
    const target = server;
    busyIds = [...busyIds, id];
    errorText = null;
    try {
      await action(target);
      return target === server;
    } catch (error) {
      errorText = describeAiError(error, target);
      return false;
    } finally {
      busyIds = busyIds.filter((other) => other !== id);
    }
  }

  /** 确认一个服务：只确认这里看到的、等确认的叫法 */
  async function confirm(item: IIconService): Promise<void> {
    const keys = item.aliases.filter((alias) => alias.isPending).map((alias) => alias.key);
    if (keys.length === 0) {
      return;
    }
    const isDone = await settle(item.id, (target) => confirmIcon(target, item.id, keys));
    if (isDone && group === 'pending' && items.some((other) => other.id === item.id)) {
      // 确认完就离开「最近新增」；期间又学到新叫法的，下次刷新会回来
      items = items.filter((other) => other.id !== item.id);
      total = Math.max(0, total - 1);
      pendingCount = pendingCount === null ? null : Math.max(0, pendingCount - 1);
    }
  }

  /** 「不用找」：名字离开「没找到」，再被查到也不回来 */
  async function dismiss(miss: IIconMiss): Promise<void> {
    const isDone = await settle(miss.key, (target) => dismissMisses(target, [miss.key]));
    if (isDone && misses.some((other) => other.key === miss.key)) {
      misses = misses.filter((other) => other.key !== miss.key);
      total = Math.max(0, total - 1);
      missedCount = missedCount === null ? null : Math.max(0, missedCount - 1);
    }
  }

  /** 用户说不对、其实没错：名字指向原来的服务 */
  async function keepReported(miss: IIconMiss, service: { id: string; name: string }): Promise<void> {
    if (await settle(miss.key, (target) => relinkIcon(target, [miss.key], service.id))) {
      fixed(`「${miss.name}」用回「${service.name}」的图标`);
    }
  }

  /** 「图标不对」里保留现在的图标：清掉报错、关掉找图标任务、恢复使用并算确认过 */
  async function keepCurrentIcon(item: IIconService): Promise<void> {
    const matched = issueAliasKeys(item);
    const keys = matched.length > 0 ? matched : (item.task?.aliasKeys ?? item.aliases.map((alias) => alias.key));
    if (keys.length === 0) {
      return;
    }
    if (await settle(item.id, (target) => dismissReports(target, keys))) {
      fixed(`「${item.name}」继续用现在的图标`);
    }
  }

  /** 改图标面板里改完了：收起、提示、刷新 */
  function fixed(message: string): void {
    openFixId = null;
    noticeText = message;
    void reload(true);
  }

  /**
   * 用 agent 找到的某个候选。
   *
   * @param name 服务名或没找到的名字，提示里用
   */
  async function useCandidate(name: string, task: IIconTask, index: number): Promise<void> {
    if (applyingTaskId !== null) {
      return;
    }
    const target = server;
    applyingTaskId = task.id;
    errorText = null;
    try {
      await applyCandidate(target, task.id, index);
      if (target === server) {
        fixed(`「${name}」已换成「${task.candidates[index]?.name ?? ''}」的图标`);
      }
    } catch (error) {
      errorText = describeAiError(error, target);
    } finally {
      applyingTaskId = null;
    }
  }

  /**
   * 查「自动派 agent」开关，或打开、关掉后换上返回的状态；出错显示在页面上。
   *
   * @param isEnabled 不传只查
   */
  async function runAutoTask(isEnabled?: boolean): Promise<void> {
    const target = server;
    isSwitchingAuto = true;
    try {
      const state = await requestAutoTask(target, isEnabled);
      if (target === server) {
        autoTask = state;
      }
    } catch (error) {
      if (isEnabled !== undefined) {
        errorText = describeAiError(error, target);
      }
    } finally {
      isSwitchingAuto = false;
    }
  }

  /** 任务状态的说明；自动派的前面写明 */
  function taskText(task: IIconTask): string {
    return (task.isAuto ? '自动派 · ' : '') + taskStatusText(task);
  }

  /** 任务状态本身的说明 */
  function taskStatusText(task: IIconTask): string {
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
  function markBrokenIcon(src: string): void {
    if (!brokenIconSrcs.includes(src)) {
      brokenIconSrcs = [...brokenIconSrcs, src];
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
  const hasActiveTask = $derived(
    [...items, ...misses].some((item) => item.task?.status === 'queued' || item.task?.status === 'running'),
  );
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

  // 切换服务器时清掉上一台的分组数字，等新的加载回来再显示
  $effect(() => {
    void server;
    pendingCount = null;
    reportedCount = null;
    missedCount = null;
  });

  // 两个数都有时更新侧栏角标（这一套服务器的「图标不对」加「没找到」）；写在上面清空数字的 effect 之后
  $effect(() => {
    if (reportedCount !== null && missedCount !== null) {
      iconIssues[untrack(() => server)] = reportedCount + missedCount;
    }
  });

  // 在「没找到」组时查这台的「自动派 agent」开关
  $effect(() => {
    void server;
    autoTask = null;
    if (group === 'missed') {
      untrack(() => void runAutoTask());
    }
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

{#snippet taskBlock(task: IIconTask | null, name: string, itemId: string)}
  {#if task !== null}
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
                    {originLabel(candidate)}
                  </a>
                  {#if candidate.note !== null}· {candidate.note}{/if}
                </span>
              </div>
              <button
                class="btn"
                type="button"
                disabled={applyingTaskId !== null || busyIds.includes(itemId)}
                onclick={() => void useCandidate(name, task, index)}
              >
                用这个
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet shownAtTime(time: string)}
  <time class="muted time" datetime={time} title={formatFullTime(time)}>{formatTime(time)}</time>
{/snippet}

<section class="page">
  <header class="page-header wraps">
    <div class="page-title">
      <h1>订阅图标</h1>
      <p class="page-sub">芽豆账本按订阅名找到的服务图标；美国、广州两台的图标库各学各的</p>
    </div>
    <div class="filters">
      <ServerSwitch {server} onSelect={(id) => setFilter({ ...currentFilter(), server: id })} />
      <button class="btn" type="button" onclick={() => void reload()} disabled={isLoading}>刷新</button>
    </div>
  </header>

  <div class="filters">
    <div class="segmented groups" role="group" aria-label="分组">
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
      <button
        type="button"
        aria-pressed={group === 'missed'}
        onclick={() => setFilter({ ...currentFilter(), group: 'missed' })}
      >
        没找到{#if missedCount !== null && missedCount > 0}<span class="count">{missedCount}</span>{/if}
      </button>
    </div>
    {#if group !== 'missed'}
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
    {/if}
    <form
      class="search"
      role="search"
      onsubmit={(event) => {
        event.preventDefault();
        setFilter({ ...currentFilter(), keyword: keywordDraft.trim() });
      }}
    >
      <input
        type="search"
        aria-label={group === 'missed' ? '搜索名字' : '搜索服务名、官网或叫法'}
        placeholder={group === 'missed' ? '名字，回车搜索' : '服务名、官网或叫法，回车搜索'}
        bind:value={keywordDraft}
      />
    </form>
  </div>

  {#if errorText !== null}
    <p class="error-banner">{errorText}</p>
  {/if}
  {#if noticeText !== null}
    <p class="ok-banner">{noticeText}</p>
  {/if}

  {#if group === 'missed' && autoTask !== null}
    <div class="inline-row auto-task">
      <strong>自动派 agent</strong>
      <span class="status" class:status-resolved={autoTask.isEnabled} class:status-neutral={!autoTask.isEnabled}>
        {autoTask.isEnabled ? '开着' : '关着'}
      </span>
      <button class="btn" type="button" disabled={isSwitchingAuto} onclick={() => void runAutoTask(!autoTask?.isEnabled)}>
        {autoTask.isEnabled ? '关掉' : '打开'}
      </button>
      <span class="muted">
        新出现的名字自动交给 agent 找，候选仍要你挑 · 今天 {autoTask.todayCount}/{autoTask.dailyLimit}
        {#if autoTask.updatedAt !== null}· {formatTime(autoTask.updatedAt)} {autoTask.isEnabled ? '打开' : '关掉'}，操作人
          <span class="mono">{autoTask.updatedBy}</span>{/if}
      </span>
    </div>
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
  {:else if items.length + misses.length === 0 && errorText === null}
    <p class="empty">
      {#if group === 'missed'}
        {keyword === '' ? '没有查不到图标的名字' : '没有符合条件的名字'}
      {:else if keyword !== '' || category !== 'all'}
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
    {#if group === 'missed'}
      <p class="muted total">共 {total} 个 · App 里查图标没找到的订阅名，不记是谁查的；指定了图标后，用户的 App 1 天内重查时就有</p>
    {:else}
      <p class="muted total">共 {total} 个服务</p>
    {/if}
    <ul class="list">
      {#each misses as miss (miss.key)}
        <li class="row">
          <div class="body">
            <span class="name">{miss.name}</span>
            <p class="origin muted">查过 {miss.lookupCount} 次 · {miss.storefront.toUpperCase()}</p>
            {#if miss.reportedAt !== null}
              <p class="inline-row reported-line">
                <span class="status status-danger">用户说图标不对</span>
                {#if miss.reportedService !== null}
                  <img class="candidate-icon" src={iconSrc(server, miss.reportedService.iconUrl)} alt="" width="24" height="24" referrerpolicy="no-referrer" />
                  原来给的是「{miss.reportedService.name}」
                {:else}
                  原来给的图标不详
                {/if}
              </p>
            {/if}
            {@render taskBlock(miss.task, miss.name, miss.key)}
          </div>
          <div class="side">
            {@render shownAtTime(miss.lastSeenAt)}
            <div class="actions">
              {#if miss.reportedService !== null}
                {@const service = miss.reportedService}
                <button class="btn" type="button" onclick={() => void keepReported(miss, service)} disabled={busyIds.includes(miss.key)}>
                  其实没错
                </button>
              {/if}
              <button class="btn" type="button" onclick={() => void dismiss(miss)} disabled={busyIds.includes(miss.key)}>
                不用找
              </button>
              <button
                class="btn"
                type="button"
                aria-expanded={openFixId === miss.key}
                onclick={() => (openFixId = openFixId === miss.key ? null : miss.key)}
              >
                找图标
              </button>
            </div>
          </div>
          {#if openFixId === miss.key}
            <FixPanel {server} item={miss} onDone={fixed} onClose={() => (openFixId = null)} />
          {/if}
        </li>
      {/each}
      {#each items as item (item.id)}
        {@const label = categoryLabel(item.category)}
        {@const shownAt = shownTime(item)}
        {@const src = iconSrc(server, item.iconUrl)}
        <li class="row">
          <img
            class="icon"
            class:broken={brokenIconSrcs.includes(src)}
            {src}
            alt=""
            width="44"
            height="44"
            loading="lazy"
            referrerpolicy="no-referrer"
            onerror={() => markBrokenIcon(src)}
          />
          <div class="body">
            <div class="inline-row">
              <span class="name">{item.name}</span>
              {#if label !== null}<span class="tag">{label}</span>{/if}
            </div>
            <p class="origin muted">
              <a class="link" href={originHref(item)} target="_blank" rel="noreferrer">
                {originLabel(item)}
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
            {@render taskBlock(item.task, item.name, item.id)}
          </div>
          <div class="side">
            {@render shownAtTime(shownAt)}
            <div class="actions">
              {#if group === 'reported'}
                <button
                  class="btn"
                  type="button"
                  title="保留现在的图标：清掉报错、关掉找图标任务、恢复使用并算确认过"
                  onclick={() => void keepCurrentIcon(item)}
                  disabled={busyIds.includes(item.id) || applyingTaskId !== null}
                >
                  {busyIds.includes(item.id) ? '处理中…' : '还用这个'}
                </button>
              {:else if group === 'pending'}
                <button
                  class="btn"
                  type="button"
                  onclick={() => void confirm(item)}
                  disabled={busyIds.includes(item.id)}
                >
                  {busyIds.includes(item.id) ? '确认中…' : '确认'}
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
    {#if items.length + misses.length < total}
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

  .search {
    flex: 1;
    min-width: 180px;
    max-width: 320px;
  }

  .search input {
    width: 100%;
  }

  .total,
  .auto-task,
  .reported-line {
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

    .groups button {
      padding: 0 8px;
      white-space: nowrap;
    }
  }
</style>
