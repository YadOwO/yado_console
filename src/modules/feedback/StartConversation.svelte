<script lang="ts">
  /**
   * 主动发起对话：按邮箱、用户名或用户 ID 找到人，打开他在某个产品下的对话，之后在对话页里写、发。
   *
   * 已经有对话就打开原来的；只打开不发，用户那边看不到任何变化。只查当前这台服务器的账号。
   */
  import { PRODUCTS, serverName, type ProductCode, type ServerId } from '../../lib/config';
  import { errorMessage } from '../../lib/http';
  import { navigate } from '../../lib/router.svelte';
  import { resolveUsers } from '../announcements/api';
  import { openConversation } from './api';
  import { conversationHref } from './nav';

  let { server, onCancel }: { server: ServerId; onCancel: () => void } = $props();

  let product = $state<ProductCode>('yadoa');
  /** 邮箱、用户名或用户 ID */
  let who = $state('');
  let isOpening = $state(false);
  let errorText = $state<string | null>(null);
  /** 组件是否已经关掉；关掉之后晚到的结果不再跳转 */
  let isClosed = false;

  $effect(() => () => {
    isClosed = true;
  });

  /** 等结果期间组件关掉了，或切到了另一台服务器：晚到的结果不要了 */
  function isStale(target: ServerId): boolean {
    return isClosed || server !== target;
  }

  /** 找到人并打开对话 */
  async function open(): Promise<void> {
    const entry = who.trim();
    if (entry === '' || isOpening) {
      return;
    }
    const target = server;
    isOpening = true;
    errorText = null;
    try {
      const resolved = await resolveUsers(target, [entry]);
      if (isStale(target)) {
        return;
      }
      const user = resolved.found[0];
      if (user === undefined) {
        errorText = `${serverName(target)}服务器上没有这个账号，换一台服务器或核对一下再试`;
        return;
      }
      const conversation = await openConversation(target, product, user.userId);
      if (!isStale(target)) {
        navigate(conversationHref(target, conversation.id));
      }
    } catch (error) {
      if (!isStale(target)) {
        errorText = errorMessage(error);
      }
    } finally {
      isOpening = false;
    }
  }
</script>

<form
  class="card form"
  onsubmit={(event) => {
    event.preventDefault();
    void open();
  }}
>
  <label class="form-row">
    <span>用户</span>
    <!-- svelte-ignore a11y_autofocus -->
    <input bind:value={who} placeholder="邮箱、用户名或用户 ID" autocomplete="off" maxlength="256" readonly={isOpening} autofocus />
  </label>
  <label class="form-row">
    <span>在哪个 App</span>
    <select bind:value={product} disabled={isOpening}>
      {#each PRODUCTS as option (option.code)}
        <option value={option.code}>{option.name}</option>
      {/each}
    </select>
  </label>
  {#if errorText !== null}
    <p class="error-banner">{errorText}</p>
  {/if}
  <div class="form-actions">
    <button class="btn" type="button" onclick={onCancel}>取消</button>
    <button class="btn btn-primary" type="submit" disabled={who.trim() === '' || isOpening}>
      {isOpening ? '打开中…' : '打开对话'}
    </button>
  </div>
</form>
