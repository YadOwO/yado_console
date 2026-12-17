<script lang="ts">
  /**
   * 一套服务器的 AI 暂停开关：现在是否暂停、最近一次是谁什么时候切的；暂停前确认一次，恢复直接点。
   *
   * 每套服务器一行、各查各的：广州没登录时这一行显示「登录广州」，不影响美国那一行，也不依赖下面各档设置能不能加载出来。
   * 状态以 yado_ai 为准，切换后换成接口返回的状态。
   */
  import { onMount } from 'svelte';

  import { describeAiError } from '../../lib/ai';
  import { signIn } from '../../lib/auth';
  import { serverName, type ServerId } from '../../lib/config';
  import { formatTime } from '../../lib/format';
  import { isUnauthorized } from '../../lib/http';
  import { requestAiPause, type IAiPause } from './api';

  interface IProps {
    /** 哪套服务器 */
    server: ServerId;
  }

  const { server }: IProps = $props();

  let pause = $state<IAiPause | null>(null);
  /** 没登录这套服务器，或登录时还没申请 yado_ai 的权限：显示登录按钮 */
  let needsSignIn = $state(false);
  let errorText = $state<string | null>(null);
  let isBusy = $state(false);

  const name = $derived(serverName(server));

  /**
   * 查一次现在的状态，或者暂停、恢复后换上返回的状态；出错时显示原因，没登录这套（取不到 token 也算 401）时显示登录按钮。
   *
   * @param isPaused 不传时只查；true 暂停，false 恢复
   */
  async function run(isPaused?: boolean): Promise<void> {
    isBusy = true;
    errorText = null;
    try {
      pause = await requestAiPause(server, isPaused);
    } catch (error) {
      needsSignIn = isUnauthorized(error);
      errorText = needsSignIn ? null : describeAiError(error, server);
    } finally {
      isBusy = false;
    }
  }

  /** 暂停前确认一次 */
  function pauseAfterConfirm(): void {
    if (window.confirm(`暂停${name}的 AI？恢复前用户都会看到「AI 正在升级中，请稍后再试」`)) {
      void run(true);
    }
  }

  onMount(() => {
    void run();
  });
</script>

<div class="pause-switch">
  <div class="section-header">
    <div class="inline-row">
      <strong>{name}</strong>
      {#if pause !== null}
        <span class="status" class:status-danger={pause.isPaused} class:status-resolved={!pause.isPaused}>
          {pause.isPaused ? '已暂停' : '正常'}
        </span>
      {/if}
    </div>
    {#if needsSignIn}
      <button class="btn btn-primary" type="button" onclick={() => void signIn(server)}>登录{name}</button>
    {:else if pause?.isPaused === true}
      <button class="btn btn-primary" type="button" disabled={isBusy} onclick={() => void run(false)}>恢复 AI</button>
    {:else if pause !== null}
      <button class="btn danger" type="button" disabled={isBusy} onclick={pauseAfterConfirm}>暂停 AI</button>
    {/if}
  </div>
  {#if pause?.updatedAt}
    <p class="muted">
      {formatTime(pause.updatedAt)} {pause.isPaused ? '暂停' : '恢复'}，操作人 <span class="mono">{pause.updatedBy}</span>
    </p>
  {/if}
  {#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}
</div>

<style>
  .pause-switch {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }
</style>
