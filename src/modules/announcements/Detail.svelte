<script lang="ts">
  /**
   * 一条公告的弹窗长什么样，谁看了、点了什么、领没领；点名发送的还能看谁没看到。没登录的人只有总数，不在名单里。
   */
  import { untrack } from 'svelte';

  import { signIn } from '../../lib/auth';
  import { parseServer, serverName, withServer } from '../../lib/config';
  import { formatFullTime } from '../../lib/format';
  import { errorMessage, isUnauthorized } from '../../lib/http';
  import { lookupAdminUsers, type IAdminUserProfile } from '../../lib/hub';
  import { queryParam } from '../../lib/router.svelte';
  import { fetchReceipts, giftText, primaryLabel, type IAnnouncement, type IReceipt, type ReceiptFilter } from './api';
  import PreviewPane from './PreviewPane.svelte';

  const { id }: { id: string } = $props();

  const server = $derived(parseServer(queryParam('server')));

  let announcement = $state<IAnnouncement | null>(null);
  let items = $state<IReceipt[]>([]);
  let users = $state<Record<string, IAdminUserProfile>>({});
  let filter = $state<ReceiptFilter>('seen');
  let nextBefore = $state<number | null>(null);
  let isLoading = $state(true);
  let needsSignIn = $state(false);
  let errorText = $state<string | null>(null);
  let loadVersion = 0;

  /** 从头加载，或接着上一页加载；用户资料查不到时只显示用户 ID */
  async function load(isMore: boolean): Promise<void> {
    const version = ++loadVersion;
    isLoading = true;
    errorText = null;
    needsSignIn = false;
    if (!isMore) {
      items = [];
      nextBefore = null;
    }
    try {
      const page = await fetchReceipts(server, id, filter, isMore ? (nextBefore ?? undefined) : undefined);
      if (version !== loadVersion) {
        return;
      }
      announcement = page.announcement;
      items = [...items, ...page.items];
      nextBefore = page.nextBefore;
      const profiles = await lookupAdminUsers(server, page.items.map((item) => item.userId)).catch(() => ({}));
      if (version === loadVersion) {
        users = { ...users, ...profiles };
      }
    } catch (error) {
      if (version === loadVersion) {
        needsSignIn = isUnauthorized(error);
        errorText = needsSignIn ? null : errorMessage(error);
      }
    } finally {
      if (version === loadVersion) {
        isLoading = false;
      }
    }
  }

  const primary = $derived(primaryLabel((announcement?.gift ?? null) !== null, announcement?.action?.kind ?? null));

  /** 这个人做了什么 */
  function describe(item: IReceipt): string {
    if (item.shownAt === null) return '还没看到';
    if (item.claimedAt !== null) return `领到了 · ${formatFullTime(item.claimedAt)}`;
    if (item.action === 'primary') return `点了「${primary ?? '按钮'}」${announcement?.gift ? '，没领成' : ''}`;
    return item.action === 'dismiss' ? '点「知道了」或划掉' : '看到了，没点';
  }

  $effect(() => {
    void server;
    void filter;
    untrack(() => void load(false));
  });
</script>

<section class="page">
  <a class="back" href={withServer('/announcements', server)} data-back>返回</a>
  <header class="page-header wraps">
    <div class="page-title">
      <h1>{announcement?.texts['zh-Hans'].title ?? '公告'}</h1>
      {#if announcement !== null}
        <p class="page-sub">
          {announcement.stats.shown} 人看到。没登录的看到 {announcement.stats.guestShown} 次、点按钮 {announcement.stats.guestPrimary} 次、关掉 {announcement.stats.guestDismiss} 次，不知道是谁
        </p>
      {/if}
    </div>
    {#if announcement?.audience === 'users'}
      <div class="segmented" role="group" aria-label="看没看到">
        <button type="button" aria-pressed={filter === 'seen'} onclick={() => (filter = 'seen')}>看到了</button>
        <button type="button" aria-pressed={filter === 'unseen'} onclick={() => (filter = 'unseen')}>还没看到</button>
      </div>
    {/if}
  </header>
  {#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}
  <div class="with-preview">
    {#if needsSignIn}
      <div class="empty sign-in">
        <p>{serverName(server)}的公告要用{serverName(server)}的管理员账号登录</p>
        <button class="btn btn-primary" type="button" onclick={() => void signIn(server)}>登录{serverName(server)}</button>
      </div>
    {:else if items.length === 0}
      {#if errorText === null}
        <p class="empty">{isLoading ? '加载中…' : filter === 'seen' ? '还没有登录的用户看到' : '名单里的人都看到了'}</p>
      {:else}
        <div class="more"><button class="btn" type="button" disabled={isLoading} onclick={() => void load(false)}>重试</button></div>
      {/if}
    {:else}
      <ul class="list">
        {#each items as item (item.userId)}
          {@const user = users[item.userId]}
          <li class="form">
            <div class="inline">
              <strong>{user?.name ?? user?.username ?? user?.primaryEmail ?? item.userId}</strong>
              <span>{describe(item)}</span>
            </div>
            <p class="muted">
              {user?.primaryEmail ?? item.userId}
              {#if item.shownAt !== null}· {formatFullTime(item.shownAt)}看到 · {item.appVersion}{/if}
            </p>
          </li>
        {/each}
      </ul>
    {/if}
    {#if announcement !== null}
      {@const { type, texts, media, gift } = announcement}
      <div class="card">
        <PreviewPane
          {type}
          {texts}
          videoOf={(language, appearance) => media?.[language]?.[appearance]?.videoUrl}
          {primary}
          gift={gift === null ? '' : giftText(gift)}
        />
      </div>
    {/if}
  </div>
  {#if !needsSignIn && nextBefore !== null}
    <div class="more"><button class="btn" type="button" disabled={isLoading} onclick={() => void load(true)}>加载更多</button></div>
  {/if}
</section>
