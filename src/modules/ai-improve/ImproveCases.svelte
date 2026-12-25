<script lang="ts">
  /**
   * AI 错题：AI 常在哪里记错，照着改提示词。
   *
   * 题目由服务器上的 AI 改写，人名、金额都换过，重做一遍还会错才列出来；这一页看不到用户的原话，也没有这样的接口。
   * 用法：看出现次数多的 →「复制」贴给 Claude 改提示词 → 发布 yado_ai →「重跑一遍」看对了几条 → 标「改好了」。
   * 美国、广州各一份，默认看广州（要用广州的管理员账号另外登录一次），?server=us 看美国。
   */
  import { onMount, untrack } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import { isAuthenticated, signIn } from '../../lib/auth';
  import { COPY_FEEDBACK_MS, copyText } from '../../lib/clipboard';
  import { DEFAULT_SERVER, parseServer, serverName, type ServerId } from '../../lib/config';
  import { formatTime } from '../../lib/format';
  import { isUnauthorized } from '../../lib/http';
  import { pollWhileVisible } from '../../lib/poll';
  import { navigate, queryParam } from '../../lib/router.svelte';
  import ServerSwitch from '../../lib/ServerSwitch.svelte';
  import {
    describeOutcome,
    fetchImproveCases,
    fetchImproveSummary,
    improveLabel,
    startImproveReplay,
    toPromptText,
    updateImproveCase,
    type CaseStatus,
    type ICount,
    type IImproveCase,
    type IImproveSummary,
  } from './api';

  /** 页面地址 */
  const PAGE_PATH = '/ai-improve';

  /** 数字看近几天的 */
  const SUMMARY_DAYS = 30;

  /** 重跑时多久看一次进度（毫秒） */
  const REPLAY_POLL_MS = 4000;

  /** 三种状态 */
  const STATUSES: readonly { id: CaseStatus; label: string }[] = [
    { id: 'open', label: '待改' },
    { id: 'fixed', label: '改好了' },
    { id: 'ignored', label: '不改' },
  ];

  const server = $derived(parseServer(queryParam('server')));
  const status = $derived<CaseStatus>(STATUSES.find((item) => item.id === queryParam('status'))?.id ?? 'open');

  let summary = $state<IImproveSummary | null>(null);
  let cases = $state<IImproveCase[]>([]);
  let isLoading = $state(true);
  let errorText = $state<string | null>(null);
  /** 没登录这套服务器，或登录时还没申请 yado_ai 的权限：显示登录按钮 */
  let needsSignIn = $state(false);
  /** 正在改状态的那一道 */
  let busyId = $state<string | null>(null);
  /** 刚复制的是哪一道（或 all），和成没成 */
  let copied = $state<{ id: string; isOk: boolean } | null>(null);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  /** 每次加载时递增；切换服务器、状态后丢弃旧请求的结果 */
  let loadVersion = 0;

  /** 写进地址栏的筛选；默认的不写 */
  function setFilter(next: { server?: ServerId; status?: CaseStatus }): void {
    const params = new URLSearchParams();
    const nextServer = next.server ?? server;
    const nextStatus = next.status ?? status;
    if (nextServer !== DEFAULT_SERVER) {
      params.set('server', nextServer);
    }
    if (nextStatus !== 'open') {
      params.set('status', nextStatus);
    }
    const query = params.toString();
    navigate(query === '' ? PAGE_PATH : `${PAGE_PATH}?${query}`, { replace: true });
  }

  /** 查一遍数字和错题 */
  async function reload(isSilent = false): Promise<void> {
    const version = ++loadVersion;
    const target = server;
    if (!isSilent) {
      isLoading = true;
      needsSignIn = false;
      summary = null;
      cases = [];
    }
    errorText = null;
    try {
      if (target !== 'us' && !(await isAuthenticated(target))) {
        if (version === loadVersion) {
          needsSignIn = true;
        }
        return;
      }
      const [nextSummary, nextCases] = await Promise.all([
        fetchImproveSummary(target, SUMMARY_DAYS),
        fetchImproveCases(target, status),
      ]);
      if (version === loadVersion) {
        summary = nextSummary;
        cases = nextCases;
      }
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

  /** 改一道的状态，改完从这一栏里拿掉 */
  async function setStatus(item: IImproveCase, next: CaseStatus): Promise<void> {
    const target = server;
    busyId = item.id;
    errorText = null;
    try {
      await updateImproveCase(target, item.id, next);
      if (target === server) {
        cases = cases.filter((candidate) => candidate.id !== item.id);
      }
    } catch (error) {
      errorText = describeAiError(error, target);
    } finally {
      busyId = null;
    }
  }

  /** 重跑一遍；进度靠定时刷新看 */
  async function replay(): Promise<void> {
    const target = server;
    errorText = null;
    try {
      await startImproveReplay(target);
      await reload(true);
    } catch (error) {
      errorText = describeAiError(error, target);
    }
  }

  /** 复制错题，按钮上短暂显示结果 */
  async function copy(id: string, items: readonly IImproveCase[]): Promise<void> {
    copied = { id, isOk: await copyText(toPromptText(items)) };
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => (copied = null), COPY_FEEDBACK_MS);
  }

  /** 复制按钮上的字 */
  function copyLabel(id: string, idle: string): string {
    if (copied?.id !== id) {
      return idle;
    }
    return copied.isOk ? '已复制' : '复制不了';
  }

  /** 几项计数写成一句：「金额 5 · 分类 3」 */
  function countText(counts: readonly ICount[]): string {
    return counts.length === 0 ? '还没有' : counts.map((item) => `${improveLabel(item.key)} ${item.count}`).join(' · ');
  }

  $effect(() => {
    void server;
    void status;
    untrack(() => void reload());
  });

  onMount(() => {
    const stop = pollWhileVisible(() => {
      if (summary?.replay.isRunning === true) {
        void reload(true);
      }
    }, REPLAY_POLL_MS);
    return () => {
      stop();
      clearTimeout(copiedTimer);
    };
  });
</script>

<section class="page">
  <header class="page-header wraps">
    <div class="page-title">
      <h1>AI 错题</h1>
      <p class="page-sub">AI 常在哪里记错。题目由 AI 改写过，人名、金额都换了；看不到用户的原话</p>
    </div>
    <div class="filters">
      <ServerSwitch {server} onSelect={(next) => setFilter({ server: next })} />
      <button class="btn" type="button" onclick={() => void reload(summary !== null)} disabled={isLoading}>刷新</button>
    </div>
  </header>

  {#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}

  {#if needsSignIn}
    <div class="empty sign-in">
      <p>{serverName(server)}的错题要用{serverName(server)}的管理员账号再登录一次</p>
      <button class="btn btn-primary" type="button" onclick={() => void signIn(server)}>登录{serverName(server)}</button>
    </div>
  {:else if isLoading}
    <p class="empty">加载中…</p>
  {:else if summary !== null}
    {@const replayState = summary.replay}
    <section class="card form">
      <h2>近 {summary.days} 天</h2>
      <div class="form-row"><span>赞踩</span><span>{countText(summary.ratings)}</span></div>
      <div class="form-row"><span>点踩原因</span><span>{countText(summary.reasons)}</span></div>
      <div class="form-row"><span>自己动手</span><span>{countText(summary.corrections)}</span></div>
      <div class="form-row"><span>改了哪项</span><span>{countText(summary.changedFields)}</span></div>
      <div class="form-row">
        <span>整理结果</span>
        <span>{countText(summary.outcomes)}{summary.pendingSamples > 0 ? ` · 等着整理 ${summary.pendingSamples}` : ''}</span>
      </div>
    </section>

    <section class="card form">
      <div class="section-header">
        <h2>改完提示词，重跑一遍</h2>
        <button class="btn" type="button" disabled={replayState.isRunning} onclick={() => void replay()}>
          {replayState.isRunning ? '重跑中…' : '重跑一遍'}
        </button>
      </div>
      {#if replayState.startedAt === null}
        <p class="muted">错题和用户改过的原句各重做一遍，只告诉你对了几条</p>
      {:else}
        <p>
          错题对了 {replayState.cases.passed} / {replayState.cases.total}，用户改过的原句对了 {replayState.samples.passed} /
          {replayState.samples.total}
        </p>
        <p class="muted">{formatTime(replayState.finishedAt ?? replayState.startedAt)}{replayState.isRunning ? ' 开始' : ' 跑完'}</p>
      {/if}
    </section>

    <div class="section-header">
      <div class="segmented" role="group" aria-label="状态">
        {#each STATUSES as option (option.id)}
          <button type="button" aria-pressed={status === option.id} onclick={() => setFilter({ status: option.id })}>
            {option.label}
          </button>
        {/each}
      </div>
      {#if cases.length > 0}
        <button class="btn" type="button" onclick={() => void copy('all', cases)}>{copyLabel('all', `复制这 ${cases.length} 道`)}</button>
      {/if}
    </div>

    {#if cases.length === 0}
      <p class="empty">{status === 'open' ? '没有要改的错题' : '这里还没有'}</p>
    {:else}
      <ul class="list">
        {#each cases as item (item.id)}
          <li class="improve-case">
            <div class="inline-row">
              <strong>{item.title}</strong>
              <span class="tag">{improveLabel(item.kind)}</span>
              <span class="pill">{item.hitCount} 次</span>
              {#if item.isLastCheckPassed !== null}
                <span class="status" class:status-resolved={item.isLastCheckPassed} class:status-danger={!item.isLastCheckPassed}>
                  {item.isLastCheckPassed ? '重跑对了' : '重跑还错'}
                </span>
              {/if}
            </div>
            <dl>
              {#if item.content.scene.question !== null}
                <dt>AI 追问</dt>
                <dd>{item.content.scene.question}</dd>
              {/if}
              <dt>用户说</dt>
              <dd>{item.content.scene.text}</dd>
              <dt>应该</dt>
              <dd>{#each describeOutcome(item.content.expected, item) as line, index (index)}<div>{line}</div>{/each}</dd>
              <dt>AI 做的</dt>
              <dd class="wrong">{#each describeOutcome(item.content.actual, item) as line, index (index)}<div>{line}</div>{/each}</dd>
            </dl>
            <div class="btn-row">
              {#each STATUSES as option (option.id)}
                {#if option.id !== item.status}
                  <button class="btn" type="button" disabled={busyId === item.id} onclick={() => void setStatus(item, option.id)}>
                    {option.id === 'open' ? '放回待改' : option.label}
                  </button>
                {/if}
              {/each}
              <button class="btn" type="button" onclick={() => void copy(item.id, [item])}>{copyLabel(item.id, '复制')}</button>
              <span class="muted">最近 {item.lastSeenOn}</span>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</section>

<style>
  .improve-case {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
  }

  .improve-case .btn-row {
    align-items: center;
  }

  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 4px 12px;
    margin: 0;
  }

  dt {
    color: var(--muted);
  }

  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .wrong {
    color: var(--danger);
  }
</style>
