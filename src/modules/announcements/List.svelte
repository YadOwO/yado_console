<script lang="ts">
  /**
   * 公告列表：美国、广州分开看，每条写着给谁看、什么状态、多少人看了点了；可以发新的、停用旧的。
   * 最上面是还没发的草稿（自己存的、agent 写的），不分服务器，点开接着写。
   */
  import { untrack } from 'svelte';

  import { isAuthenticated, signIn } from '../../lib/auth';
  import { parseServer, serverName, withServer, type ServerId } from '../../lib/config';
  import { formatTime } from '../../lib/format';
  import { errorMessage, isUnauthorized } from '../../lib/http';
  import { navigate, queryParam } from '../../lib/router.svelte';
  import ServerSwitch from '../../lib/ServerSwitch.svelte';
  import {
    deleteDraft,
    fetchAnnouncements,
    fetchDrafts,
    giftText,
    stateOf,
    stopAnnouncement,
    TYPE_LABELS,
    type IAnnouncement,
    type IDraft,
  } from './api';
  import Composer from './Composer.svelte';

  const server = $derived(parseServer(queryParam('server')));

  let items = $state<IAnnouncement[]>([]);
  let nextBefore = $state<number | null>(null);
  let isLoading = $state(true);
  let isComposing = $state(false);
  let drafts = $state<IDraft[]>([]);
  /** 正在接着写的草稿；写新的时为 null */
  let openedDraft = $state<IDraft | null>(null);
  /** 草稿这一块的问题，和下面列表的分开，免得互相盖掉 */
  let draftError = $state<string | null>(null);
  let needsSignIn = $state(false);
  let errorText = $state<string | null>(null);
  let loadVersion = 0;

  /** 从头加载，或接着上一页加载 */
  async function load(isMore: boolean): Promise<void> {
    const version = ++loadVersion;
    const target: ServerId = server;
    isLoading = true;
    errorText = null;
    if (!isMore) {
      items = [];
      nextBefore = null;
      needsSignIn = false;
    }
    try {
      if (target !== 'us' && !(await isAuthenticated(target))) {
        if (version === loadVersion) {
          needsSignIn = true;
        }
        return;
      }
      const page = await fetchAnnouncements(target, 'yadoa', isMore ? (nextBefore ?? undefined) : undefined);
      if (version === loadVersion) {
        items = [...items, ...page.items];
        nextBefore = page.nextBefore;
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

  /** 取草稿 */
  async function loadDrafts(): Promise<void> {
    try {
      drafts = await fetchDrafts('yadoa');
    } catch (error) {
      draftError = `草稿没取到：${errorMessage(error)}`;
    }
  }

  /** 打开「写公告」；draft 为 null 时写新的 */
  function compose(draft: IDraft | null): void {
    openedDraft = draft;
    draftError = null;
    isComposing = true;
  }

  /** 删一份草稿，删之前弹窗确认一次 */
  async function removeDraft(draft: IDraft): Promise<void> {
    if (!window.confirm(`删掉草稿「${draft.texts['zh-Hans']?.title || '没写标题'}」？不能恢复。`)) {
      return;
    }
    draftError = null;
    try {
      await deleteDraft(draft.id);
      drafts = drafts.filter((item) => item.id !== draft.id);
    } catch (error) {
      draftError = errorMessage(error);
    }
  }

  /** 停用一条，停之前弹窗确认一次 */
  async function stop(item: IAnnouncement): Promise<void> {
    const giftNote = item.gift === null ? '' : '没领的礼物也不能再领，';
    if (!window.confirm(`停用「${item.texts['zh-Hans'].title}」？停用后不再弹出，${giftNote}不能恢复。`)) {
      return;
    }
    const target = server;
    try {
      const updated = await stopAnnouncement(target, item.id);
      if (target === server) {
        items = items.map((other) => (other.id === updated.id ? updated : other));
      }
    } catch (error) {
      errorText = errorMessage(error);
    }
  }

  $effect(() => {
    void server;
    untrack(() => void load(false));
  });

  $effect(() => {
    untrack(() => void loadDrafts());
  });
</script>

<section class="page">
  <header class="page-header wraps">
    <div class="page-title">
      <h1>公告</h1>
      <p class="page-sub">用户打开芽豆账本时弹出来，每条只弹一次；没领的礼物隔天再提醒，最多三次。先试发给自己看过才能发，发布后不能改，只能停用</p>
    </div>
    <div class="filters">
      <ServerSwitch {server} onSelect={(id) => navigate(withServer('/announcements', id), { replace: true })} />
      {#if !isComposing && !needsSignIn}
        <button class="btn btn-primary" type="button" onclick={() => compose(null)}>写公告</button>
      {/if}
    </div>
  </header>

  {#if isComposing}
    <Composer
      {server}
      draft={openedDraft}
      onCancel={() => {
        isComposing = false;
        // 试发时存过草稿，取消后要看得到
        void loadDrafts();
      }}
      onDone={(warning) => {
        isComposing = false;
        draftError = warning ?? null;
        void load(false);
        void loadDrafts();
      }}
    />
  {/if}
  {#if draftError !== null}<p class="error-banner">{draftError}</p>{/if}
  {#if !isComposing && drafts.length > 0}
    <ul class="list" aria-label="草稿">
      {#each drafts as draft (draft.id)}
        <li class="form">
          <div class="inline">
            <span class="status status-pending">草稿</span>
            <span class="tag">{TYPE_LABELS[draft.type]}</span>
            <strong>{draft.texts['zh-Hans']?.title || '没写标题'}</strong>
            {#if draft.gift !== null}<span class="pill">{giftText(draft.gift)}</span>{/if}
          </div>
          <p class="muted">{draft.isByAgent ? 'Agent 写的' : '自己存的'} · {formatTime(draft.updatedAt)}改{Object.keys(draft.trialIds).length > 0 ? ' · 试发过' : ''}</p>
          <div class="btn-row">
            <button class="btn danger" type="button" onclick={() => void removeDraft(draft)}>删除</button>
            <button class="btn btn-primary" type="button" onclick={() => compose(draft)}>接着写</button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
  {#if errorText !== null}<p class="error-banner">{errorText}</p>{/if}

  {#if needsSignIn}
    <div class="empty sign-in">
      <p>{serverName(server)}的公告要用{serverName(server)}的管理员账号登录</p>
      <button class="btn btn-primary" type="button" onclick={() => void signIn(server)}>登录{serverName(server)}</button>
    </div>
  {:else if items.length === 0}
    {#if errorText === null}<p class="empty">{isLoading ? '加载中…' : '还没有发过公告'}</p>{/if}
  {:else}
    <ul class="list">
      {#each items as item (item.id)}
        {@const state = stateOf(item)}
        {@const { stats } = item}
        <li class="bar tone-{state.tone === 'resolved' ? 'resolved' : 'muted'} form">
          <div class="inline">
            <span class="status status-{state.tone}">{state.label}</span>
            <span class="tag">{TYPE_LABELS[item.type]}</span>
            {#if item.isTrial}<span class="tag">试发</span>{/if}
            <strong>{item.texts['zh-Hans'].title}</strong>
            {#if item.gift !== null}<span class="pill">{giftText(item.gift)}</span>{/if}
            {#if item.isByAgent}<span class="muted">Agent 发的</span>{/if}
          </div>
          <p class="muted">
            {item.audience === 'all' ? '所有人' : `指定 ${item.recipientCount} 人`}
            · {item.minVersion === null ? '所有版本' : `${item.minVersion} 起`}
            {item.texts.en === undefined ? '· 没有英文' : ''}
            · {formatTime(item.createdAt)}发{item.endsAt === null ? '' : `，${formatTime(item.endsAt)}结束`}
          </p>
          <p>
            {stats.shown} 人看到，{stats.primary} 人点了按钮，{stats.dismiss} 人点「知道了」或划掉{item.gift === null ? '' : `，${stats.claimed} 人领到`}
            {#if stats.guestShown > 0}
              <span class="muted">（没登录的看到 {stats.guestShown} 次，点按钮 {stats.guestPrimary} 次）</span>
            {/if}
          </p>
          <div class="btn-row">
            <a class="btn" href={withServer(`/announcements/${item.id}`, server)}>详情</a>
            {#if state.tone === 'resolved'}
              <button class="btn danger" type="button" onclick={() => void stop(item)}>停用</button>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
    {#if nextBefore !== null}
      <div class="more"><button class="btn" type="button" disabled={isLoading} onclick={() => void load(true)}>加载更多</button></div>
    {/if}
  {/if}
</section>
