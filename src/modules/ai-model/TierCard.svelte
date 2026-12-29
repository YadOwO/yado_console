<script lang="ts">
  /**
   * 一档 AI 的设置卡片：点选通义千问或 DeepSeek，也可以在编辑框里改 JSON，测试通过后发布，或者退回上一版。
   *
   * 发布只在最近一次测试通过、编辑框和测试时的一样、还没过 passedUntil（10 分钟）时能点；以 yado_ai 为准，前端只是提前拦住。
   * 发布、退回成功后页面换成接口返回的数据，这张卡片随之重建，编辑框回到新的配置。
   *
   * 每次扣几点和 JSON 分开改：不用测试，确认一次马上生效；改点数不会重建卡片，编辑框里没发布的 JSON 留着。
   * 只有 points.editRange 不为 null 的档位（现在只有截图记账）能改，别的只写数字。
   */
  import { untrack } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import { serverName, type ServerId } from '../../lib/config';
  import { formatFullTime, formatTime } from '../../lib/format';
  import { ApiError, errorMessage, isUnauthorized } from '../../lib/http';
  import {
    publishTier,
    revertTier,
    testTier,
    tierLabel,
    updateTierPoints,
    type IProbe,
    type IProbeResult,
    type ITestResult,
    type ITier,
    type ITierSettings,
  } from './api';

  interface IProps {
    /** 哪套服务器 */
    server: ServerId;
    tier: ITier;
    /** 测试用的内容 */
    probe: IProbe;
    /** 测试内容哪里没填好；为 null 时可以测试 */
    probeProblem: string | null;
    /** 这一档刚发布、退回或改点数后的一句提示 */
    notice: string | null;
    /** 发布、退回或改点数成功：换上返回的数据，并在这一档显示提示 */
    onUpdated: (server: ServerId, settings: ITierSettings, notice: string) => void;
    /** 登录失效，要重新登录；带上是哪套服务器，切走后旧请求的 401 不该影响当前服务器 */
    onUnauthorized: (server: ServerId) => void;
  }

  const { server, tier, probe, probeProblem, notice, onUpdated, onUnauthorized }: IProps = $props();

  /** 正在做的操作；做完前按钮都不能再点 */
  type Busy = 'test' | 'publish' | 'revert' | 'points';

  /** 测试项的显示名 */
  const CAPABILITY_LABEL: Record<IProbeResult['capability'], string> = { text: '文字', vision: '图片' };

  /** 编辑框里显示的 JSON：两格缩进 */
  function formatConfig(config: unknown): string {
    return JSON.stringify(config, null, 2);
  }

  /**
   * 递归按对象键名排序后序列化，用于比较两份配置是否实质相同（忽略空白与键顺序）。
   *
   * @param value 要序列化的配置值
   */
  function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.map(canonicalJson).join(',')}]`;
    }
    if (typeof value === 'object' && value !== null) {
      const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
    }
    return JSON.stringify(value);
  }

  /** 解析编辑框：能用时给出对象和规范化写法（用来比较改没改过），不能用时给出原因 */
  function parseConfig(text: string): { config: object; normalized: string } | { problem: string } {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      return { problem: `JSON 格式不对：${errorMessage(error)}` };
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { problem: '要写成用 { } 包起来的对象' };
    }
    return { config: value, normalized: canonicalJson(value) };
  }

  /** 一项测试的耗时、tokens（含思考 token）和花费 */
  function formatUsage(result: IProbeResult): string {
    const parts = [`耗时 ${(result.durationMs / 1000).toFixed(1)} 秒`];
    if (result.inputTokens !== null || result.outputTokens !== null) {
      const reasoningPart =
        result.reasoningTokens != null && result.reasoningTokens > 0 ? `（含思考 ${result.reasoningTokens}）` : '';
      parts.push(`tokens 输入 ${result.inputTokens ?? '-'} · 输出 ${result.outputTokens ?? '-'}${reasoningPart}`);
    }
    if (result.costUsd !== null) {
      parts.push(`$${Number(result.costUsd.toFixed(6))}`);
    }
    return parts.join(' · ');
  }

  // 编辑框按建卡片时的配置预填；配置变了页面会换一张新卡片
  let draft = $state(untrack(() => formatConfig(tier.config)));
  let busy = $state<Busy | null>(null);
  let errorText = $state<string | null>(null);
  /** 最近一次测试：测的是哪一份（去掉空白的 JSON）和结果 */
  let lastTest = $state<{ normalized: string; result: ITestResult } | null>(null);
  /** 「退回上一版」先展开确认，看清退回成什么 */
  let isConfirmingRevert = $state(false);
  /** 线上现在每次扣的点数；单独取出来，刷新后数字没变时不会冲掉输入框里没保存的 */
  const livePoints = $derived(tier.points?.perTurn ?? null);
  /** 点数输入框，空着为 null；线上的点数变了（改好了或在别处改过）才跟着换成新的 */
  let draftPoints = $derived<number | null>(livePoints);
  /** 现在的时刻：测试结果回来时和到期时各更新一次，让「发布」按时变灰 */
  let now = $state(Date.now());

  const label = $derived(tierLabel(tier.tier));
  const parsed = $derived(parseConfig(draft));
  const defaultText = $derived(formatConfig(tier.defaultConfig));
  const liveNormalized = $derived(canonicalJson(tier.config));
  /** 当前编辑框和线上 console 配置完全一致时，发布不会产生变化 */
  const isSameAsLive = $derived(tier.source === 'console' && 'normalized' in parsed && parsed.normalized === liveNormalized);
  /** 最近一次测试的就是编辑框里这一份 */
  const isTestCurrent = $derived(lastTest !== null && 'normalized' in parsed && parsed.normalized === lastTest.normalized);
  /** 发布截止时刻（毫秒）；没通过或没有时为 null */
  const deadline = $derived.by(() => {
    const until = lastTest?.result.passedUntil ?? null;
    return until === null ? null : Date.parse(until);
  });
  const canPublish = $derived(!isSameAsLive && isTestCurrent && lastTest?.result.isPassed === true && deadline !== null && now < deadline);
  /** 「发布」按钮下面的说明 */
  const publishHint = $derived.by(() => {
    if (lastTest !== null && isTestCurrent) {
      const until = lastTest.result.passedUntil;
      if (!lastTest.result.isPassed) {
        return '测试没通过，不能发布';
      }
      if (isSameAsLive) {
        return '测试通过，和现在用的一样，不用发布';
      }
      return canPublish && until !== null
        ? `测试通过，${formatTime(until)} 前可以发布`
        : '测试过了 10 分钟，要重新测试';
    }
    if (probeProblem !== null) {
      return `${probeProblem}，填好才能测试`;
    }
    if (isSameAsLive) {
      return '和现在用的一样';
    }
    return lastTest === null ? '先测试，通过后 10 分钟内可以发布' : '改过了，先测试';
  });

  // 测试通过后，到了截止时刻刷新一下 now，让「发布」变灰
  $effect(() => {
    if (deadline === null) {
      return;
    }
    const delay = deadline - Date.now();
    if (delay <= 0) {
      return;
    }
    const timer = setTimeout(() => (now = Date.now()), delay + 500);
    return () => clearTimeout(timer);
  });

  /**
   * 做一个操作：期间按钮都不能点，出错显示在卡片里。
   *
   * @param action 哪个操作
   * @param task 要做的事
   */
  async function run(action: Busy, task: () => Promise<void>): Promise<void> {
    // 在任何等待之前记下服务器：卡片卸载后 server 可能已经变成父页面新选的那套
    const target = server;
    if (busy !== null) {
      return;
    }
    busy = action;
    errorText = null;
    try {
      await task();
    } catch (error) {
      if (isUnauthorized(error)) {
        onUnauthorized(target);
      } else if (error instanceof ApiError && error.code === 'MODEL_CONFIG_INVALID') {
        errorText = `配置不对：${error.message}`;
      } else if (error instanceof ApiError && error.code === 'MODEL_CONFIG_NOT_TESTED') {
        lastTest = null;
        errorText = `要重新测试：${error.message}`;
      } else {
        errorText = describeAiError(error, target);
      }
    } finally {
      busy = null;
    }
  }

  /** 测试编辑框里这一份 */
  function test(): void {
    if (!('config' in parsed) || probeProblem !== null) {
      return;
    }
    const { config, normalized } = parsed;
    void run('test', async () => {
      lastTest = null;
      const result = await testTier(server, tier.tier, config, probe);
      now = Date.now();
      lastTest = { normalized, result };
    });
  }

  /** 发布测试通过的这一份，先确认一次 */
  function publish(): void {
    if (!canPublish || !('config' in parsed)) {
      return;
    }
    const { config } = parsed;
    if (!window.confirm(`把「${label}」的这份配置发布到${serverName(server)}？马上生效。`)) {
      return;
    }
    void run('publish', async () => {
      onUpdated(server, await publishTier(server, tier.tier, config), `「${label}」已发布到${serverName(server)}`);
      // 发布和当前一样的配置时卡片不会重建，这次测试已被用掉，要清掉才不会再让点发布
      lastTest = null;
    });
  }

  /** 确认后改每次扣的点数；填得对不对由输入框的 min、max、step 拦，yado_ai 也会再查一遍 */
  function savePoints(event: SubmitEvent): void {
    event.preventDefault();
    const next = draftPoints;
    if (next === null || !window.confirm(`把${serverName(server)}的「${label}」改成每次扣 ${next} 点？马上生效。`)) {
      return;
    }
    void run('points', async () => {
      onUpdated(server, await updateTierPoints(server, tier.tier, next), `「${label}」改成每次扣 ${next} 点了`);
    });
  }

  /** 确认后退回上一版 */
  function revert(): void {
    isConfirmingRevert = false;
    void run('revert', async () => {
      onUpdated(server, await revertTier(server, tier.tier), `「${label}」已退回上一版`);
    });
  }
</script>

<article class="card form" aria-label={label}>
  <div class="section-header">
    <div class="section-title">
      <h2>{label}</h2>
      {#if label !== tier.tier}<span class="mono muted">{tier.tier}</span>{/if}
    </div>
    <span class="pill">{tier.source === 'console' ? 'console 里设置的' : '代码默认'}</span>
  </div>
  {#if tier.source === 'console' && tier.updatedAt !== null}
    <p class="muted small">
      <time datetime={tier.updatedAt} title={formatFullTime(tier.updatedAt)}>{formatTime(tier.updatedAt)}</time>
      发布{#if tier.updatedBy !== null}，发布人 <span class="mono">{tier.updatedBy}</span>{/if}
    </p>
  {/if}

  {#if notice !== null}<p class="ok-banner">{notice}</p>{/if}

  {#if tier.points?.editRange}
    {@const { perTurn, editRange, updatedAt, updatedBy } = tier.points}
    <form class="inline-row" onsubmit={savePoints}>
      <label class="inline">
        每次扣
        <input
          class="narrow"
          type="number"
          required
          min={editRange.min}
          max={editRange.max}
          readonly={busy !== null}
          bind:value={draftPoints}
        />
        点
      </label>
      <button class="btn" disabled={busy !== null || draftPoints === perTurn}>{busy === 'points' ? '正在改…' : '改点数'}</button>
      <span class="muted small">
        {updatedAt === null ? '还没改过' : `${formatTime(updatedAt)} 改的，操作人 ${updatedBy}`}
      </span>
    </form>
  {:else if tier.points}
    <p class="muted small">每次扣 {tier.points.perTurn} 点（这里改不了）</p>
  {/if}

  {#if tier.choices?.length}
    <div class="segmented" role="group" aria-label="用哪个模型">
      {#each tier.choices as { label: name, config } (name)}
        {@const text = formatConfig(config)}
        <button type="button" aria-pressed={draft === text} disabled={busy !== null} onclick={() => (draft = text)}>{name}</button>
      {/each}
    </div>
  {/if}

  <textarea
    class="mono editor"
    aria-label="「{label}」的配置 JSON"
    spellcheck="false"
    autocomplete="off"
    autocapitalize="off"
    readonly={busy !== null}
    bind:value={draft}
  ></textarea>
  {#if 'problem' in parsed}<p class="problem">{parsed.problem}</p>{/if}

  {#if isConfirmingRevert && tier.previous !== null}
    <div class="sunken">
      <p>退回上一版（{tier.previous.source === 'default' ? '代码默认' : 'console 里设置的'}），不用测试，马上生效：</p>
      <pre class="mono">{formatConfig(tier.previous.config)}</pre>
      <div class="btn-row">
        <button class="btn" type="button" onclick={() => (isConfirmingRevert = false)}>取消</button>
        <button class="btn btn-primary" type="button" disabled={busy !== null} onclick={revert}>确定退回</button>
      </div>
    </div>
  {/if}

  {#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}

  <div class="btn-row">
    <button class="btn" type="button" disabled={busy !== null || draft === defaultText} onclick={() => (draft = defaultText)}>
      填入代码默认
    </button>
    <button
      class="btn"
      type="button"
      disabled={busy !== null || tier.previous === null || isConfirmingRevert}
      onclick={() => (isConfirmingRevert = true)}
    >
      {busy === 'revert' ? '正在退回…' : '退回上一版'}
    </button>
    <button class="btn" type="button" disabled={busy !== null || 'problem' in parsed || probeProblem !== null} onclick={test}>
      {busy === 'test' ? '正在测试…' : '测试'}
    </button>
    <button class="btn btn-primary" type="button" disabled={busy !== null || !canPublish} onclick={publish}>
      {busy === 'publish' ? '正在发布…' : '发布到线上'}
    </button>
  </div>
  <p class="muted small hint">{busy === 'test' ? '文字、图片各调一次模型，要几秒…' : publishHint}</p>

  {#if lastTest !== null}
    <ul class="list results" aria-label="测试结果">
      {#each lastTest.result.results as result}
        <li>
          <div class="inline-row">
            <strong>{CAPABILITY_LABEL[result.capability]}</strong>
            <span class="status" class:status-resolved={result.isPassed} class:status-danger={!result.isPassed}>
              {result.isPassed ? '通过' : '没通过'}
            </span>
            <span class="mono">{result.modelId}</span>
          </div>
          {#if result.error !== null}<p class="problem">{result.error}</p>{/if}
          {#if result.toolCallInput !== null}<p><span class="muted">工具参数</span> <span class="mono">{result.toolCallInput}</span></p>{/if}
          {#if result.reply !== null}<p><span class="muted">回复</span> {result.reply}</p>{/if}
          {#if result.reasoning}
            <details class="fold">
              <summary>思考过程（{result.reasoning.length} 字）</summary>
              <pre class="reasoning">{result.reasoning}</pre>
            </details>
          {/if}
          <p class="muted small">{formatUsage(result)}</p>
        </li>
      {/each}
    </ul>
  {/if}
</article>

<style>
  /* 卡片竖着排，选模型的不拉满一行 */
  .segmented {
    align-self: flex-start;
  }

  .small {
    font-size: 13px;
  }

  .hint {
    text-align: right;
  }

  .editor {
    min-height: 160px;
    max-height: 70vh;
    line-height: 1.5;
  }

  .problem {
    color: var(--danger);
    font-size: 13px;
  }

  .sunken {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border-radius: var(--radius);
    background: var(--surface-sunken);
  }

  pre {
    max-height: 40vh;
    margin: 0;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .results {
    box-shadow: none;
  }

  .results li {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 12px;
    overflow-wrap: anywhere;
  }

  .reasoning {
    margin-top: 6px;
    padding: 8px 10px;
    border-radius: var(--radius);
    background: var(--surface-sunken);
    color: var(--muted);
    font-size: 12px;
    line-height: 1.5;
  }

  @media (max-width: 720px) {
    .hint {
      text-align: left;
    }
  }
</style>
