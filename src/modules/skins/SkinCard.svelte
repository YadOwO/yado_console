<script lang="ts">
  /**
   * 一套服务器显示哪个皮肤、到哪天：选好点「保存」，马上生效。
   *
   * 每套服务器一张卡片、各查各的：广州没登录时只有它显示登录按钮，不影响美国那张。
   */
  import { onMount } from 'svelte';

  import { HAS_SERVER_SWITCH, serverName, type ServerId } from '../../lib/config';
  import { formatTime } from '../../lib/format';
  import { errorMessage, isUnauthorized } from '../../lib/http';
  import SignInPrompt from '../../lib/SignInPrompt.svelte';
  import { localToday, requestSkin, skinDetail, skinName, suggestedLastDay, type ISkinSetting } from './api';

  const { server }: { server: ServerId } = $props();

  const PRODUCT = 'yadoa';

  /** 服务器上现在的设置 */
  let saved = $state<ISkinSetting | null>(null);
  /** 正在选的 */
  let skin = $state<string | null>(null);
  /** 正在填的最后一天；空的表示一直显示 */
  let lastDay = $state('');
  let needsSignIn = $state(false);
  let isBusy = $state(false);
  let isSaved = $state(false);
  let errorText = $state<string | null>(null);

  const today = localToday();
  const choices = $derived(saved === null ? [] : [null, ...saved.options]);
  const isChanged = $derived(saved !== null && (skin !== saved.skin || (skin !== null && lastDay !== (saved.lastDay ?? ''))));
  const isExpired = $derived(saved !== null && saved.skin !== null && saved.lastDay !== null && saved.lastDay < today);

  /** 现在用户看到的是什么 */
  const status = $derived.by(() => {
    if (saved === null) return '';
    if (saved.skin === null) return '现在不显示';
    if (isExpired) return `「${skinName(saved.skin)}」已在 ${saved.lastDay} 收起`;
    return `正在显示「${skinName(saved.skin)}」，${saved.lastDay === null ? '没有结束日期' : `到 ${saved.lastDay}`}`;
  });

  /** 查一次，或者保存后换上返回的设置 */
  async function run(change?: Pick<ISkinSetting, 'skin' | 'lastDay'>): Promise<void> {
    isBusy = true;
    isSaved = false;
    errorText = null;
    try {
      saved = await requestSkin(server, PRODUCT, change);
      skin = saved.skin;
      lastDay = saved.lastDay ?? '';
      needsSignIn = false;
      isSaved = change !== undefined;
    } catch (error) {
      needsSignIn = isUnauthorized(error);
      errorText = needsSignIn ? null : errorMessage(error);
    } finally {
      isBusy = false;
    }
  }

  /** 换一个皮肤：先填上它一般收在哪天，换回原来那个时恢复原来的日期；点的就是现在选中的则不动，免得冲掉刚改的日期 */
  function pick(next: string | null): void {
    if (next === skin) return;
    skin = next;
    lastDay = next !== null && next === saved?.skin ? (saved.lastDay ?? '') : suggestedLastDay(next);
    isSaved = false;
  }

  onMount(() => {
    void run();
  });
</script>

<section class="card form">
  <div class="section-header">
    {#if HAS_SERVER_SWITCH}<h2 class="section-title">{serverName(server)}</h2>{/if}
    {#if saved !== null}
      <span class="status" class:status-resolved={saved.skin !== null && !isExpired} class:status-neutral={saved.skin === null || isExpired}>{status}</span>
    {/if}
  </div>
  {#if needsSignIn}
    <SignInPrompt {server} />
  {:else if saved !== null}
    <div class="form-row">
      <span>皮肤</span>
      <div class="inline">
        <div class="segmented" role="group" aria-label="皮肤">
          {#each choices as choice (choice)}
            <button type="button" aria-pressed={skin === choice} disabled={isBusy} onclick={() => pick(choice)}>{skinName(choice)}</button>
          {/each}
        </div>
      </div>
    </div>
    <div class="form-row"><span></span><span class="muted">{skinDetail(skin)}</span></div>
    {#if skin !== null}
      <label class="form-row">
        <span>显示到</span>
        <span class="inline">
          <input type="date" min={today} bind:value={lastDay} disabled={isBusy} />
          <span class="muted">{lastDay === '' ? '不填就一直显示' : '这一天过完自动收起，按用户手机的日期算'}</span>
        </span>
      </label>
    {/if}
    <div class="form-actions">
      {#if saved.updatedAt !== null}<span class="muted when">{formatTime(saved.updatedAt)} 改过</span>{/if}
      <button
        class="btn btn-primary"
        type="button"
        disabled={isBusy || !isChanged}
        onclick={() => void run({ skin, lastDay: skin === null || lastDay === '' ? null : lastDay })}
      >{isBusy ? '保存中…' : '保存'}</button>
    </div>
  {:else if errorText !== null}
    <div class="btn-row"><button class="btn" type="button" disabled={isBusy} onclick={() => void run()}>重试</button></div>
  {:else}
    <p class="muted">加载中…</p>
  {/if}
  {#if isSaved && !isChanged}<p class="ok-banner">已保存，用户下次打开 App 就能看到</p>{/if}
  {#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}
</section>

<style>
  .when {
    margin-right: auto;
    align-self: center;
  }
</style>
