<script lang="ts">
  /**
   * 公告列表：美国、广州分开看，每条写着给谁看、什么状态、多少人看了点了；可以发新的、停用旧的。
   */
  import { untrack } from 'svelte';

  import { isAuthenticated, signIn } from '../../lib/auth';
  import { parseServer, serverName, type ServerId } from '../../lib/config';
  import { formatTime } from '../../lib/format';
  import { errorMessage, isUnauthorized } from '../../lib/http';
  import { navigate, queryParam } from '../../lib/router.svelte';
  import ServerSwitch from '../../lib/ServerSwitch.svelte';
  import { fetchAnnouncements, giftText, stateOf, stopAnnouncement, TYPE_LABELS, type IAnnouncement } from './api';
  import Composer from './Composer.svelte';

  const server = $derived(parseServer(queryParam('server')));

  let items = $state<IAnnouncement[]>([]);
  let nextBefore = $state<number | null>(null);
  let isLoading = $state(true);
  let isComposing = $state(false);
  let needsSignIn = $state(false);
  let errorText = $state<string | null>(null);
  /** 正要停用、等着再点一次确认的那条 */
  let stoppingId = $state<string | null>(null);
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
      stoppingId = null;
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

  /** 点第一次变成「确认停用」，再点才停用 */
  async function stop(item: IAnnouncement): Promise<void> {
    if (stoppingId !== item.id) {
      stoppingId = item.id;
      return;
    }
    stoppingId = null;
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
</script>

<section class="page">
  <header class="page-header wraps">
    <div class="page-title">
      <h1>公告</h1>
      <p class="page-sub">用户打开芽豆账本时弹出来，每条只弹一次；没领的礼物隔天再提醒，最多三次。发布后不能改，只能停用</p>
    </div>
    <div class="filters">
      <ServerSwitch {server} onSelect={(id) => navigate(id === 'us' ? '/announcements' : `/announcements?server=${id}`, { replace: true })} />
      {#if !isComposing && !needsSignIn}
        <button class="btn btn-primary" type="button" onclick={() => (isComposing = true)}>写公告</button>
      {/if}
    </div>
  </header>

  {#if isComposing}
    <Composer
      {server}
      onCancel={() => (isComposing = false)}
      onDone={() => {
        isComposing = false;
        void load(false);
      }}
    />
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
            <strong>{item.texts['zh-Hans'].title}</strong>
            {#if item.gift !== null}<span class="pill">{giftText(item.gift)}</span>{/if}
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
            <a class="btn" href="/announcements/{item.id}{server === 'us' ? '' : `?server=${server}`}">谁看了</a>
            {#if state.tone === 'resolved'}
              <button class="btn danger" type="button" onclick={() => void stop(item)}>{stoppingId === item.id ? '确认停用' : '停用'}</button>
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
