<script lang="ts" generics="T extends Rules | Prompts">
  /**
   * 规则或给 AI 的说明的操作条：现在用的是哪份、改了没有，以及测试、发布、退回上一版。
   *
   * 测试通过的那一份才能发布，测完又改过的要重新测；yado_ai 也会再查一遍。
   */
  import { onDestroy } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import { serverName, type ServerId } from '../../lib/config';
  import { formatTime } from '../../lib/format';
  import { fetchTest, publishConfig, revertConfig, startTest, type ConfigKind, type IConfigState, type IOverview, type ITest, type Prompts, type Rules } from './api';

  interface IProps {
    server: ServerId;
    kind: ConfigKind;
    /** 「识别规则」或「给 AI 的说明」 */
    label: string;
    config: IConfigState<T>;
    /** 页面上正在改的那份 */
    draft: T;
    /** 没发布过时用的是哪份 */
    defaultLabel: string;
    /** 不改了，回到现在用的 */
    onReset: () => void;
    /** 发布或退回后换上新的内容 */
    onUpdated: (overview: IOverview) => void;
  }

  const { server, kind, label, config, draft, defaultLabel, onReset, onUpdated }: IProps = $props();

  /** 多久看一次测试跑完没有 */
  const TEST_POLL_MS = 1500;

  let isBusy = $state(false);
  let errorText = $state<string | null>(null);
  /** 最近一次测试和测的是哪份 */
  let test = $state<ITest | null>(null);
  let tested = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 已经切换服务器或离开页面：之后才回来的结果都丢掉，不再轮询，也不更新页面 */
  let isDestroyed = false;

  const text = $derived(JSON.stringify(draft));
  const isChanged = $derived(text !== JSON.stringify(config.content));
  const isTesting = $derived(test?.status === 'queued' || test?.status === 'running');
  const canPublish = $derived(isChanged && test?.status === 'passed' && tested === text);
  const hint = $derived(
    isTesting
      ? `${kind === 'rules' ? 'Mac' : 'AI'} 正在认图…`
      : !isChanged
        ? '和现在用的一样'
        : test === null || tested !== text
          ? '改过了，先测试'
          : canPublish
            ? '都认准了，可以发布'
            : '没通过，不能发布',
  );

  /** 做一件事：期间不能再点，出错显示出来 */
  async function run(task: () => Promise<void>): Promise<void> {
    const target = server;
    isBusy = true;
    errorText = null;
    try {
      await task();
    } catch (error) {
      errorText = describeAiError(error, target);
    } finally {
      isBusy = false;
    }
  }

  /** 隔一会看一次，直到跑完；有一次没查到就停下，要重新测 */
  function poll(id: string): void {
    if (isDestroyed) {
      return;
    }
    timer = setTimeout(
      () =>
        void run(async () => {
          try {
            test = await fetchTest(server, id);
          } catch (error) {
            // 不清掉会一直算「测试中」，按钮都点不了
            test = null;
            throw error;
          }
          if (isTesting) {
            poll(id);
          }
        }),
      TEST_POLL_MS,
    );
  }

  function startTesting(): void {
    void run(async () => {
      tested = text;
      // 先清掉上次的结果，免得这次没测成时把它当成这一份的
      test = null;
      test = await startTest(server, kind, draft);
      poll(test.id);
    });
  }

  function publish(): void {
    if (window.confirm(`把这份${label}发布到${serverName(server)}？`)) {
      void run(async () => {
        const next = await publishConfig(server, kind, draft);
        if (!isDestroyed) {
          onUpdated(next);
        }
      });
    }
  }

  function revert(): void {
    const target = config.previous?.isDefault === true ? defaultLabel : '上一版';
    if (window.confirm(`把${serverName(server)}的${label}退回${target}？不用测试，马上生效。`)) {
      void run(async () => {
        const next = await revertConfig(server, kind);
        if (!isDestroyed) {
          onUpdated(next);
        }
      });
    }
  }

  onDestroy(() => {
    isDestroyed = true;
    clearTimeout(timer);
  });
</script>

<div class="config-bar">
  <div class="section-header">
    <div>
      <strong>{label}</strong>
      <span class="muted">正在用：{config.updatedAt === null ? defaultLabel : `${formatTime(config.updatedAt)} 发布的`}</span>
    </div>
    <div class="btn-row">
      {#if isChanged}<button class="btn" type="button" disabled={isTesting} onclick={onReset}>不改了</button>{/if}
      <button class="btn" type="button" disabled={isBusy || isTesting || config.previous === null} onclick={revert}>退回上一版</button>
      <button class="btn" type="button" disabled={isBusy || isTesting} onclick={startTesting}>{isTesting ? '测试中…' : '测试'}</button>
      <button class="btn btn-primary" type="button" disabled={isBusy || !canPublish} onclick={publish}>发布</button>
    </div>
  </div>
  <p class="muted">{hint}</p>
  {#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}
  {#if test !== null && !isTesting}
    {#if test.error !== null}<p class="error-banner">{test.error}</p>{/if}
    {#if test.results.length > 0}
      <p>{test.results.length} 张里 {test.results.filter((item) => !item.isPassed).length} 张{kind === 'rules' ? '没认准' : '不对'}</p>
    {/if}
    {#each test.results.filter((item) => !item.isPassed || item.notes.length > 0) as item, index (index)}
      <div>
        <span class="status" class:status-danger={!item.isPassed} class:status-pending={item.isPassed}>{item.name}</span>
        {#each item.problems as line (line)}<p>{line}</p>{/each}
        {#each item.notes as line (line)}<p class="muted">不拦发布：{line}</p>{/each}
      </div>
    {/each}
  {/if}
</div>

<style>
  .config-bar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 13px;
  }

  .section-header {
    flex-wrap: wrap;
    margin: 0;
    font-size: 14px;
  }
</style>
